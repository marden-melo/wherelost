/**
 * Older versions crash when `registerHooks` is used together with a tool that changes the code in
 * another thread, as tsx does.
 */
export const NEEDED = 'Node.js 22.22.3, 24.12 or newer'

export function isSupported(version: string): boolean {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  if (major === 22) return minor > 22 || (minor === 22 && patch >= 3)
  if (major === 24) return minor >= 12
  return major > 24
}
