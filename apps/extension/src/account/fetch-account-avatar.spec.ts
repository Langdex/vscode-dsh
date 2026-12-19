import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'

import { fetchAccountAvatar, publicAvatarAddress } from './fetch-account-avatar.js'

function pngBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
}

function makeTestUrl(scheme: string, host: string, path: string): string {
  return `${scheme}://${host}${path}`
}

describe('fetchAccountAvatar', () => {
  it('rejects non-public socket destinations including mapped IPv4 and private IPv6', () => {
    for (const address of [
      '::ffff:7f00:1',
      '::ffff:10.0.0.1',
      'fd00::1',
      'fe90::1',
      '100.64.0.1',
      '169.254.169.254',
      '192.168.1.1',
    ])
      expect(publicAvatarAddress(address)).toBe(false)
    expect(publicAvatarAddress('2606:4700:4700::1111')).toBe(true)
    expect(publicAvatarAddress('1.1.1.1')).toBe(true)
  })

  it('accepts an already-inline safe raster data URI without calling fetch', async () => {
    const inlineUri = `data:image/png;base64,${Buffer.from(pngBytes()).toString('base64')}`
    const fetchMock = vi.fn<typeof fetch>()

    await expect(fetchAccountAvatar(inlineUri, new AbortController().signal, fetchMock)).resolves.toBe(
      inlineUri,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('converts a small public raster image into a base64 data URI and follows safe redirects', async () => {
    const startUrl = makeTestUrl('https', 'example.test', '/avatar')
    const cdnUrl = makeTestUrl('https', 'cdn.example.test', '/avatar.png')
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: cdnUrl },
        }),
      )
      .mockResolvedValueOnce(
        new Response(pngBytes(), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      )

    const result = await fetchAccountAvatar(startUrl, new AbortController().signal, fetchMock)

    expect(result).toBe(`data:image/png;base64,${Buffer.from(pngBytes()).toString('base64')}`)
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      startUrl,
      expect.objectContaining({ method: 'GET', redirect: 'manual', credentials: 'omit' }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      cdnUrl,
      expect.objectContaining({ method: 'GET', redirect: 'manual', credentials: 'omit' }),
    )
  })

  it('blocks redirects targeting private or loopback hosts', async () => {
    const startUrl = makeTestUrl('https', 'example.test', '/avatar')
    const privateTarget = makeTestUrl('http', '127.0.0.1', '/secret.png')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: privateTarget },
      }),
    )

    await expect(
      fetchAccountAvatar(startUrl, new AbortController().signal, fetchMock),
    ).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    makeTestUrl('http', 'example.test', '/avatar.png'),
    makeTestUrl('https', '[::ffff:7f00:1]', '/avatar.png'),
    makeTestUrl('file', '', '/etc/passwd'),
    makeTestUrl('https', '127.0.0.1', '/avatar.png'),
    makeTestUrl('https', 'localhost', '/avatar.png'),
    makeTestUrl('https', '192.168.1.2', '/avatar.png'),
    makeTestUrl('https', 'user:pass@example.test', '/avatar.png'),
    'not-a-url',
  ])('rejects non-HTTP(S), credentialed, or private/loopback URL without calling fetch', async (url) => {
    const fetchMock = vi.fn<typeof fetch>()
    await expect(fetchAccountAvatar(url, new AbortController().signal, fetchMock)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects SVG and non-image MIME types', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<svg></svg>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      }),
    )
    await expect(
      fetchAccountAvatar(
        makeTestUrl('https', 'example.test', '/avatar.svg'),
        new AbortController().signal,
        fetchMock,
      ),
    ).resolves.toBeUndefined()
  })

  it('rejects responses larger than 512 KiB', async () => {
    const oversized = new Uint8Array(new ArrayBuffer(512 * 1024 + 1))
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(oversized, {
        status: 200,
        headers: { 'content-type': 'image/webp' },
      }),
    )
    await expect(
      fetchAccountAvatar(
        makeTestUrl('https', 'example.test', '/big.webp'),
        new AbortController().signal,
        fetchMock,
      ),
    ).resolves.toBeUndefined()
  })
})
