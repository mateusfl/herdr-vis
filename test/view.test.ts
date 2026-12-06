import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createTestApp } from "tui"
import { snapshot } from "../src/snapshot.ts"
import { parseSpec, parseSpecText, type Spec } from "../src/spec.ts"
import { createView, type ViewState } from "../src/view.ts"

const catalog = parseSpecText(readFileSync(join(import.meta.dir, "../examples/catalogo.json"), "utf8")).spec as Spec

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

  test("linhas que não cabem ficam para j/k", () => {
    const state: ViewState = { id: "x", spec: catalog, errors: [], updatedAt: null }
    const { view, keys } = createView({ state: () => state })
    const app = createTestApp({ view, keys, columns: 100, rows: 20 })
    app.settle()
    const before = app.screen().join("\n")
    expect(before).toContain("j/k rola a tela (+")
    expect(before).not.toContain("Commits")
    app.press("j")
    app.press("j")
    app.press("j")
    app.press("j")
    app.settle()
    const after = app.screen().join("\n")
    expect(after).toContain("Commits")
    expect(after).toContain("acima")
  })

  test("um bloco longo rola sem esconder o resto", () => {
    const items = Array.from({ length: 40 }, (_, i) => [`chave ${i}`, `valor ${i}`])
    const spec = specOf({
      title: "t",
      blocks: [
        { type: "kv", title: "Muitos", items },
        { type: "markdown", text: "fim" },
      ],
    })
    const screen = snapshot("x", spec, 60, 16).join("\n")
    expect(screen).toContain("chave 0")
    expect(screen).not.toContain("chave 39")
    expect(screen).toContain("fim")
    expect(screen).toContain("┃")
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
