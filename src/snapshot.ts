import { createTestApp } from "tui"
import type { Spec } from "./spec.ts"
import { createView } from "./view.ts"

/** A altura de tela com que `full` desenha: o bastante para qualquer página caber. */
const FULL = 2000

/**
 * Desenha a spec sem terminal e devolve a tela como texto: o que o agente confere antes de
 * abrir. Com `rows: "full"`, devolve a página inteira, sem o rodapé, como se a tela fosse alta.
 */
export function snapshot(id: string, spec: Spec, columns: number, rows: number | "full"): string[] {
  const { view, keys } = createView({ state: () => ({ id, spec, errors: [], updatedAt: null }) })
  const app = createTestApp({ view, keys, columns, rows: rows === "full" ? FULL : rows })
  app.settle()
  const screen = app.screen()
  if (rows !== "full") return screen
  const lines = screen.slice(0, -1)
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop()
  return lines
}
