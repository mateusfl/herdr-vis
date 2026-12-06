/** Números no formato do locale do sistema (LC_ALL, LC_NUMERIC ou LANG). */

const LOCALE = (process.env.LC_ALL || process.env.LC_NUMERIC || process.env.LANG || "en-US")
  .split(".")[0]
  .replace("_", "-")
const NUMBER = (() => {
  try {
    return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 })
  } catch {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })
  }
})()

export function formatNumber(value: number, unit?: string): string {
  const base = NUMBER.format(value)
  if (!unit) return base
  return unit === "%" ? `${base}%` : `${base} ${unit}`
}
