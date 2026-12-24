const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** bgm 的旧接口返回转义过的名称(「威尔什&amp;榭达」),读进来时统一还原;没有转义的原样返回 */
export const unescapeHtml = <T extends string | undefined>(s: T): T =>
  (s?.includes('&') ? s.replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d+)|#x([\da-f]+));/gi, (_, name, dec, hex) => (name ? NAMED[name.toLowerCase()] : String.fromCodePoint(dec ? +dec : parseInt(hex, 16)))) : s) as T
