import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createTestApp } from "tui"
import { snapshot } from "../src/snapshot.ts"
import { parseSpec, parseSpecText, type Spec } from "../src/spec.ts"
import { createView, type ViewState } from "../src/view.ts"

const catalog = parseSpecText(readFileSync(join(import.meta.dir, "../examples/catalogo.json"), "utf8")).spec as Spec

/** Deixa a mola da rolagem chegar, um quadro de 16 ms por vez, como o app faz a 60 fps. */
function glide(app: { advance: (ms: number) => void }, ms = 1500) {
  for (let t = 0; t < ms; t += 16) app.advance(16)
}

function specOf(raw: unknown): Spec {
  const { spec, errors } = parseSpec(raw)
  if (!spec) throw new Error(errors.join("\n"))
  return spec
}

describe("view", () => {
  test("o catálogo desenha todos os blocos numa tela grande", () => {
    const screen = snapshot("catalogo", catalog, 120, 50).join("\n")
    for (const title of [
      "Latência (ms)",
      "Maiores rotas",
      "Metas",
      "Recursos",
      "Repo",
      "src",
      "Hoje",
      "Notas",
      "Commits",
      "Arquivos",
    ]) {
      expect(screen).toContain(title)
    }
    expect(screen).toContain("412 KB")
    expect(screen).toContain("120 KB")
    expect(screen).toContain("└─ layout.ts")
    expect(screen).toContain("menos · ░ ▒ ▓ █ mais")
    expect(screen).not.toContain("j/k")
  })

  test("quando nem tudo cabe, a página rola por linha, com mola", () => {
    const state: ViewState = { id: "x", spec: catalog, errors: [], updatedAt: null }
    const { view, keys } = createView({ state: () => state })
    const app = createTestApp({ view, keys, columns: 100, rows: 20 })
    app.settle()
    const before = app.screen()
    expect(before.at(-1)).toContain("↑↓ PgUp PgDn rolam · 0%")
    expect(before.join("\n")).not.toContain("Commits")
    expect(before[1].at(-1)).toBe("┃")
    app.press("end")
    glide(app)
    const after = app.screen()
    expect(after.join("\n")).toContain("Commits")
    expect(after.at(-1)).toContain("100%")
    app.press("home")
    glide(app)
    expect(app.screen()[2]).toContain("Bundle")
  })

  test("um bloco longo cresce na página que rola, e a seta desce linha a linha", () => {
    const items = Array.from({ length: 40 }, (_, i) => [`chave ${i}`, `valor ${i}`])
    const spec = specOf({
      title: "t",
      blocks: [
        { type: "kv", title: "Muitos", items },
        { type: "markdown", text: "fim" },
      ],
    })
    const state: ViewState = { id: "x", spec, errors: [], updatedAt: null }
    const { view, keys } = createView({ state: () => state })
    const app = createTestApp({ view, keys, columns: 60, rows: 16 })
    app.settle()
    expect(app.screen()[2]).toContain("chave 0")
    app.press("down")
    glide(app, 1000)
    expect(app.screen()[2]).toContain("chave 1")
    app.press("G")
    glide(app)
    const screen = app.screen().join("\n")
    expect(screen).toContain("chave 39")
    expect(screen).toContain("fim")
  })

  test("com altura fixa num painel que cabe, o bloco rola sozinho", () => {
    const items = Array.from({ length: 40 }, (_, i) => [`chave ${i}`, `valor ${i}`])
    const spec = specOf({ title: "t", blocks: [{ type: "kv", items, height: 8 }] })
    const screen = snapshot("x", spec, 60, 30).join("\n")
    expect(screen).toContain("chave 0")
    expect(screen).not.toContain("chave 39")
    expect(screen).toContain("┃")
  })

  test("heading, descrição e bloco sem borda", () => {
    const spec = specOf({
      title: "t",
      blocks: [
        { type: "heading", title: "Ritmo", text: "Quantos **commits** por dia." },
        { type: "bar", title: "Por projeto", description: "Só commits sem merge.", items: { a: 2, b: 1 } },
        { type: "markdown", title: "Leitura", border: false, text: "Texto solto." },
      ],
    })
    const screen = snapshot("x", spec, 60, 30)
    const at = (needle: string) => screen.findIndex((line) => line.includes(needle))
    expect(screen[at("Ritmo")]).toMatch(/^ Ritmo ─+$/)
    expect(screen[at("Quantos commits")]).toBe(" Quantos commits por dia.")
    expect(screen[at("Só commits")]).toContain("│ Só commits sem merge.")
    expect(at("a ")).toBe(at("Só commits") + 2)
    expect(screen[at("Leitura")]).toBe(" Leitura")
    expect(screen[at("Texto solto")]).toBe(" Texto solto.")
  })

  test("snapshot full devolve a página inteira", () => {
    const lines = snapshot("x", catalog, 100, "full")
    const text = lines.join("\n")
    expect(text).toContain("Bundle")
    expect(text).toContain("Arquivos")
    expect(lines.at(-1)).toStartWith("╰")
  })

  test("o gráfico de linha cresce com a sobra, até um limite", () => {
    const spec = specOf({ title: "t", blocks: [{ type: "line", title: "L", values: [1, 5, 2, 8] }] })
    const bottomOf = (rows: number) => snapshot("x", spec, 60, rows).findIndex((line) => line.startsWith("╰"))
    // Natural: 10 linhas de gráfico + 2 de borda; cresce até 6 a mais.
    expect(bottomOf(16)).toBe(14)
    expect(bottomOf(60)).toBe(18)
  })

  test("uma spec que quebrou mantém a última válida na tela, com o erro no rodapé", () => {
    const state: ViewState = { id: "x", spec: catalog, errors: ["blocks[0].type: tipo errado"], updatedAt: null }
    const { view } = createView({ state: () => state })
    const app = createTestApp({ view, columns: 100, rows: 40 })
    app.settle()
    const screen = app.screen()
    expect(screen.join("\n")).toContain("Maiores rotas")
    expect(screen.at(-1)).toContain("✗ spec inválida, mostrando a última válida: blocks[0].type: tipo errado")
  })

  test("sem nenhuma spec válida, mostra os erros", () => {
    const state: ViewState = { id: "x", spec: null, errors: ["blocks: esperava lista"], updatedAt: null }
    const { view } = createView({ state: () => state })
    const app = createTestApp({ view, columns: 80, rows: 20 })
    app.settle()
    expect(app.screen().join("\n")).toContain("• blocks: esperava lista")
  })

  test("q e esc fecham; r recarrega", () => {
    let quit = 0
    let reload = 0
    const state: ViewState = { id: "x", spec: catalog, errors: [], updatedAt: null }
    const { view, keys } = createView({ state: () => state, onQuit: () => quit++, onReload: () => reload++ })
    const app = createTestApp({ view, keys, columns: 100, rows: 40 })
    app.settle()
    app.press("q")
    app.press("escape")
    app.press("r")
    expect([quit, reload]).toEqual([2, 1])
  })
})
