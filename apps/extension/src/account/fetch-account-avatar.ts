import { Buffer } from 'node:buffer'
import { lookup } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Agent } from 'undici'

export type FetchAccountAvatar = (avatarUrl: string, signal: AbortSignal) => Promise<string | undefined>

const MAX_AVATAR_BYTES = 512 * 1024
const MAX_AVATAR_DATA_URI_LENGTH = 720_000
const MAX_REDIRECT_HOPS = 3
const AVATAR_FETCH_TIMEOUT_MS = 5_000
const SAFE_INLINE_AVATAR_DATA_URI = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/u
const ALLOWED_IMAGE_MIME_TYPES = new Map<string, string>([
  ['image/png', 'image/png'],
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/webp', 'image/webp'],
  ['image/gif', 'image/gif'],
])

const reserved = new BlockList()
for (const cidr of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [address, prefix] = cidr.split('/')
  if (address) reserved.addSubnet(address, Number(prefix))
}
reserved.addSubnet('2001::', 23, 'ipv6')
reserved.addSubnet('2001:db8::', 32, 'ipv6')
reserved.addSubnet('2002::', 16, 'ipv6')
reserved.addSubnet('3fff::', 20, 'ipv6')
export function publicAvatarAddress(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address, 'ipv4')
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/iu.test(address) && !reserved.check(address, 'ipv6')
}

// Validate the exact addresses handed to the socket, including on redirect hops.
const lookupAvatar: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, family: options.family ?? 0 }, (error, addresses) => {
    if (error) {
      callback(error, '')
      return
    }
    const first = addresses[0]
    if (!first || addresses.some(({ address }) => !publicAvatarAddress(address))) {
      callback(Object.assign(new Error('Non-public avatar address'), { code: 'ENOTFOUND' }), '')
      return
    }
    if (options.all) callback(null, addresses)
    else callback(null, first.address, first.family)
  })
}

function parseSafeAvatarUrl(rawUrl: string, base?: URL): URL | undefined {
  let url: URL
  try {
    url = base === undefined ? new URL(rawUrl) : new URL(rawUrl, base)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.port !== '') return undefined
  if (url.username !== '' || url.password !== '') return undefined
  const host = url.hostname.replace(/^\[|\]$|\.$/gu, '')
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (isIP(host) && !publicAvatarAddress(host))
  )
    return undefined
  return url
}

function normalizeAllowedImageMime(contentType: string | null): string | undefined {
  if (contentType === null) return undefined
  const base = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return ALLOWED_IMAGE_MIME_TYPES.get(base)
}

function isGenericBinaryContentType(contentType: string | null): boolean {
  if (contentType === null) return true
  const base = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return base === '' || base === 'application/octet-stream' || base === 'binary/octet-stream'
}

function detectRasterImageMime(bytes: Uint8Array): string | undefined {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return 'image/png'
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg'
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return 'image/gif'
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp'
  return undefined
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const parsedLength = Number.parseInt(contentLengthHeader, 10)
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return undefined
    }
  }
  if (response.body === null) return undefined
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return undefined
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) return undefined
  return Buffer.concat(chunks, total)
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

/**
 * Best-effort Host-side avatar fetch converting a remote public raster image into
 * a bounded inline `data:` URI so the Webview never issues remote image requests.
 */
export async function fetchAccountAvatar(
  avatarUrl: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  if (signal.aborted) return undefined
  const trimmed = avatarUrl.trim()
  if (trimmed.length <= MAX_AVATAR_DATA_URI_LENGTH && SAFE_INLINE_AVATAR_DATA_URI.test(trimmed))
    return trimmed

  let currentUrl = parseSafeAvatarUrl(trimmed)
  if (currentUrl === undefined) return undefined

  const dispatcher = new Agent({ connect: { lookup: lookupAvatar, rejectUnauthorized: true } })
  const controller = new AbortController()
  const onAbort = (): void => controller.abort(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  const timeout = setTimeout(() => controller.abort(), AVATAR_FETCH_TIMEOUT_MS)
  try {
    let response: Response | undefined
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const init: RequestInit & { dispatcher: Agent } = {
        dispatcher,
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      }
      response = await fetchImpl(currentUrl.toString(), init)
      if (!isRedirectStatus(response.status)) break
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      if (location === null || hop === MAX_REDIRECT_HOPS) return undefined
      const nextUrl = parseSafeAvatarUrl(location, currentUrl)
      if (nextUrl === undefined) return undefined
      currentUrl = nextUrl
    }
    if (response === undefined || !response.ok) {
      await response?.body?.cancel().catch(() => undefined)
      return undefined
    }
    const contentType = response.headers.get('content-type')
    const headerMime = normalizeAllowedImageMime(contentType)
    if (headerMime === undefined && !isGenericBinaryContentType(contentType)) {
      await response.body?.cancel().catch(() => undefined)
      return undefined
    }
    const bytes = await readBoundedBytes(response, MAX_AVATAR_BYTES)
    if (bytes === undefined) return undefined
    const mime = headerMime ?? detectRasterImageMime(bytes)
    if (mime === undefined) return undefined
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
  } catch {
    return undefined
  } finally {
    void dispatcher.destroy().catch(() => undefined)
    clearTimeout(timeout)
    signal.removeEventListener('abort', onAbort)
  }
}
