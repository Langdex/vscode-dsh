import { isDshPackageVersion } from '../../contracts.js'

/** Bounded admission policy, including prereleases. */
export function acceptsRc212CompatibilityVersion(version: string): boolean {
  return version.startsWith('0.2.') && atLeastRc2(version, 2, 1) && !acceptsRc223CompatibilityVersion(version)
}

export function acceptsRc223CompatibilityVersion(version: string): boolean {
  return version.startsWith('0.2.') && atLeastRc2(version, 2, 2)
}

/** Newer runtimes still need the Session V4 / Workspace handshake. */
export function acceptsLatestCompatibilityVersion(version: string): boolean {
  return atLeastRc2(version, 3, 0)
}

function atLeastRc2(version: string, minimumMinor: number, minimumPatch: number): boolean {
  if (!isDshPackageVersion(version)) return false
  const [release] = version.split('+')
  const [core, ...suffix] = release!.split('-')
  const [major, minor, patch] = core!.split('.')
  if (major !== '0') return true
  if (BigInt(minor!) !== BigInt(minimumMinor)) return BigInt(minor!) > BigInt(minimumMinor)
  if (BigInt(patch!) < BigInt(minimumPatch)) return false
  if (BigInt(patch!) > BigInt(minimumPatch) || suffix.length === 0) return true
  const prerelease = suffix.join('-').split('.')
  // Compare the prerelease against rc.2 using SemVer identifier precedence.
  for (const [index, floor] of ['rc', '2'].entries()) {
    const value = prerelease[index]
    if (value === undefined) return false
    if (value === floor) continue
    const numeric = /^\d+$/u.test(value)
    const floorNumeric = /^\d+$/u.test(floor)
    if (numeric && floorNumeric) return BigInt(value) > BigInt(floor)
    if (numeric !== floorNumeric) return !numeric
    return value > floor
  }
  return true
}
