import { drawBox, drawLines, type Frame, type Key, type Line, type Rect, ScrollArea, split, text, widthOf } from "tui"
import { type Rendered, render } from "./blocks.ts"
import type { Block, Spec } from "./spec.ts"
import { fit, Painter, padEnd } from "./style.ts"

export interface ViewState {
  id: string
  /** A última spec válida, que continua na tela quando o arquivo quebra. */
  spec: Spec | null
  /** Os erros do arquivo como ele está agora. */
  errors: string[]
  updatedAt: Date | null
}

export interface ViewOptions {
  state: () => ViewState
  onQuit?: () => void
  onReload?: () => void
}

interface Placed {
  block: Block
  rect: Rect
  rendered: Rendered
  natural: number
  min: number
  max: number
}

interface Row {
  cells: Placed[]
  natural: number
  min: number
  /** Até onde a linha cresce quando sobra altura: a do bloco que mais cresce. */
  max: number
  height: number
}

const BORDER = 2
const PADDING = 2

/** Mede os blocos de cada linha do layout na largura que eles vão ter. */
function measure(frame: Frame, spec: Spec, width: number): Row[] {
  const byId = new Map(spec.blocks.map((block) => [block.id, block]))
  return spec.layout.map((ids) => {
    const blocks = ids.map((id) => byId.get(id)).filter((block): block is Block => block !== undefined)
    const rects = split(
      { x: 0, y: 0, columns: width, rows: 1 },
      "columns",
      blocks.map((b) => -b.width),
      1,
    )
    const cells = blocks.map((block, i): Placed => {
      const rect = rects[i]
      const rendered = render(frame, block, Math.max(1, rect.columns - BORDER - PADDING))
      let natural: number
      let min: number
      let max: number
      if (rendered.kind === "lines") {
        const { head, body } = rendered.content
        natural = head.length + Math.max(1, body.length)
        min = head.length + Math.min(Math.max(1, body.length), 3)
        max = natural
      } else {
        natural = rendered.custom.natural
        min = rendered.custom.min
        max = rendered.custom.max
      }
      if (block.height !== undefined) {
        natural = block.height - BORDER
        min = natural
        max = natural
      }
      return { block, rect, rendered, natural: natural + BORDER, min: min + BORDER, max: max + BORDER }
    })
    const natural = Math.max(...cells.map((c) => c.natural))
    return {
      cells,
      natural,
      min: Math.min(natural, Math.max(...cells.map((c) => c.min))),
      max: Math.max(natural, ...cells.map((c) => c.max)),
      height: natural,
    }
  })
}

/** Divide a altura entre as linhas: sobra vai para gráficos, falta sai de quem pode encolher. */
function allocate(rows: Row[], available: number) {
  const total = rows.reduce((sum, row) => sum + row.natural, 0)
  if (total <= available) {
    let extra = available - total
    while (extra > 0) {
      const growing = rows.filter((row) => row.height < row.max)
      if (growing.length === 0) break
      for (const row of growing) {
        if (extra === 0) break
        row.height++
        extra--
      }
    }
    return
  }
  let deficit = total - available
  while (deficit > 0) {
    let pick: Row | null = null
    for (const row of rows)
      if (row.height > row.min && (!pick || row.height - row.min > pick.height - pick.min)) pick = row
    if (!pick) break
    pick.height--
    deficit--
  }
}

function drawSpans(frame: Frame, x: number, y: number, line: Line, clip?: Rect) {
  let at = x
  for (const span of line) at = text(frame, at, y, span.text, span.style, clip)
}

function drawBlock(frame: Frame, p: Painter, placed: Placed, y: number, height: number) {
  const { block, rendered } = placed
  const outer = { x: placed.rect.x, y, columns: placed.rect.columns, rows: height }
  const border = block.tone ? p.style(p.tone(block.tone)) : p.style(p.muted)
  const titleStyle = block.tone ? p.style(p.tone(block.tone, { bold: true })) : p.style({ bold: true })
  const box = drawBox(frame.cells, outer, {
    border: "rounded",
    style: border,
    title: block.title ? ` ${block.title} ` : undefined,
    titleStyle,
  })
  const inner = { x: box.x + 1, y: box.y, columns: Math.max(0, box.columns - PADDING), rows: box.rows }
  if (inner.rows <= 0 || inner.columns <= 0) return

  if (rendered.kind === "custom") {
    rendered.custom.draw(frame, inner)
    return
  }
  const { head, body } = rendered.content
  const headRows = Math.min(head.length, inner.rows)
  if (headRows > 0) drawLines(frame, { ...inner, rows: headRows }, head)
  const rest = { ...inner, y: inner.y + headRows, rows: inner.rows - headRows }
  if (rest.rows <= 0) return
  if (body.length <= rest.rows) {
    drawLines(frame, rest, body)
    return
  }
  // Não coube: rola, com a barra no espaço do respiro da direita.
  ScrollArea.Root(frame, { id: `block-${block.id}`, label: block.title ?? block.id, total: body.length }, (scroll) =>
    ScrollArea.Viewport(scroll, { ...rest, columns: rest.columns + 1 }, (viewport) =>
      drawLines(frame, viewport.rect, body, viewport.api.offset()),
    ),
  )
}

function clock(date: Date | null): string {
  if (!date) return ""
  return date.toTimeString().slice(0, 8)
}

export function createView(options: ViewOptions) {
  /** A primeira linha do layout na tela, quando nem tudo cabe. */
  let scroll = 0
  let hidden = 0

  function view(frame: Frame) {
    const state = options.state()
    const p = new Painter(frame)
    const { columns, rows } = frame.rect
    const spec = state.spec

    // Cabeçalho: título à esquerda, id e hora da última versão à direita.
    const right = `vis-${state.id}${state.updatedAt ? ` · ${clock(state.updatedAt)}` : ""}`
    const left: Line = [
      p.span(" ◆ ", p.tone("info", { bold: true })),
      p.span(spec?.title ?? "herdr-vis", { bold: true }),
      p.span(spec?.subtitle ? `  ${spec.subtitle}` : "", p.muted),
    ]
    drawSpans(frame, 0, 0, fit(left, Math.max(0, columns - widthOf(right) - 2)))
    text(frame, Math.max(0, columns - widthOf(right) - 1), 0, right, p.muted)

    const body = { x: 0, y: 1, columns, rows: Math.max(0, rows - 2) }
    if (!spec) {
      const lines: Line[] = [
        [p.span("A spec ainda não é válida:", p.tone("bad", { bold: true }))],
        [],
        ...state.errors.map((error) => [p.span(`• ${error}`, p.tone("bad"))]),
        [],
        [p.span("Corrija o arquivo: a tela atualiza sozinha.", p.muted)],
      ]
      drawLines(
        frame,
        { x: 2, y: 2, columns: columns - 4, rows: rows - 3 },
        lines.map((l) => fit(l, columns - 4)),
      )
      footer(frame, p, state)
      return
    }

    const measured = measure(frame, spec, columns)
    allocate(measured, body.rows)
    scroll = Math.max(0, Math.min(scroll, measured.length - 1))
    let y = body.y
    let shown = 0
    for (let i = scroll; i < measured.length; i++) {
      const row = measured[i]
      if (y + row.height > body.y + body.rows) break
      for (const cell of row.cells) drawBlock(frame, p, cell, y, row.height)
      y += row.height
      shown++
    }
    hidden = measured.length - scroll - shown
    footer(frame, p, state)
  }

  function footer(frame: Frame, p: Painter, state: ViewState) {
    const { columns, rows } = frame.rect
    const y = rows - 1
    if (state.errors.length > 0 && state.spec) {
      const message = ` ✗ spec inválida, mostrando a última válida: ${state.errors[0]}`
      text(frame, 0, y, padEnd(message, columns), p.tone("bad"))
      return
    }
    const parts = ["q fecha", "r recarrega"]
    if (scroll > 0 || hidden > 0) {
      const where = [hidden > 0 ? `+${hidden} abaixo` : "", scroll > 0 ? `${scroll} acima` : ""].filter(Boolean)
      parts.push(`j/k rola a tela (${where.join(", ")})`)
    }
    text(frame, 1, y, parts.join(" · "), p.muted)
  }

  function keys(key: Key): boolean {
    if (key.name === "escape" || (key.name === "char" && key.text === "q") || (key.ctrl && key.base === "c")) {
      options.onQuit?.()
      return true
    }
    if (key.name === "char" && key.text === "r") {
      options.onReload?.()
      return true
    }
    // Os blocos que rolam ficam com as setas e a roda sobre eles; a tela, com j/k e a roda no resto.
    const wheel = key.name === "mouse" ? key.mouse?.action : undefined
    if ((key.name === "char" && key.text === "j") || wheel === "scroll-down") {
      if (hidden > 0) scroll++
      return true
    }
    if ((key.name === "char" && key.text === "k") || wheel === "scroll-up") {
      scroll = Math.max(0, scroll - 1)
      return true
    }
    return false
  }

  return { view, keys }
}
