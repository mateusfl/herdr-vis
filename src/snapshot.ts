import { createTestApp } from "tui"
import type { Spec } from "./spec.ts"
import { createView } from "./view.ts"

/** Desenha a spec sem terminal e devolve a tela como texto: o que o agente confere antes de abrir. */
export function snapshot(id: string, spec: Spec, columns: number, rows: number): string[] {
  const { view, keys } = createView({ state: () => ({ id, spec, errors: [], updatedAt: null }) })
  const app = createTestApp({ view, keys, columns, rows })
  app.settle()
  return app.screen()
}
