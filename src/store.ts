import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export type Kind = "tui" | "html"

/** Onde as specs ficam: uma por visualização, `<id>.json`. */
export function home(): string {
  const base =
    process.env.HERDR_VIS_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "herdr-vis")
  mkdirSync(base, { recursive: true })
  return base
}

const ID = /^[a-z0-9][a-z0-9_-]{0,27}$/

/** Um id vira o nome do terminal (`vis-<id>`), que o hc limita a 32 caracteres de a-z 0-9 - _. */
export function checkId(id: string): string | null {
  return ID.test(id)
    ? null
    : `id inválido "${id}": use 1 a 28 caracteres de a-z, 0-9, - e _, começando por letra ou dígito`
}

export function specPath(id: string): string {
  return join(home(), `${id}.json`)
}

export function htmlPath(id: string): string {
  return join(home(), `${id}.html`)
}

export function pathFor(id: string, kind: Kind): string {
  return kind === "html" ? htmlPath(id) : specPath(id)
}

function storedKind(id: string): Kind | null {
  const tuiPath = specPath(id)
  const htmlArtifactPath = htmlPath(id)
  const tuiExists = existsSync(tuiPath)
  const htmlExists = existsSync(htmlArtifactPath)
  if (tuiExists && htmlExists) {
    return statSync(htmlArtifactPath).mtimeMs > statSync(tuiPath).mtimeMs ? "html" : "tui"
  }
  if (htmlExists) return "html"
  if (tuiExists) return "tui"
  return null
}

export function detectKind(id: string): Kind | null {
  return storedKind(id)
}

export function exists(id: string, kind?: Kind): boolean {
  return kind === undefined ? detectKind(id) !== null : existsSync(pathFor(id, kind))
}

export function read(id: string, kind?: Kind): string {
  const selectedKind = kind ?? detectKind(id)
  if (!selectedKind) throw new Error(`não há visualização "${id}"`)
  return readFileSync(pathFor(id, selectedKind), "utf8")
}

/** Escreve de uma vez e mantém no máximo um formato por id. */
export function write(id: string, source: string, kind: Kind = "tui") {
  const path = pathFor(id, kind)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, source.endsWith("\n") ? source : `${source}\n`)
  renameSync(temp, path)
  rmSync(pathFor(id, kind === "html" ? "tui" : "html"), { force: true })
}

export function remove(id: string) {
  rmSync(specPath(id), { force: true })
  rmSync(htmlPath(id), { force: true })
}

/** Registro de um terminal TUI ou de um mod pane HTML aberto. */
export type RunEntry =
  | {
      kind?: "tui"
      terminal: string
      pid: number
      /** A versão do código com que o painel subiu: um painel antigo não conhece blocos novos. */
      code?: string
    }
  | {
      kind: "html"
      pane: string
      code?: string
      offline?: boolean
    }

function runPath(id: string): string {
  const dir = join(home(), ".run")
  mkdirSync(dir, { recursive: true })
  return join(dir, `${id}.json`)
}

export function writeRun(id: string, entry: RunEntry) {
  writeFileSync(runPath(id), JSON.stringify(entry))
}

export function readRun(id: string): RunEntry | null {
  try {
    const value: unknown = JSON.parse(readFileSync(runPath(id), "utf8"))
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null
    const entry = value as Record<string, unknown>
    if (entry.kind === "html") {
      if (typeof entry.pane !== "string") return null
      return {
        kind: "html",
        pane: entry.pane,
        ...(typeof entry.code === "string" ? { code: entry.code } : {}),
        ...(typeof entry.offline === "boolean" ? { offline: entry.offline } : {}),
      }
    }
    if (
      (entry.kind === undefined || entry.kind === "tui") &&
      typeof entry.terminal === "string" &&
      typeof entry.pid === "number"
    ) {
      return {
        ...(entry.kind === "tui" ? { kind: "tui" as const } : {}),
        terminal: entry.terminal,
        pid: entry.pid,
        ...(typeof entry.code === "string" ? { code: entry.code } : {}),
      }
    }
    return null
  } catch {
    return null
  }
}

/** Apaga o registro, mas só o do processo `pid`: um painel novo do mesmo id não perde o seu. */
export function removeRun(id: string, pid: number) {
  const entry = readRun(id)
  if (entry && entry.kind !== "html" && entry.pid === pid) rmSync(runPath(id), { force: true })
}

/** Apaga o registro HTML, opcionalmente apenas se ainda apontar para o mesmo pane. */
export function removeHtmlRun(id: string, pane?: string) {
  const entry = readRun(id)
  if (entry?.kind === "html" && (pane === undefined || entry.pane === pane)) rmSync(runPath(id), { force: true })
}

/** Apaga explicitamente qualquer registro, por exemplo ao remover uma visualização. */
export function clearRun(id: string) {
  rmSync(runPath(id), { force: true })
}

export interface Stored {
  id: string
  path: string
  kind: Kind
  modified: Date
}

export function list(): Stored[] {
  const latestById = new Map<string, Stored>()
  for (const name of readdirSync(home())) {
    if (name.startsWith(".")) continue
    const kind: Kind | null = name.endsWith(".json") ? "tui" : name.endsWith(".html") ? "html" : null
    if (!kind) continue
    const path = join(home(), name)
    const stats = statSync(path)
    if (!stats.isFile()) continue
    const id = name.slice(0, -5)
    const item: Stored = { id, path, kind, modified: stats.mtime }
    const previous = latestById.get(id)
    if (!previous || item.modified.getTime() > previous.modified.getTime()) latestById.set(id, item)
  }
  return [...latestById.values()].sort((a, b) => b.modified.getTime() - a.modified.getTime())
}
