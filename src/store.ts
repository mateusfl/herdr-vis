import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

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

export function exists(id: string): boolean {
  return existsSync(specPath(id))
}

export function read(id: string): string {
  return readFileSync(specPath(id), "utf8")
}

/** Escreve de uma vez (arquivo temporário e rename), para quem observa nunca ler metade. */
export function write(id: string, source: string) {
  const path = specPath(id)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, source.endsWith("\n") ? source : `${source}\n`)
  renameSync(temp, path)
}

export function remove(id: string) {
  rmSync(specPath(id), { force: true })
}

/** O registro de um painel aberto: o terminal do hc em que ele roda e o pid do processo. */
export interface RunEntry {
  terminal: string
  pid: number
  /** A versão do código com que o painel subiu: um painel antigo não conhece blocos novos. */
  code?: string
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
    const entry = JSON.parse(readFileSync(runPath(id), "utf8")) as RunEntry
    return typeof entry.terminal === "string" && typeof entry.pid === "number" ? entry : null
  } catch {
    return null
  }
}

/** Apaga o registro, mas só o do processo `pid`: um painel novo do mesmo id não perde o seu. */
export function removeRun(id: string, pid: number) {
  if (readRun(id)?.pid === pid) rmSync(runPath(id), { force: true })
}

export interface Stored {
  id: string
  path: string
  modified: Date
}

export function list(): Stored[] {
  return readdirSync(home())
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const path = join(home(), name)
      return { id: name.slice(0, -5), path, modified: statSync(path).mtime }
    })
    .sort((a, b) => b.modified.getTime() - a.modified.getTime())
}
