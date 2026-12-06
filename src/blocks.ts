import { createChart, createMarkdown, type Frame, type Line, type Rect, type Styles, text, widthOf } from "tui"
import type {
  BarBlock,
  Block,
  HeadingBlock,
  HeatmapBlock,
  KvBlock,
  LineBlock,
  MarkdownBlock,
  ProgressBlock,
  SparklineBlock,
  StatsBlock,
  TableBlock,
  TimelineBlock,
  TreeBlock,
  TreeNode,
} from "./spec.ts"
import { barText, fit, formatNumber, Painter, padEnd, padStart, SERIES, sparkText } from "./style.ts"

/**
 * O que um bloco de texto desenha: linhas fixas no topo (o cabeçalho de uma tabela) e o corpo,
 * que rola quando não cabe.
 */
export interface Content {
  head: Line[]
  body: Line[]
}

/** Um bloco que se desenha sozinho num retângulo, como o gráfico de linha. */
export interface Custom {
  natural: number
  min: number
  /** Até onde cresce com a sobra de altura da tela. */
  max: number
  draw: (frame: Frame, rect: Rect) => void
}

export type Rendered = { kind: "lines"; content: Content } | { kind: "custom"; custom: Custom }

const markdowns = new WeakMap<Styles, ReturnType<typeof createMarkdown>>()
const charts = new Map<string, ReturnType<typeof createChart>>()

function markdownLines(p: Painter, source: string, columns: number): Line[] {
  let md = markdowns.get(p.frame.styles)
  if (!md) {
    md = createMarkdown(p.frame.styles, p.frame.theme)
    markdowns.set(p.frame.styles, md)
  }
  return md.lines(source, columns)
}

function markdown(p: Painter, block: MarkdownBlock, columns: number): Content {
  return { head: [], body: markdownLines(p, block.text, columns) }
}

/**
 * Um texto de contexto: Markdown com o texto comum apagado, para ficar atrás do conteúdo.
 * Negrito, código e links mantêm o destaque.
 */
export function describe(p: Painter, source: string, columns: number): Line[] {
  const muted = p.style(p.muted)
  return markdownLines(p, source, columns).map((line) =>
    line.map((span) => (span.style === 0 ? { text: span.text, style: muted } : span)),
  )
}

function heading(p: Painter, block: HeadingBlock, columns: number): Content {
  const title = fit([p.span(block.title, p.tone(block.tone ?? "info", { bold: true }))], columns)
  const used = title.reduce((sum, span) => sum + widthOf(span.text), 0)
  const rule = columns - used - 1 > 0 ? [p.span(` ${"─".repeat(columns - used - 1)}`, p.line)] : []
  // Uma linha em branco antes separa a seção do que vem acima.
  const body: Line[] = [[], [...title, ...rule]]
  if (block.text) body.push(...describe(p, block.text, columns))
  return { head: [], body }
}

function stats(p: Painter, block: StatsBlock, columns: number): Content {
  const items = block.items
  if (items.length === 0) return { head: [], body: [] }
  const widest = Math.max(
    ...items.map((s) => Math.max(widthOf(s.label), widthOf(s.value) + widthOf(s.delta ?? "") + 2)),
  )
  const minWidth = Math.min(columns, Math.max(14, widest + 3))
  const perRow = Math.max(1, Math.min(items.length, Math.floor((columns + 2) / (minWidth + 2))))
  const width = Math.floor((columns - 2 * (perRow - 1)) / perRow)
  const body: Line[] = []
  for (let start = 0; start < items.length; start += perRow) {
    const group = items.slice(start, start + perRow)
    const third = group.some((s) => s.spark || s.hint)
    const rows: Line[] = third ? [[], [], []] : [[], []]
    group.forEach((s, index) => {
      const accent = p.span("▍ ", p.tone(s.tone ?? "info"))
      const inner = width - 2
      const deltaTone = s.deltaTone ?? (s.delta?.trim().startsWith("-") ? "bad" : s.delta ? "good" : undefined)
      const cells: Line[] = [
        [accent, p.span(padEnd(s.label, inner), p.muted)],
        fit(
          [
            accent,
            p.span(s.value, p.tone(s.tone, { bold: true })),
            p.span(s.delta ? `  ${s.delta}` : "", p.tone(deltaTone)),
          ],
          width,
        ),
      ]
      if (third) {
        const extra = s.spark
          ? p.span(sparkText(s.spark, inner), p.tone(s.tone ?? "info"))
          : p.span(s.hint ?? "", p.muted)
        cells.push(fit([accent, extra], width))
      }
      cells.forEach((cell, row) => {
        const gap = index < group.length - 1 ? 2 : 0
        const pad = width - cell.reduce((sum, span) => sum + widthOf(span.text), 0) + gap
        rows[row].push(...cell, p.span(" ".repeat(Math.max(0, pad))))
      })
    })
    if (body.length > 0) body.push([])
    body.push(...rows)
  }
  return { head: [], body }
}

/** Rótulo, barra e valor por linha: o miolo de `bar` e `progress`. */
function bars(
  p: Painter,
  items: { label: string; ratio: number; display: string; tone?: string }[],
  columns: number,
  track: boolean,
  defaultTone: string,
): Content {
  const labelWidth = Math.min(Math.max(0, ...items.map((i) => widthOf(i.label))), Math.floor(columns * 0.4))
  const valueWidth = Math.max(0, ...items.map((i) => widthOf(i.display)))
  const barWidth = Math.max(1, columns - labelWidth - valueWidth - 2)
  const body = items.map((item) => {
    const { filled, rest } = barText(item.ratio, barWidth)
    const tone = (item.tone ?? defaultTone) as Parameters<Painter["tone"]>[0]
    return fit(
      [
        p.span(`${padEnd(item.label, labelWidth)} `),
        p.span(filled, p.tone(tone)),
        p.span(track ? "░".repeat(rest.length) : rest, p.line),
        p.span(` ${padStart(item.display, valueWidth)}`, p.muted),
      ],
      columns,
    )
  })
  return { head: [], body }
}

function bar(p: Painter, block: BarBlock, columns: number): Content {
  const top = block.max ?? Math.max(0, ...block.items.map((i) => i.value))
  return bars(
    p,
    block.items.map((i) => ({
      label: i.label,
      ratio: i.value / (top || 1),
      display: i.display ?? formatNumber(i.value, block.unit),
      tone: i.tone,
    })),
    columns,
    false,
    "info",
  )
}

function progress(p: Painter, block: ProgressBlock, columns: number): Content {
  return bars(
    p,
    block.items.map((i) => ({ label: i.label, ratio: i.value, display: i.display ?? "", tone: i.tone })),
    columns,
    true,
    "good",
  )
}

function sparkline(p: Painter, block: SparklineBlock, columns: number): Content {
  const labelWidth = Math.min(Math.max(0, ...block.items.map((i) => widthOf(i.label))), Math.floor(columns * 0.4))
  const shown = block.items.map((i) => i.value ?? formatNumber(i.values.at(-1) ?? 0))
  const valueWidth = Math.max(0, ...shown.map(widthOf))
  const sparkWidth = Math.max(1, columns - labelWidth - valueWidth - 2)
  const body = block.items.map((item, index) =>
    fit(
      [
        p.span(`${padEnd(item.label, labelWidth)} `),
        p.span(
          padEnd(sparkText(item.values, sparkWidth, Math.min(0, ...item.values)), sparkWidth),
          p.tone(item.tone ?? "info"),
        ),
        p.span(` ${padStart(shown[index], valueWidth)}`, { bold: true }),
      ],
      columns,
    ),
  )
  return { head: [], body }
}

function table(p: Painter, block: TableBlock, columns: number): Content {
  const count = block.columns.length
  const widths = block.columns.map(
    (column, i) => column.width ?? Math.max(widthOf(column.label), ...block.rows.map((row) => widthOf(row[i] ?? ""))),
  )
  // Sem espaço, encolhe a coluna mais larga até caber (nunca abaixo de 3 células).
  const room = columns - 2 * (count - 1)
  while (widths.reduce((a, b) => a + b, 0) > room) {
    const widest = widths.indexOf(Math.max(...widths))
    if (widths[widest] <= 3) break
    widths[widest]--
  }
  const cell = (value: string, i: number) =>
    block.columns[i].align === "right" ? padStart(value, widths[i]) : padEnd(value, widths[i])
  const join = (values: string[]) => values.map(cell).join("  ")
  const head: Line[] = [
    fit([p.span(join(block.columns.map((c) => c.label)), { bold: true })], columns),
    [p.span("─".repeat(Math.min(columns, widths.reduce((a, b) => a + b, 0) + 2 * (count - 1))), p.line)],
  ]
  const body = block.rows.map((row) => fit([p.span(join(block.columns.map((_, i) => row[i] ?? "")))], columns))
  return { head, body }
}

function kv(p: Painter, block: KvBlock, columns: number): Content {
  const keyWidth = Math.min(Math.max(0, ...block.items.map((i) => widthOf(i.key))), Math.floor(columns * 0.45))
  const body = block.items.map((item) =>
    fit([p.span(`${padEnd(item.key, keyWidth)}  `, p.muted), p.span(item.value, p.tone(item.tone))], columns),
  )
  return { head: [], body }
}

function tree(p: Painter, block: TreeBlock, columns: number): Content {
  const body: Line[] = []
  const walk = (nodes: TreeNode[], prefix: string, top: boolean) => {
    nodes.forEach((node, index) => {
      const last = index === nodes.length - 1
      const branch = top ? "" : last ? "└─ " : "├─ "
      const parent = node.children.length > 0
      const label = p.span(node.label, p.tone(node.tone ?? (parent ? "info" : undefined), { bold: parent }))
      const detail = node.detail ? [p.span(`  ${node.detail}`, p.muted)] : []
      body.push(fit([p.span(prefix + branch, p.line), label, ...detail], columns))
      walk(node.children, top ? prefix : prefix + (last ? "   " : "│  "), false)
    })
  }
  walk(block.items, "", true)
  return { head: [], body }
}

function timeline(p: Painter, block: TimelineBlock, columns: number): Content {
  const timeWidth = Math.max(0, ...block.items.map((i) => widthOf(i.time ?? "")))
  const gutter = timeWidth > 0 ? timeWidth + 2 : 0
  const body: Line[] = []
  block.items.forEach((item, index) => {
    const last = index === block.items.length - 1
    body.push(
      fit(
        [
          p.span("● ", p.tone(item.tone ?? "info")),
          p.span(timeWidth > 0 ? padEnd(item.time ?? "", gutter) : "", p.muted),
          p.span(item.title),
        ],
        columns,
      ),
    )
    if (item.detail) {
      body.push(
        fit([p.span(last ? "  " : "│ ", p.line), p.span(" ".repeat(gutter)), p.span(item.detail, p.muted)], columns),
      )
    }
  })
  return { head: [], body }
}

const SHADES = ["░", "▒", "▓", "█"]

function heatmap(p: Painter, block: HeatmapBlock, columns: number): Content {
  const labelWidth = Math.max(0, ...block.rows.map(widthOf))
  const room = columns - labelWidth - 1
  // Células de 1 a 4 colunas; a partir de 3, a última fica vazia e separa as vizinhas.
  const cell = Math.max(1, Math.min(4, Math.floor(room / Math.max(1, block.columns.length))))
  const ink = cell >= 3 ? cell - 1 : cell
  const shown = Math.min(block.columns.length, Math.floor(room / cell))
  const top = block.max ?? Math.max(0, ...block.values.flat())

  // Rótulos das colunas onde couberem, sem se sobrepor.
  const header = Array.from({ length: shown * cell }, () => " ")
  let free = 0
  block.columns.slice(0, shown).forEach((label, i) => {
    const at = i * cell
    if (at < free || !label) return
    if (at + widthOf(label) > header.length) return
    for (let k = 0; k < label.length; k++) header[at + k] = label[k]
    free = at + widthOf(label) + 1
  })
  const head: Line[] = [[p.span(" ".repeat(labelWidth + 1)), p.span(header.join(""), p.muted)]]

  const tone = block.tone ?? "good"
  const body: Line[] = block.values.map((row, r) => {
    const line: Line = [p.span(`${padEnd(block.rows[r] ?? "", labelWidth)} `, p.muted)]
    for (let i = 0; i < shown; i++) {
      const value = row[i] ?? 0
      if (value <= 0 || top <= 0) {
        line.push(p.span("·".padEnd(cell), p.muted))
      } else {
        const level = Math.min(3, Math.floor((value / top) * 4 - 1e-9))
        line.push(p.span(SHADES[level].repeat(ink), p.tone(tone)), p.span(" ".repeat(cell - ink)))
      }
    }
    return line
  })
  body.push([])
  body.push([
    p.span(" ".repeat(labelWidth + 1)),
    p.span("menos · ", p.muted),
    p.span(SHADES.join(" "), p.tone(tone)),
    p.span(` mais  (máx. ${formatNumber(top)})`, p.muted),
  ])
  return { head, body }
}

function line(block: LineBlock): Custom {
  const named = block.series.some((s) => s.name)
  const labeled = (block.labels?.length ?? 0) > 0
  const natural = 10 + (named ? 1 : 0) + (labeled ? 1 : 0)
  return {
    natural,
    min: 4 + (named ? 1 : 0) + (labeled ? 1 : 0),
    // Mais alto que isso, o gráfico só espaça os pontos e rouba a tela dos outros blocos.
    max: natural + 6,
    draw(frame, rect) {
      const p = new Painter(frame)
      let chartRect = rect
      if (named) {
        const legend: Line = []
        block.series.forEach((s, i) => {
          legend.push(
            p.span("━ ", p.tone(s.tone ?? SERIES[i % SERIES.length])),
            p.span(`${s.name ?? `série ${i + 1}`}   `),
          )
        })
        drawLine(frame, rect.x, rect.y, fit(legend, rect.columns))
        chartRect = { ...chartRect, y: chartRect.y + 1, rows: chartRect.rows - 1 }
      }
      if (labeled) chartRect = { ...chartRect, rows: chartRect.rows - 1 }
      if (chartRect.rows < 1) return

      const all = block.series.flatMap((s) => s.values).filter((v): v is number => v !== null)
      const min = block.min ?? Math.min(...all)
      const max = block.max ?? Math.max(...all)
      const format = (value: number) => formatNumber(Math.round(value * 100) / 100, block.unit)
      let chart = charts.get(block.id)
      if (!chart) {
        chart = createChart()
        charts.set(block.id, chart)
      }
      chart.draw(frame, chartRect, {
        series: block.series.map((s, i) => ({
          values: s.values.map((v) => (v === null ? Number.NaN : v)),
          style: p.tone(s.tone ?? SERIES[i % SERIES.length]),
        })),
        min: Number.isFinite(min) ? min : undefined,
        max: Number.isFinite(max) ? max : undefined,
        format,
      })

      if (labeled && block.labels) {
        const gutter =
          Number.isFinite(min) && Number.isFinite(max) ? Math.max(format(min).length, format(max).length) + 1 : 0
        const x0 = chartRect.x + gutter
        const width = chartRect.columns - gutter
        const labels = block.labels
        const y = chartRect.y + chartRect.rows
        const muted = p.muted
        // Primeiro, último e os do meio que couberem sem encostar.
        const slots = Math.max(2, Math.min(labels.length, Math.floor(width / (Math.max(...labels.map(widthOf)) + 2))))
        let free = x0
        for (let k = 0; k < slots; k++) {
          const index = slots === 1 ? 0 : Math.round((k * (labels.length - 1)) / (slots - 1))
          const label = labels[index] ?? ""
          const at = labels.length > 1 ? Math.round((index * (width - 1)) / (labels.length - 1)) : 0
          const x = Math.min(x0 + at - (k === 0 ? 0 : Math.floor(widthOf(label) / 2)), x0 + width - widthOf(label))
          if (x < free) continue
          text(frame, x, y, label, muted, rect)
          free = x + widthOf(label) + 1
        }
      }
    },
  }
}

function drawLine(frame: Frame, x: number, y: number, spans: Line) {
  let at = x
  for (const span of spans) at = text(frame, at, y, span.text, span.style)
}

/** Desenha um bloco já com a largura útil que ele vai ter. */
export function render(frame: Frame, block: Block, columns: number): Rendered {
  const p = new Painter(frame)
  switch (block.type) {
    case "line":
      return { kind: "custom", custom: line(block) }
    case "heading":
      return { kind: "lines", content: heading(p, block, columns) }
    case "markdown":
      return { kind: "lines", content: markdown(p, block, columns) }
    case "stats":
      return { kind: "lines", content: stats(p, block, columns) }
    case "bar":
      return { kind: "lines", content: bar(p, block, columns) }
    case "progress":
      return { kind: "lines", content: progress(p, block, columns) }
    case "sparkline":
      return { kind: "lines", content: sparkline(p, block, columns) }
    case "table":
      return { kind: "lines", content: table(p, block, columns) }
    case "kv":
      return { kind: "lines", content: kv(p, block, columns) }
    case "tree":
      return { kind: "lines", content: tree(p, block, columns) }
    case "timeline":
      return { kind: "lines", content: timeline(p, block, columns) }
    case "heatmap":
      return { kind: "lines", content: heatmap(p, block, columns) }
  }
}
