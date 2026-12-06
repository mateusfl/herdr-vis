import {
  type Cells,
  createCells,
  createSpring,
  drawBox,
  drawLines,
  type Frame,
  type Key,
  type Line,
  type Rect,
  ScrollArea,
  split,
  text,
  widthOf,
} from "tui"
import { describe, type Rendered, render } from "./blocks.ts"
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
  /** O título de um bloco sem borda, que vai na primeira linha dele. */
  title: Line | null
  /** A descrição, já quebrada na largura, com uma linha em branco depois. */
  description: Line[]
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

/** Sem borda, o bloco recua uma coluna de cada lado; com borda, a borda e um respiro. */
const insetOf = (block: Block) => (block.border ? 2 : 1)
const chromeOf = (block: Block) => (block.border ? 2 : 0)

/** Mede os blocos de cada linha do layout na largura que eles vão ter. */
function measure(frame: Frame, spec: Spec, width: number): Row[] {
  const p = new Painter(frame)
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
      const columns = Math.max(1, rect.columns - 2 * insetOf(block))
      const rendered = render(frame, block, columns)
      const title =
        !block.border && block.title && block.type !== "heading"
          ? fit([p.span(block.title, p.tone(block.tone, { bold: true }))], columns)
          : null
      const description = block.description ? [...describe(p, block.description, columns), []] : []
      let natural: number
      let min: number
      let max: number
      if (rendered.kind === "lines") {
        const { head, body } = rendered.content
        natural = head.length + Math.max(1, body.length)
        min = head.length + Math.min(Math.max(1, body.length), 3)
        max = natural
      } else {
        ;({ natural, min, max } = rendered.custom)
      }
      const extra = chromeOf(block) + (title ? 1 : 0) + description.length
      if (block.height !== undefined) {
        natural = block.height - extra
        min = natural
        max = natural
      }
      return {
        block,
        rect,
        rendered,
        title,
        description,
        natural: natural + extra,
        min: min + extra,
        max: max + extra,
      }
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

/**
 * Desenha um bloco. Com `scrollable`, um corpo que não cabe vira uma área que rola; sem ele
 * (na página que rola inteira), o corpo é cortado com um aviso do que ficou de fora.
 */
function drawBlock(frame: Frame, p: Painter, placed: Placed, y: number, height: number, scrollable: boolean) {
  const { block, rendered } = placed
  const outer = { x: placed.rect.x, y, columns: placed.rect.columns, rows: height }
  let inner: Rect
  if (block.border) {
    const box = drawBox(frame.cells, outer, {
      border: "rounded",
      style: p.style(block.tone ? p.tone(block.tone) : p.line),
      title: block.title ? ` ${block.title} ` : undefined,
      titleStyle: p.style(p.tone(block.tone, { bold: true })),
    })
    inner = { x: box.x + 1, y: box.y, columns: Math.max(0, box.columns - 2), rows: box.rows }
  } else {
    inner = { x: outer.x + 1, y: outer.y, columns: Math.max(0, outer.columns - 2), rows: outer.rows }
  }
  const take = (lines: Line[]) => {
    const rows = Math.min(lines.length, inner.rows)
    if (rows > 0) drawLines(frame, { ...inner, rows }, lines)
    inner = { ...inner, y: inner.y + rows, rows: inner.rows - rows }
  }
  if (placed.title) take([placed.title])
  take(placed.description)
  if (inner.rows <= 0 || inner.columns <= 0) return

  if (rendered.kind === "custom") {
    rendered.custom.draw(frame, inner)
    return
  }
  const { head, body } = rendered.content
  take(head)
  if (inner.rows <= 0) return
  if (body.length <= inner.rows) {
    drawLines(frame, inner, body)
  } else if (scrollable) {
    // Não coube: rola, com a barra no espaço do respiro da direita.
    const rest = inner
    ScrollArea.Root(frame, { id: `block-${block.id}`, label: block.title ?? block.id, total: body.length }, (scroll) =>
      ScrollArea.Viewport(scroll, { ...rest, columns: rest.columns + 1 }, (viewport) =>
        drawLines(frame, viewport.rect, body, viewport.api.offset()),
      ),
    )
  } else {
    const shown = inner.rows - 1
    drawLines(frame, { ...inner, rows: shown }, body)
    text(frame, inner.x, inner.y + shown, `… +${body.length - shown} linhas`, p.muted, inner)
  }
}

const CLUSTER = 0x80000000

/** Copia linhas inteiras de uma tela para outra, levando junto os caracteres compostos. */
function blit(source: Cells, from: number, target: Cells, to: number, rows: number, columns: number) {
  const width = Math.min(columns, source.columns, target.columns)
  for (let row = 0; row < rows; row++) {
    const sy = from + row
    const ty = to + row
    if (sy < 0 || sy >= source.rows || ty < 0 || ty >= target.rows) continue
    for (let x = 0; x < width; x++) {
      const si = sy * source.columns + x
      const ti = ty * target.columns + x
      let char = source.chars[si]
      if (char >= CLUSTER) {
        target.clusters.push(source.clusters[char - CLUSTER] ?? " ")
        char = (CLUSTER | (target.clusters.length - 1)) >>> 0
      }
      target.chars[ti] = char
      target.styles[ti] = source.styles[si]
      target.widths[ti] = source.widths[si]
    }
  }
}

function clock(date: Date | null): string {
  if (!date) return ""
  return date.toTimeString().slice(0, 8)
}

export function createView(options: ViewOptions) {
  /**
   * Quando nem tudo cabe, a página inteira é desenhada fora da tela e a janela visível rola
   * por ela, linha a linha, com uma mola para o movimento ser contínuo.
   */
  const offset = createSpring(0, { stiffness: 300, damping: 34 })
  let page = { height: 0, view: 0 }

  const maxOffset = () => Math.max(0, page.height - page.view)
  const scrollTo = (target: number) => offset.to(Math.max(0, Math.min(maxOffset(), Math.round(target))))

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
      page = { height: 0, view: body.rows }
      footer(frame, p, state)
      return
    }

    const measured = measure(frame, spec, columns)
    const natural = measured.reduce((sum, row) => sum + row.natural, 0)
    if (natural <= body.rows) {
      // Cabe tudo: um painel fixo, com a sobra de altura para os gráficos.
      page = { height: natural, view: body.rows }
      offset.set(0)
      allocate(measured, body.rows)
      let y = body.y
      for (const row of measured) {
        for (const cell of row.cells) drawBlock(frame, p, cell, y, row.height, true)
        y += row.height
      }
    } else {
      // Não cabe: cada bloco com a altura que pede, numa página que rola. A última coluna é da barra.
      const width = columns - 1
      const rowsOfPage = measure(frame, spec, width)
      const height = rowsOfPage.reduce((sum, row) => sum + row.natural, 0)
      page = { height, view: body.rows }
      if (offset.target > maxOffset()) offset.to(maxOffset())
      const cells = createCells(width, height)
      const pageFrame: Frame = { ...frame, cells, rect: { x: 0, y: 0, columns: width, rows: height } }
      let y = 0
      for (const row of rowsOfPage) {
        for (const cell of row.cells) drawBlock(pageFrame, p, cell, y, row.natural, false)
        y += row.natural
      }
      const top = Math.round(offset.update(frame))
      blit(cells, top, frame.cells, body.y, body.rows, width)
      scrollbar(frame, p, { x: columns - 1, y: body.y, columns: 1, rows: body.rows }, top)
    }
    footer(frame, p, state)
  }

  function scrollbar(frame: Frame, p: Painter, rect: Rect, top: number) {
    const thumb = Math.max(1, Math.round((rect.rows * page.view) / page.height))
    const at = Math.round(((rect.rows - thumb) * top) / Math.max(1, maxOffset()))
    for (let row = 0; row < rect.rows; row++) {
      const inThumb = row >= at && row < at + thumb
      text(frame, rect.x, rect.y + row, inThumb ? "┃" : "│", inThumb ? p.tone("info") : p.line)
    }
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
    if (maxOffset() > 0) {
      const percent = Math.round((offset.target / maxOffset()) * 100)
      parts.push(`↑↓ PgUp PgDn rolam · ${percent}%`)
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
    if (maxOffset() === 0) return false
    // Só chega aqui o que nenhum bloco tomou: na página que rola, nenhum bloco rola sozinho.
    const pageStep = Math.max(1, page.view - 2)
    const char = key.name === "char" ? key.text : ""
    const wheel = key.name === "mouse" ? key.mouse?.action : undefined
    if (key.name === "down" || char === "j") scrollTo(offset.target + 1)
    else if (key.name === "up" || char === "k") scrollTo(offset.target - 1)
    else if (wheel === "scroll-down") scrollTo(offset.target + 3)
    else if (wheel === "scroll-up") scrollTo(offset.target - 3)
    else if (key.name === "pagedown" || char === " " || (key.ctrl && key.base === "d"))
      scrollTo(offset.target + pageStep)
    else if (key.name === "pageup" || (key.ctrl && key.base === "u")) scrollTo(offset.target - pageStep)
    else if (key.name === "home" || char === "g") scrollTo(0)
    else if (key.name === "end" || char === "G") scrollTo(maxOffset())
    else return false
    return true
  }

  return { view, keys }
}
