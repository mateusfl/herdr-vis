/**
 * A ponte com o Herdr. Com o app aberto, ele mesmo cria o terminal do painel (`terminal.open`),
 * já no tamanho certo; sem ele, o herdr-core (`hc`) roda o terminal e `hc attach` o mostra.
 * O painel se registra ao subir (`store.writeRun`), e é por esse registro que um `show` seguinte
 * sabe que ele está aberto.
 */
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import * as store from "./store.ts"

export const terminalName = (id: string) => `vis-${id}`

interface Result {
  ok: boolean
  stdout: string
  stderr: string
}

function run(argv: string[]): Result {
  try {
    const result = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe", stdin: "ignore" })
    return {
      ok: result.exitCode === 0,
      stdout: result.stdout.toString().trim(),
      stderr: result.stderr.toString().trim(),
    }
  } catch (error) {
    return { ok: false, stdout: "", stderr: (error as Error).message }
  }
}

function json<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

const hasHc = () => Bun.which("hc") !== null
const hasApp = () => Bun.which("herdr-app") !== null && run(["herdr-app", "status"]).ok
const app = (command: string, args: Record<string, unknown>) => run(["herdr-app", "do", command, JSON.stringify(args)])

/** A versão do código que está no disco: a modificação mais recente dos arquivos de `src`. */
export function codeStamp(): string {
  const dir = import.meta.dir
  let latest = 0
  for (const name of readdirSync(dir)) {
    if (name.endsWith(".ts")) latest = Math.max(latest, statSync(join(dir, name)).mtimeMs)
  }
  const htmlDir = join(dir, "html")
  for (const name of readdirSync(htmlDir)) {
    if (name.endsWith(".ts")) latest = Math.max(latest, statSync(join(htmlDir, name)).mtimeMs)
  }
  return String(Math.round(latest))
}

/** Se o painel aberto roda um código mais velho que o do disco. */
export function stale(id: string): boolean {
  const entry = store.readRun(id)
  return entry !== null && entry.code !== codeStamp()
}

/** O terminal do painel, se ele está vivo: o registrado, conferido pelo pid no hc. */
export function live(id: string): string | null {
  const entry = store.readRun(id)
  if (!entry || entry.kind === "html" || !hasHc()) return null
  const result = run(["hc", "get", entry.terminal, "--json"])
  const info = result.ok ? json<{ state?: string; pid?: number }>(result.stdout) : null
  if (info?.state === "live" && info.pid === entry.pid) return entry.terminal
  store.removeRun(id, entry.pid)
  return null
}

/** Se o terminal tem um painel na janela do Herdr agora. */
function hasPane(terminal: string): boolean {
  const result = run(["herdr-app", "ls"])
  if (!result.ok) return false
  const found = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(found)
    if (typeof node !== "object" || node === null) return false
    const item = node as Record<string, unknown>
    if (item.terminal === terminal && typeof item.pane === "string") return true
    return Object.values(item).some(found)
  }
  return found(json(result.stdout))
}

export type Place = "right" | "down"

export interface Opened {
  /** O painel apareceu no Herdr. Sem o app, o terminal existe e espera um `hc attach`. */
  shown: boolean
  message: string
}

export type LiveInfo = { kind: "tui"; terminal: string } | { kind: "html"; pane: string }

/** Abre um painel novo rodando `argv`, ao lado do painel em foco. */
export function open(id: string, place: Place, argv: string[]): Opened {
  const name = terminalName(id)
  if (hasApp()) {
    const opened = app("terminal.open", { argv, place, folder: process.cwd() })
    const info = opened.ok ? json<{ pane?: string; terminal?: string }>(opened.stdout) : null
    if (!info?.pane)
      return { shown: false, message: `herdr-app terminal.open falhou: ${opened.stderr || opened.stdout}` }
    // O nome no cabeçalho do painel: é por ele que a pessoa sabe qual visualização é qual.
    app("pane.rename", { pane: info.pane, name })
    const where = place === "right" ? "à direita" : "abaixo"
    return { shown: true, message: `painel ${name} aberto ${where} (${info.terminal ?? "?"})` }
  }
  if (!hasHc()) return { shown: false, message: "sem Herdr e sem hc: rode `herdr-vis render <id>` num terminal" }
  const started = run([
    "hc",
    "run",
    "--bg",
    "--json",
    "--name",
    name,
    "--no-notify",
    "--outlive-parent",
    "--rm",
    "--",
    ...argv,
  ])
  if (!started.ok) return { shown: false, message: `hc run falhou: ${started.stderr || started.stdout}` }
  return { shown: false, message: `o Herdr não está aberto: o terminal ${name} roda, e \`hc attach ${name}\` o mostra` }
}

/** Abre o mod pane nativo para um artefato HTML salvo. */
export function openHtmlPane(
  id: string,
  place: Place,
  options: { offline?: boolean; paneTitle?: string } = {},
): Opened & { pane?: string } {
  if (!hasApp()) {
    return {
      shown: false,
      message: "o Herdr não está aberto: use `herdr-vis popout <id>` ou `herdr-vis snapshot <id> --out ...`",
    }
  }

  const props = { id, ...(options.paneTitle ? { paneTitle: options.paneTitle } : {}) }
  const opened = app("pane.split", { direction: place, mod: "vis-html", props })
  const info = opened.ok ? json<{ pane?: string }>(opened.stdout) : null
  if (!opened.ok || !info?.pane) {
    const details = opened.stderr || opened.stdout
    const missingMod = /vis-html|mod[^\n]*(não encontrado|não existe|missing|not found)|not found/i.test(details)
    const suggestion = missingMod ? "; rode `./install.sh` para instalar o mod vis-html" : ""
    return { shown: false, message: `herdr-app pane.split falhou: ${details || "resposta sem pane"}${suggestion}` }
  }

  const pane = info.pane
  const renamed = app("pane.rename", { pane, name: terminalName(id) })
  store.writeRun(id, {
    kind: "html",
    pane,
    code: codeStamp(),
    ...(options.offline ? { offline: true } : {}),
  })
  const where = place === "right" ? "à direita" : "abaixo"
  const renameNote = renamed.ok ? "" : ` (não foi possível renomear: ${renamed.stderr || renamed.stdout})`
  return { shown: true, pane, message: `painel vis-${id} aberto ${where} (${pane})${renameNote}` }
}

function hasPaneId(value: unknown, pane: string): boolean {
  if (Array.isArray(value)) return value.some((item) => hasPaneId(item, pane))
  if (typeof value !== "object" || value === null) return false
  const item = value as Record<string, unknown>
  if (item.pane === pane) return true
  return Object.values(item).some((child) => hasPaneId(child, pane))
}

/** Localiza o mod pane no ls e usa rename sem mudar foco quando o ls lista só terminais. */
export function liveHtmlPane(id: string): string | null {
  const entry = store.readRun(id)
  if (entry?.kind !== "html" || !hasApp()) return null

  const listed = run(["herdr-app", "ls"])
  const tree = listed.ok ? json<unknown>(listed.stdout) : null
  if (hasPaneId(tree, entry.pane)) return entry.pane

  const checked = app("pane.rename", { pane: entry.pane, name: terminalName(id) })
  if (checked.ok) return entry.pane

  store.removeHtmlRun(id, entry.pane)
  return null
}

export function focusHtmlPane(pane: string): boolean {
  return app("pane.focus", { pane }).ok
}

export function liveInfo(id: string): LiveInfo | null {
  const entry = store.readRun(id)
  if (entry?.kind === "html") {
    const pane = liveHtmlPane(id)
    return pane ? { kind: "html", pane } : null
  }
  const terminal = live(id)
  return terminal ? { kind: "tui", terminal } : null
}

/** Mostra de novo o painel de um terminal vivo que ficou sem painel. */
export function reveal(id: string, terminal: string, place: Place): Opened {
  const name = terminalName(id)
  if (!hasApp()) return { shown: false, message: `o Herdr não está aberto: \`hc attach ${terminal}\` mostra o painel` }
  if (hasPane(terminal)) return { shown: true, message: `painel ${name} já está aberto (${terminal})` }
  const kept = app("terminal.keep", { terminal, place })
  if (!kept.ok) return { shown: false, message: `herdr-app terminal.keep falhou: ${kept.stderr || kept.stdout}` }
  return { shown: true, message: `painel ${name} mostrado de novo (${terminal})` }
}

export function close(id: string): boolean {
  const entry = store.readRun(id)
  if (entry?.kind === "html") {
    const pane = liveHtmlPane(id)
    if (!pane) return false
    const closed = app("pane.close", { pane })
    if (closed.ok) store.removeHtmlRun(id, pane)
    return closed.ok
  }
  const terminal = live(id)
  if (!terminal) return false
  return run(["hc", "kill", terminal]).ok
}

/** Chamado pelo painel ao subir: registra o terminal em que ele roda e o marca no hc. */
export function register(id: string) {
  const terminal = process.env.HC_TERMINAL_ID
  if (!terminal) return
  store.writeRun(id, { terminal, pid: process.pid, code: codeStamp() })
  if (hasHc()) Bun.spawn(["hc", "label", terminal, `herdr-vis=${id}`], { stdout: "ignore", stderr: "ignore" })
}

export function unregister(id: string) {
  store.removeRun(id, process.pid)
}
