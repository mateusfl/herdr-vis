import { formatNumber } from "./format.ts"

/**
 * A spec de uma visualização: o JSON que o agente escreve. `parseSpec` aceita as formas que um
 * agente costuma escrever (pares, objetos, mapas) e devolve uma forma única, ou erros com o
 * caminho exato do problema.
 */

export const TONES = ["default", "good", "bad", "warn", "info", "accent", "muted"] as const
export type Tone = (typeof TONES)[number]

export interface Common {
  id: string
  title?: string
  /** Texto curto de contexto, embaixo do título e antes do conteúdo. Aceita Markdown inline. */
  description?: string
  /** Linhas totais, com a borda. */
  height?: number
  /** Peso da largura na linha do layout. */
  width: number
  /** Cor da borda: um bloco com tom vira um destaque. */
  tone?: Tone
  /** Sem borda, o bloco fica solto na página: bom para prosa e títulos de seção. */
  border: boolean
}

/** Um título de seção, sem borda: `title` em destaque e `text` como descrição. */
export interface HeadingBlock extends Common {
  type: "heading"
  title: string
  text?: string
}

export interface MarkdownBlock extends Common {
  type: "markdown"
  text: string
}
export interface Stat {
  label: string
  value: string
  delta?: string
  deltaTone?: Tone
  tone?: Tone
  spark?: number[]
  hint?: string
}
export interface StatsBlock extends Common {
  type: "stats"
  items: Stat[]
}
export interface BarItem {
  label: string
  value: number
  display?: string
  tone?: Tone
}
export interface BarBlock extends Common {
  type: "bar"
  items: BarItem[]
  unit?: string
  max?: number
}
export interface ProgressBlock extends Common {
  type: "progress"
  items: BarItem[]
}
export interface Series {
  name?: string
  values: (number | null)[]
  tone?: Tone
}
export interface LineBlock extends Common {
  type: "line"
  series: Series[]
  labels?: string[]
  min?: number
  max?: number
  unit?: string
}
export interface SparkItem {
  label: string
  values: number[]
  value?: string
  tone?: Tone
}
export interface SparklineBlock extends Common {
  type: "sparkline"
  items: SparkItem[]
}
export interface Column {
  label: string
  align: "left" | "right"
  width?: number
}
export interface TableBlock extends Common {
  type: "table"
  columns: Column[]
  rows: string[][]
}
export interface KvItem {
  key: string
  value: string
  tone?: Tone
}
export interface KvBlock extends Common {
  type: "kv"
  items: KvItem[]
}
export interface TreeNode {
  label: string
  detail?: string
  tone?: Tone
  children: TreeNode[]
}
export interface TreeBlock extends Common {
  type: "tree"
  items: TreeNode[]
}
export interface TimelineItem {
  title: string
  time?: string
  detail?: string
  tone?: Tone
}
export interface TimelineBlock extends Common {
  type: "timeline"
  items: TimelineItem[]
}
export interface HeatmapBlock extends Common {
  type: "heatmap"
  rows: string[]
  columns: string[]
  values: number[][]
  max?: number
}

export type Block =
  | HeadingBlock
  | MarkdownBlock
  | StatsBlock
  | BarBlock
  | ProgressBlock
  | LineBlock
  | SparklineBlock
  | TableBlock
  | KvBlock
  | TreeBlock
  | TimelineBlock
  | HeatmapBlock

export type BlockType = Block["type"]

export interface Spec {
  title: string
  subtitle?: string
  blocks: Block[]
  /** Linhas da tela, cada uma com os ids dos blocos lado a lado. */
  layout: string[][]
}

export interface ParseResult {
  spec: Spec | null
  errors: string[]
  warnings: string[]
}

type Json = unknown
type Fields = Record<string, Json>

/** Os campos de cada tipo, além dos comuns: o que não estiver aqui vira aviso de digitação. */
const FIELDS: Record<BlockType, string[]> = {
  heading: ["text"],
  markdown: ["text"],
  stats: ["items"],
  bar: ["items", "unit", "max", "sort"],
  progress: ["items"],
  line: ["series", "values", "labels", "min", "max", "unit"],
  sparkline: ["items"],
  table: ["columns", "rows"],
  kv: ["items"],
  tree: ["items"],
  timeline: ["items"],
  heatmap: ["rows", "columns", "values", "max"],
}
const COMMON = ["id", "type", "title", "description", "height", "width", "tone", "border"]
export const BLOCK_TYPES = Object.keys(FIELDS) as BlockType[]

class Issues {
  errors: string[] = []
  warnings: string[] = []
  error(path: string, message: string) {
    this.errors.push(`${path}: ${message}`)
  }
  warn(path: string, message: string) {
    this.warnings.push(`${path}: ${message}`)
  }
}

const isObject = (value: Json): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value)

const describe = (value: Json) => (Array.isArray(value) ? "lista" : value === null ? "null" : typeof value)

function text(value: Json): string | undefined {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return undefined
}

/** Um valor para mostrar: número sai no formato do locale (62448 vira 62.448 em pt-BR). */
function shown(value: Json): string | undefined {
  return typeof value === "number" && Number.isFinite(value) ? formatNumber(value) : text(value)
}

function requireText(value: Json, path: string, issues: Issues): string {
  const result = text(value)
  if (result === undefined) issues.error(path, `esperava texto, veio ${describe(value)}`)
  return result ?? ""
}

function optionalText(value: Json, path: string, issues: Issues): string | undefined {
  if (value === undefined || value === null) return undefined
  return requireText(value, path, issues)
}

function number(value: Json, path: string, issues: Issues): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value)
  issues.error(path, `esperava número, veio ${JSON.stringify(value)}`)
  return 0
}

function optionalNumber(value: Json, path: string, issues: Issues): number | undefined {
  if (value === undefined || value === null) return undefined
  return number(value, path, issues)
}

function tone(value: Json, path: string, issues: Issues): Tone | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string" && (TONES as readonly string[]).includes(value)) return value as Tone
  issues.error(path, `tom inválido ${JSON.stringify(value)}; use um de: ${TONES.join(", ")}`)
  return undefined
}

function list(value: Json, path: string, issues: Issues): Json[] {
  if (Array.isArray(value)) return value
  issues.error(path, `esperava lista, veio ${describe(value)}`)
  return []
}

function numbers(value: Json, path: string, issues: Issues): number[] {
  return list(value, path, issues).map((item, index) => number(item, `${path}[${index}]`, issues))
}

/**
 * Itens com rótulo e valor em qualquer das formas comuns: `{"a": 1}`, `[["a", 1]]` ou
 * `[{"label": "a", "value": 1}]`. Devolve objetos com `label` e `value`.
 */
function pairs(value: Json, path: string, issues: Issues, keys: [string, string] = ["label", "value"]): Fields[] {
  const [first, second] = keys
  if (isObject(value)) return Object.entries(value).map(([label, item]) => ({ [first]: label, [second]: item }))
  return list(value, path, issues).map((item, index) => {
    if (Array.isArray(item)) return { [first]: item[0], [second]: item[1], tone: item[2] }
    if (isObject(item)) return item
    issues.error(`${path}[${index}]`, `esperava [${first}, ${second}] ou objeto, veio ${describe(item)}`)
    return {}
  })
}

function barItem(item: Fields, path: string, issues: Issues): BarItem {
  return {
    label: requireText(item.label ?? item.name, `${path}.label`, issues),
    value: number(item.value, `${path}.value`, issues),
    display: optionalText(item.display, `${path}.display`, issues),
    tone: tone(item.tone, `${path}.tone`, issues),
  }
}

function treeNodes(value: Json, path: string, issues: Issues): TreeNode[] {
  // Mapa: {"src/": {"cli.ts": "120 linhas"}}. Uma folha com texto vira o detalhe.
  if (isObject(value) && !("label" in value)) {
    return Object.entries(value).map(([label, child]) => {
      if (isObject(child) || Array.isArray(child))
        return { label, children: treeNodes(child, `${path}.${label}`, issues) }
      return { label, detail: child === null || child === undefined ? undefined : text(child), children: [] }
    })
  }
  const items = Array.isArray(value) ? value : [value]
  return items.map((item, index) => {
    const at = `${path}[${index}]`
    if (typeof item === "string") return { label: item, children: [] }
    if (!isObject(item)) {
      issues.error(at, `esperava texto ou {label, children}, veio ${describe(item)}`)
      return { label: "", children: [] }
    }
    return {
      label: requireText(item.label, `${at}.label`, issues),
      detail: optionalText(item.detail, `${at}.detail`, issues),
      tone: tone(item.tone, `${at}.tone`, issues),
      children: item.children === undefined ? [] : treeNodes(item.children, `${at}.children`, issues),
    }
  })
}

function block(raw: Json, index: number, issues: Issues): Block | null {
  const path = `blocks[${index}]`
  if (!isObject(raw)) {
    issues.error(path, `esperava objeto, veio ${describe(raw)}`)
    return null
  }
  const type = raw.type as BlockType
  if (!BLOCK_TYPES.includes(type)) {
    issues.error(`${path}.type`, `tipo ${JSON.stringify(raw.type)} não existe; use um de: ${BLOCK_TYPES.join(", ")}`)
    return null
  }
  const at = raw.id === undefined ? path : `${path} (${String(raw.id)})`
  for (const key of Object.keys(raw)) {
    if (!COMMON.includes(key) && !FIELDS[type].includes(key)) {
      issues.warn(`${at}.${key}`, `campo desconhecido em ${type}, ignorado (campos: ${FIELDS[type].join(", ")})`)
    }
  }
  const id = raw.id === undefined ? `${type}-${index + 1}` : requireText(raw.id, `${at}.id`, issues)
  const border = type === "heading" ? false : raw.border !== false
  if (raw.border !== undefined && typeof raw.border !== "boolean") issues.error(`${at}.border`, "use true ou false")
  const height = optionalNumber(raw.height, `${at}.height`, issues)
  if (height !== undefined && height < (border ? 3 : 1)) {
    issues.error(`${at}.height`, border ? "precisa de pelo menos 3 (a borda ocupa 2)" : "precisa de pelo menos 1")
  }
  const width = optionalNumber(raw.width, `${at}.width`, issues) ?? 1
  if (width <= 0) issues.error(`${at}.width`, "é um peso e precisa ser maior que zero")
  const common: Common = {
    id,
    title: optionalText(raw.title, `${at}.title`, issues),
    description: optionalText(raw.description, `${at}.description`, issues),
    height,
    width,
    tone: tone(raw.tone, `${at}.tone`, issues),
    border,
  }

  switch (type) {
    case "heading":
      if (common.title === undefined) issues.error(`${at}.title`, "um heading precisa de title")
      return { ...common, type, title: common.title ?? "", text: optionalText(raw.text, `${at}.text`, issues) }

    case "markdown":
      return { ...common, type, text: requireText(raw.text, `${at}.text`, issues) }

    case "stats":
      return {
        ...common,
        type,
        items: pairs(raw.items, `${at}.items`, issues).map((item, i) => {
          const p = `${at}.items[${i}]`
          return {
            label: requireText(item.label, `${p}.label`, issues),
            value: requireText(shown(item.value) ?? item.value, `${p}.value`, issues),
            delta: optionalText(item.delta, `${p}.delta`, issues),
            deltaTone: tone(item.deltaTone, `${p}.deltaTone`, issues),
            tone: tone(item.tone, `${p}.tone`, issues),
            spark: item.spark === undefined ? undefined : numbers(item.spark, `${p}.spark`, issues),
            hint: optionalText(item.hint, `${p}.hint`, issues),
          }
        }),
      }

    case "bar": {
      const items = pairs(raw.items, `${at}.items`, issues).map((item, i) => barItem(item, `${at}.items[${i}]`, issues))
      if (raw.sort === "desc") items.sort((a, b) => b.value - a.value)
      else if (raw.sort === "asc") items.sort((a, b) => a.value - b.value)
      else if (raw.sort !== undefined) issues.error(`${at}.sort`, 'use "desc" ou "asc"')
      return {
        ...common,
        type,
        items,
        unit: optionalText(raw.unit, `${at}.unit`, issues),
        max: optionalNumber(raw.max, `${at}.max`, issues),
      }
    }

    case "progress":
      return {
        ...common,
        type,
        items: pairs(raw.items, `${at}.items`, issues).map((item, i) => {
          const p = `${at}.items[${i}]`
          const base = barItem(item, p, issues)
          const max = optionalNumber(item.max, `${p}.max`, issues)
          // Sem `max`, um valor acima de 1 é lido como porcentagem.
          const ratio = max !== undefined ? base.value / (max || 1) : base.value > 1 ? base.value / 100 : base.value
          const display = base.display ?? (max !== undefined ? `${base.value}/${max}` : `${Math.round(ratio * 100)}%`)
          return { ...base, value: Math.max(0, Math.min(1, ratio)), display }
        }),
      }

    case "line": {
      if (raw.series === undefined && raw.values === undefined) {
        issues.error(at, "precisa de series: [{name, values}] ou de values: [números]")
      }
      const source = raw.series ?? [{ values: raw.values }]
      const series = list(source, `${at}.series`, issues).map((item, i) => {
        const p = `${at}.series[${i}]`
        const fields = Array.isArray(item) ? { values: item } : isObject(item) ? item : {}
        return {
          name: optionalText(fields.name, `${p}.name`, issues),
          values: list(fields.values, `${p}.values`, issues).map((value, j) =>
            value === null ? null : number(value, `${p}.values[${j}]`, issues),
          ),
          tone: tone(fields.tone, `${p}.tone`, issues),
        }
      })
      return {
        ...common,
        type,
        series,
        labels:
          raw.labels === undefined ? undefined : list(raw.labels, `${at}.labels`, issues).map((l) => text(l) ?? ""),
        min: optionalNumber(raw.min, `${at}.min`, issues),
        max: optionalNumber(raw.max, `${at}.max`, issues),
        unit: optionalText(raw.unit, `${at}.unit`, issues),
      }
    }

    case "sparkline":
      return {
        ...common,
        type,
        items: pairs(raw.items, `${at}.items`, issues, ["label", "values"]).map((item, i) => {
          const p = `${at}.items[${i}]`
          return {
            label: requireText(item.label, `${p}.label`, issues),
            values: numbers(item.values, `${p}.values`, issues),
            value: optionalText(item.value, `${p}.value`, issues),
            tone: tone(item.tone, `${p}.tone`, issues),
          }
        }),
      }

    case "table": {
      const rows = list(raw.rows, `${at}.rows`, issues).map((row, i) => {
        if (Array.isArray(row)) return row.map((cell) => shown(cell) ?? "")
        if (isObject(row)) return Object.values(row).map((cell) => shown(cell) ?? "")
        issues.error(`${at}.rows[${i}]`, `esperava lista de células, veio ${describe(row)}`)
        return []
      })
      // Sem colunas, usa as chaves da primeira linha em forma de objeto.
      const first = Array.isArray(raw.rows) ? raw.rows[0] : undefined
      const source = raw.columns ?? (isObject(first) ? Object.keys(first) : undefined)
      const columns: Column[] = list(source, `${at}.columns`, issues).map((column, i) => {
        const p = `${at}.columns[${i}]`
        const fields = isObject(column) ? column : { label: column }
        const align = fields.align === "right" || fields.align === "left" ? fields.align : undefined
        if (fields.align !== undefined && !align) issues.error(`${p}.align`, 'use "left" ou "right"')
        const numeric =
          rows.length > 0 && rows.every((row) => row[i] === undefined || /^[-+]?[\d.,]+\s?%?$/.test(row[i]))
        return {
          label: requireText(fields.label, `${p}.label`, issues),
          align: align ?? (numeric ? "right" : "left"),
          width: optionalNumber(fields.width, `${p}.width`, issues),
        }
      })
      rows.forEach((row, i) => {
        if (row.length > columns.length) {
          issues.warn(`${at}.rows[${i}]`, `${row.length} células para ${columns.length} colunas; as extras somem`)
        }
      })
      return { ...common, type, columns, rows }
    }

    case "kv":
      return {
        ...common,
        type,
        items: pairs(raw.items, `${at}.items`, issues, ["key", "value"]).map((item, i) => {
          const p = `${at}.items[${i}]`
          return {
            key: requireText(item.key ?? item.label, `${p}.key`, issues),
            value: requireText(shown(item.value) ?? item.value, `${p}.value`, issues),
            tone: tone(item.tone, `${p}.tone`, issues),
          }
        }),
      }

    case "tree":
      return { ...common, type, items: treeNodes(raw.items, `${at}.items`, issues) }

    case "timeline":
      return {
        ...common,
        type,
        items: list(raw.items, `${at}.items`, issues).map((item, i) => {
          const p = `${at}.items[${i}]`
          if (typeof item === "string") return { title: item }
          const fields = isObject(item) ? item : {}
          return {
            title: requireText(fields.title, `${p}.title`, issues),
            time: optionalText(fields.time, `${p}.time`, issues),
            detail: optionalText(fields.detail, `${p}.detail`, issues),
            tone: tone(fields.tone, `${p}.tone`, issues),
          }
        }),
      }

    case "heatmap": {
      const values = list(raw.values, `${at}.values`, issues).map((row, i) =>
        numbers(row, `${at}.values[${i}]`, issues),
      )
      const rows = list(raw.rows, `${at}.rows`, issues).map((label) => text(label) ?? "")
      const columns = list(raw.columns, `${at}.columns`, issues).map((label) => text(label) ?? "")
      if (values.length !== rows.length) {
        issues.error(`${at}.values`, `${values.length} linhas de valores para ${rows.length} rótulos em rows`)
      }
      values.forEach((row, i) => {
        if (row.length !== columns.length) {
          issues.error(`${at}.values[${i}]`, `${row.length} valores para ${columns.length} colunas`)
        }
      })
      return { ...common, type, rows, columns, values, max: optionalNumber(raw.max, `${at}.max`, issues) }
    }
  }
}

/** Lê uma spec já decodificada do JSON. */
export function parseSpec(raw: Json): ParseResult {
  const issues = new Issues()
  if (!isObject(raw)) {
    issues.error("spec", `esperava um objeto JSON, veio ${describe(raw)}`)
    return { spec: null, errors: issues.errors, warnings: issues.warnings }
  }
  for (const key of Object.keys(raw)) {
    if (!["title", "subtitle", "blocks", "layout", "$schema"].includes(key)) {
      issues.warn(key, "campo desconhecido na spec, ignorado (campos: title, subtitle, blocks, layout)")
    }
  }
  const blocks = list(raw.blocks, "blocks", issues)
    .map((item, index) => block(item, index, issues))
    .filter((item): item is Block => item !== null)
  if (Array.isArray(raw.blocks) && raw.blocks.length === 0)
    issues.error("blocks", "a spec precisa de pelo menos um bloco")

  const ids = new Map<string, number>()
  for (const item of blocks) ids.set(item.id, (ids.get(item.id) ?? 0) + 1)
  for (const [id, count] of ids) if (count > 1) issues.error("blocks", `o id "${id}" aparece ${count} vezes`)

  const layout: string[][] = []
  const placed = new Set<string>()
  if (raw.layout !== undefined) {
    list(raw.layout, "layout", issues).forEach((row, i) => {
      const cells = Array.isArray(row) ? row : [row]
      const line = cells.map((cell, j) => {
        const id = text(cell) ?? ""
        const path = Array.isArray(row) ? `layout[${i}][${j}]` : `layout[${i}]`
        if (!ids.has(id)) issues.error(path, `não há bloco com id "${id}" (ids: ${[...ids.keys()].join(", ")})`)
        else if (placed.has(id)) issues.error(path, `o bloco "${id}" já está em outra posição do layout`)
        placed.add(id)
        return id
      })
      if (line.length > 0) layout.push(line)
    })
  }
  // Os blocos fora do layout vão embaixo, um por linha, na ordem em que vieram.
  for (const item of blocks) if (!placed.has(item.id)) layout.push([item.id])

  const spec: Spec = {
    title: requireText(raw.title ?? "herdr-vis", "title", issues),
    subtitle: optionalText(raw.subtitle, "subtitle", issues),
    blocks,
    layout,
  }
  return { spec: issues.errors.length > 0 ? null : spec, errors: issues.errors, warnings: issues.warnings }
}

/** Lê uma spec a partir do texto do arquivo. */
export function parseSpecText(source: string): ParseResult {
  let raw: Json
  try {
    raw = JSON.parse(source)
  } catch (error) {
    return { spec: null, errors: [`JSON inválido: ${(error as Error).message}`], warnings: [] }
  }
  return parseSpec(raw)
}
