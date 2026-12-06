import { type Frame, type Line, type Span, type StyleInput, truncate, widthOf } from "tui"
import type { Tone } from "./spec.ts"

export { formatNumber } from "./format.ts"

/** Cores da paleta do terminal: seguem o tema dele, claro ou escuro. */
const TONE_COLOR: Record<Exclude<Tone, "default" | "muted">, number> = {
  good: 2,
  bad: 1,
  warn: 3,
  info: 4,
  accent: 5,
}

/** A ordem das cores das séries quando nenhuma tem tom. */
export const SERIES: Tone[] = ["info", "accent", "good", "warn", "bad"]

export function toneStyle(frame: Frame, tone: Tone | undefined, extra: StyleInput = {}): StyleInput {
  if (!tone || tone === "default") return extra
  if (tone === "muted") return { ...(frame.theme.muted as StyleInput), ...extra }
  return { fg: TONE_COLOR[tone], ...extra }
}

/** Um construtor de linhas: cada trecho com seu estilo, cortado na largura. */
export class Painter {
  constructor(readonly frame: Frame) {}

  style(input: StyleInput | number = {}): number {
    return typeof input === "number" ? input : this.frame.styles.style(input)
  }

  span(text: string, input: StyleInput | number = {}): Span {
    return { text, style: this.style(input) }
  }

  get muted(): StyleInput {
    return this.frame.theme.muted as StyleInput
  }

  /**
   * Traços (bordas, réguas, guias, trilhos): o cinza da paleta do terminal. Em `dim`, como o
   * texto apagado, alguns terminais quase apagam os caracteres de linha.
   */
  get line(): StyleInput {
    return { fg: 8 }
  }

  tone(tone: Tone | undefined, extra: StyleInput = {}): StyleInput {
    return toneStyle(this.frame, tone, extra)
  }
}

export function lineWidth(line: Line): number {
  let total = 0
  for (const span of line) total += widthOf(span.text)
  return total
}

/** Corta uma linha na largura, com reticências no último trecho que couber. */
export function fit(line: Line, columns: number): Line {
  if (lineWidth(line) <= columns) return line
  const out: Line = []
  let left = columns
  for (const span of line) {
    if (left <= 0) break
    const width = widthOf(span.text)
    if (width <= left) {
      out.push(span)
      left -= width
    } else {
      out.push({ text: truncate(span.text, left), style: span.style })
      left = 0
    }
  }
  return out
}

export function padEnd(text: string, columns: number): string {
  const cut = widthOf(text) > columns ? truncate(text, columns) : text
  return cut + " ".repeat(Math.max(0, columns - widthOf(cut)))
}

export function padStart(text: string, columns: number): string {
  const cut = widthOf(text) > columns ? truncate(text, columns) : text
  return " ".repeat(Math.max(0, columns - widthOf(cut))) + cut
}

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"]

/** Uma barra horizontal em oitavos de célula, como texto. */
export function barText(ratio: number, columns: number): { filled: string; rest: string } {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const eighths = Math.round(clamped * columns * 8)
  const full = Math.floor(eighths / 8)
  const part = EIGHTHS[eighths % 8]
  const filled = "█".repeat(full) + part
  return { filled, rest: " ".repeat(Math.max(0, columns - full - (part ? 1 : 0))) }
}

const LEVELS = "▁▂▃▄▅▆▇█"

/** Uma sparkline de uma linha, com os últimos valores que cabem. */
export function sparkText(values: readonly number[], columns: number, min = 0, max?: number): string {
  const shown = values.slice(-columns)
  if (shown.length === 0) return ""
  const top = max ?? Math.max(...shown)
  const range = top - min || 1
  return shown.map((value) => LEVELS[Math.max(0, Math.min(7, Math.round(((value - min) / range) * 7)))]).join("")
}
