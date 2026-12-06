import { describe, expect, test } from "bun:test"
import { parseSpec, parseSpecText } from "../src/spec.ts"

const blocks = (...items: unknown[]) => ({ title: "t", blocks: items })

describe("parseSpec", () => {
  test("aceita as três formas de pares rótulo/valor", () => {
    const forms = [
      { a: 1, b: 2 },
      [
        ["a", 1],
        ["b", 2],
      ],
      [
        { label: "a", value: 1 },
        { label: "b", value: 2 },
      ],
    ]
    for (const items of forms) {
      const { spec, errors } = parseSpec(blocks({ type: "bar", items }))
      expect(errors).toEqual([])
      const bar = spec?.blocks[0]
      expect(bar?.type === "bar" && bar.items.map((i) => [i.label, i.value])).toEqual([
        ["a", 1],
        ["b", 2],
      ])
    }
  })

  test("ordena barras e converte números em texto", () => {
    const { spec } = parseSpec(blocks({ type: "bar", sort: "desc", items: { a: "3", b: 10 } }))
    const bar = spec?.blocks[0]
    expect(bar?.type === "bar" && bar.items.map((i) => i.value)).toEqual([10, 3])
  })

  test("progress lê max, porcentagem e fração", () => {
    const { spec } = parseSpec(
      blocks({
        type: "progress",
        items: [
          { label: "a", value: 5, max: 10 },
          { label: "b", value: 80 },
          { label: "c", value: 0.25 },
        ],
      }),
    )
    const progress = spec?.blocks[0]
    expect(progress?.type === "progress" && progress.items.map((i) => [i.value, i.display])).toEqual([
      [0.5, "5/10"],
      [0.8, "80%"],
      [0.25, "25%"],
    ])
  })

  test("line aceita values sem series", () => {
    const { spec, errors } = parseSpec(blocks({ type: "line", values: [1, null, 3] }))
    expect(errors).toEqual([])
    const line = spec?.blocks[0]
    expect(line?.type === "line" && line.series[0].values).toEqual([1, null, 3])
  })

  test("tree aceita um mapa de pastas", () => {
    const { spec } = parseSpec(
      blocks({ type: "tree", items: { "src/": { "a.ts": "10 linhas", "b/": { "c.ts": null } } } }),
    )
    const tree = spec?.blocks[0]
    expect(tree?.type === "tree" && tree.items[0].children.map((c) => [c.label, c.detail, c.children.length])).toEqual([
      ["a.ts", "10 linhas", 0],
      ["b/", undefined, 1],
    ])
  })

  test("table tira as colunas das chaves e alinha números à direita", () => {
    const { spec } = parseSpec(
      blocks({
        type: "table",
        rows: [
          { nome: "a", total: 3 },
          { nome: "b", total: 12 },
        ],
      }),
    )
    const table = spec?.blocks[0]
    expect(table?.type === "table" && table.columns.map((c) => [c.label, c.align])).toEqual([
      ["nome", "left"],
      ["total", "right"],
    ])
    expect(table?.type === "table" && table.rows).toEqual([
      ["a", "3"],
      ["b", "12"],
    ])
  })

  test("blocos fora do layout vão para o fim", () => {
    const { spec } = parseSpec({
      title: "t",
      layout: [["b", "a"]],
      blocks: [
        { id: "a", type: "kv", items: {} },
        { id: "b", type: "kv", items: {} },
        { id: "c", type: "kv", items: {} },
      ],
    })
    expect(spec?.layout).toEqual([["b", "a"], ["c"]])
  })

  test("erros dizem onde e o que fazer", () => {
    const { spec, errors } = parseSpec({
      title: "t",
      layout: [["x"]],
      blocks: [
        { type: "barra" },
        { id: "k", type: "kv", items: [["a", 1]], tone: "red" },
        { type: "line", series: [{ values: [1, "dois"] }] },
        { type: "heatmap", rows: ["a"], columns: ["1", "2"], values: [[1]] },
      ],
    })
    expect(spec).toBeNull()
    expect(errors).toContain(
      'blocks[0].type: tipo "barra" não existe; use um de: heading, markdown, stats, bar, progress, line, sparkline, table, kv, tree, timeline, heatmap',
    )
    expect(errors.some((e) => e.startsWith('blocks[1] (k).tone: tom inválido "red"'))).toBe(true)
    expect(errors).toContain('blocks[2].series[0].values[1]: esperava número, veio "dois"')
    expect(errors).toContain("blocks[3].values[0]: 1 valores para 2 colunas")
    expect(errors.some((e) => e.startsWith('layout[0][0]: não há bloco com id "x"'))).toBe(true)
  })

  test("ids repetidos e spec vazia são erros", () => {
    expect(parseSpec(blocks({ id: "a", type: "kv", items: {} }, { id: "a", type: "kv", items: {} })).errors).toContain(
      'blocks: o id "a" aparece 2 vezes',
    )
    expect(parseSpec({ title: "t", blocks: [] }).errors).toContain("blocks: a spec precisa de pelo menos um bloco")
  })

  test("campos desconhecidos viram aviso, não erro", () => {
    const { spec, warnings } = parseSpec(blocks({ type: "bar", items: { a: 1 }, valeus: [1] }))
    expect(spec).not.toBeNull()
    expect(warnings[0]).toStartWith("blocks[0].valeus: campo desconhecido em bar")
  })

  test("heading precisa de title, não tem borda e aceita descrição", () => {
    const { spec } = parseSpec(
      blocks(
        { type: "heading", title: "Seção", text: "contexto" },
        { type: "kv", items: {}, border: false, description: "d" },
      ),
    )
    const [heading, kv] = spec?.blocks ?? []
    expect(heading?.type === "heading" && [heading.title, heading.text, heading.border]).toEqual([
      "Seção",
      "contexto",
      false,
    ])
    expect([kv?.border, kv?.description]).toEqual([false, "d"])
    expect(parseSpec(blocks({ type: "heading", text: "sem título" })).errors).toContain(
      "blocks[0].title: um heading precisa de title",
    )
  })

  test("JSON quebrado vira um erro legível", () => {
    const { spec, errors } = parseSpecText("{ title: ")
    expect(spec).toBeNull()
    expect(errors[0]).toStartWith("JSON inválido")
  })
})
