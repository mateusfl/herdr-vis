#!/usr/bin/env bun
import { existsSync, readFileSync, watch } from "node:fs"
import { basename, dirname, resolve } from "node:path"
import { runApp } from "tui"
import { close, live, open, type Place, register, reveal, stale, terminalName, unregister } from "./herdr.ts"
import { REFERENCE } from "./reference.ts"
import { snapshot } from "./snapshot.ts"
import { type ParseResult, parseSpecText } from "./spec.ts"
import * as store from "./store.ts"
import { createView, type ViewState } from "./view.ts"

const USAGE = `herdr-vis: visualizações no terminal, num painel do Herdr

  herdr-vis show <id> [arquivo|-]   valida, salva e abre o painel vis-<id> à direita
                                    (sem arquivo nem -: reabre a que já existe)
      --place right|down            onde o painel abre (padrão: right)
      --no-open                     só salva; um painel aberto recarrega mesmo assim
  herdr-vis snapshot <id|arquivo|-> desenha sem terminal e imprime a tela em texto
      --size 100x30                 o tamanho da tela (padrão: 100x30)
      --full                        a página inteira, mesmo a parte que precisa rolar
  herdr-vis check <id|arquivo|->    só valida
  herdr-vis ls                      as visualizações salvas e quais estão abertas
  herdr-vis path <id>               o arquivo da spec: edite e salve, o painel recarrega
  herdr-vis close <id> [--rm]       fecha o painel (--rm apaga também a spec)
  herdr-vis render <id|arquivo>     o painel em si, no terminal atual
  herdr-vis schema                  a referência da spec e de todos os blocos

O id tem 1 a 28 caracteres de a-z, 0-9, - e _. Um painel por visualização: mostrar
de novo o mesmo id atualiza o painel que já está aberto, sem abrir outro.
Specs em: ${"$HERDR_VIS_HOME"} ou ~/.local/share/herdr-vis/<id>.json`

class Exit extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}

const fail = (message: string, code = 2): never => {
  throw new Exit(code, message)
}

function flag(args: string[], name: string): boolean {
  const at = args.indexOf(name)
  if (at < 0) return false
  args.splice(at, 1)
  return true
}

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name)
  if (at < 0) return undefined
  const value = args[at + 1]
  if (value === undefined || value.startsWith("--")) fail(`${name} precisa de um valor`)
  args.splice(at, 2)
  return value
}

interface Source {
  /** O id, quando a spec vem da pasta das visualizações. */
  id: string | null
  /** O arquivo, quando há um para observar. */
  path: string | null
  text: string
}

const looksLikeFile = (arg: string) => arg.includes("/") || arg.endsWith(".json")

/** Lê `<id|arquivo|->`: stdin, um arquivo ou uma visualização salva. */
async function source(arg: string | undefined): Promise<Source> {
  if (arg === undefined) return fail("falta o id, o arquivo ou - (stdin)")
  if (arg === "-") return { id: null, path: null, text: await Bun.stdin.text() }
  if (looksLikeFile(arg)) {
    if (!existsSync(arg)) fail(`arquivo não encontrado: ${arg}`)
    return { id: null, path: resolve(arg), text: readFileSync(arg, "utf8") }
  }
  const error = store.checkId(arg)
  if (error) fail(error)
  if (!store.exists(arg)) fail(`não há visualização "${arg}" (veja herdr-vis ls)`)
  return { id: arg, path: store.specPath(arg), text: store.read(arg) }
}

function report(result: ParseResult) {
  for (const warning of result.warnings) console.error(`! ${warning}`)
  if (result.errors.length > 0) {
    fail(
      [
        `✗ spec inválida (${result.errors.length} erro${result.errors.length > 1 ? "s" : ""}):`,
        ...result.errors.map((e) => `  ${e}`),
        "",
        "herdr-vis schema mostra todos os blocos e campos.",
      ].join("\n"),
      1,
    )
  }
}

function renderCommand(): string[] {
  // O mesmo runtime e o mesmo arquivo deste processo: não depende do PATH do terminal novo.
  return [process.execPath, import.meta.path, "render"]
}

/** Espera o painel recém-aberto se registrar, por até 2 s: é quando o endereço dele existe. */
async function registered(id: string): Promise<string | null> {
  for (let i = 0; i < 20; i++) {
    await Bun.sleep(100)
    const terminal = live(id)
    if (terminal) return terminal
  }
  return null
}

/** Espera o painel fechado sair do registro, por até 2 s. */
async function gone(id: string) {
  for (let i = 0; i < 20 && live(id); i++) await Bun.sleep(100)
}

async function cmdShow(args: string[]) {
  const place = (option(args, "--place") ?? "right") as Place
  if (place !== "right" && place !== "down") fail("--place aceita right ou down")
  const noOpen = flag(args, "--no-open")
  const [id, file] = args
  if (!id) fail("uso: herdr-vis show <id> [arquivo|-]")
  const idError = store.checkId(id)
  if (idError) fail(idError)

  let text: string | null = null
  // O stdin só com "-": o de um agente pode ser um socket que nunca fecha, e ler esperaria para sempre.
  if (file === "-") text = await Bun.stdin.text()
  else if (file !== undefined) {
    if (!existsSync(file)) fail(`arquivo não encontrado: ${file}`)
    text = readFileSync(file, "utf8")
  }
  if (text !== null && text.trim() === "") text = null

  if (text !== null) {
    report(parseSpecText(text))
    store.write(id, text)
    console.log(`✓ spec salva: ${store.specPath(id)}`)
  } else if (!store.exists(id)) {
    fail(`não há visualização "${id}": passe a spec num arquivo ou em - (stdin)`)
  } else {
    report(parseSpecText(store.read(id)))
  }

  let terminal = live(id)
  if (terminal && stale(id)) {
    // O herdr-vis mudou desde que o painel abriu: um painel novo, no lugar dele, entende a spec.
    close(id)
    await gone(id)
    terminal = null
    console.log(`  o herdr-vis foi atualizado: reabrindo o painel ${terminalName(id)} com o código novo`)
  }
  if (terminal && text !== null) {
    console.log(`✓ painel ${terminalName(id)} já aberto (${terminal}): recarregou com a spec nova`)
  } else if (terminal) {
    const shown = reveal(id, terminal, place)
    console.log(`${shown.shown ? "✓" : "!"} ${shown.message}`)
  } else if (noOpen) {
    console.log("  painel não aberto (--no-open)")
  } else {
    const opened = open(id, place, [...renderCommand(), id])
    console.log(`${opened.shown ? "✓" : "!"} ${opened.message}`)
    terminal = await registered(id)
  }
  console.log(`  para mudar: edite ${store.specPath(id)} ou rode show de novo`)
  if (terminal) console.log(`  para conferir a tela: hc read ${terminal}`)
}

async function cmdSnapshot(args: string[]) {
  const full = flag(args, "--full")
  const size = option(args, "--size") ?? "100x30"
  const match = /^(\d+)x(\d+)$/.exec(size)
  if (!match) fail("--size é COLUNASxLINHAS, ex.: 100x30")
  const [columns, rows] = [Number(match?.[1]), Number(match?.[2])]
  const src = await source(args[0])
  const result = parseSpecText(src.text)
  report(result)
  if (!result.spec) return
  const lines = snapshot(src.id ?? "snapshot", result.spec, columns, full ? "full" : rows)
  if (!full) while (lines.length < rows) lines.push("")
  console.log(lines.join("\n"))
}

async function cmdCheck(args: string[]) {
  const result = parseSpecText((await source(args[0])).text)
  report(result)
  const spec = result.spec
  if (spec) {
    console.log(
      `✓ spec válida: ${spec.blocks.length} bloco${spec.blocks.length > 1 ? "s" : ""} em ${spec.layout.length} linha${spec.layout.length > 1 ? "s" : ""}`,
    )
  }
}

function cmdLs() {
  const items = store.list()
  if (items.length === 0) {
    console.log("nenhuma visualização salva")
    return
  }
  for (const item of items) {
    const running = live(item.id)
    let title = ""
    try {
      title = String(JSON.parse(readFileSync(item.path, "utf8")).title ?? "")
    } catch {
      title = "(JSON inválido)"
    }
    const state = running ? `aberta (${running})` : "fechada"
    console.log(`${item.id.padEnd(28)} ${state.padEnd(16)} ${title}`)
  }
}

function cmdPath(args: string[]) {
  const id = args[0] ?? fail("uso: herdr-vis path <id>")
  const error = store.checkId(id)
  if (error) fail(error)
  console.log(store.specPath(id))
}

function cmdClose(args: string[]) {
  const rm = flag(args, "--rm")
  const id = args[0] ?? fail("uso: herdr-vis close <id> [--rm]")
  const closed = close(id)
  if (rm) store.remove(id)
  console.log(
    `${closed ? `✓ painel ${terminalName(id)} fechado` : `painel ${terminalName(id)} não estava aberto`}${rm ? " · spec apagada" : ""}`,
  )
}

async function cmdRender(args: string[]) {
  const src = await source(args[0])
  if (!src.path) fail("render precisa de um id ou de um arquivo, não de stdin")
  const path = src.path as string
  const state: ViewState = { id: src.id ?? basename(path, ".json"), spec: null, errors: [], updatedAt: null }

  const load = () => {
    let text: string
    try {
      text = readFileSync(path, "utf8")
    } catch (error) {
      state.errors = [`não consegui ler ${path}: ${(error as Error).message}`]
      return
    }
    const result = parseSpecText(text)
    state.errors = result.errors
    if (result.spec) {
      state.spec = result.spec
      state.updatedAt = new Date()
    }
  }
  load()

  let quit = () => {}
  let redraw = () => {}
  const reload = () => {
    load()
    redraw()
  }
  const { view, keys } = createView({ state: () => state, onQuit: () => quit(), onReload: reload })

  // Observa a pasta: editores e o próprio show trocam o arquivo inteiro (rename), e um
  // watch no arquivo perderia o rastro dele.
  let timer: ReturnType<typeof setTimeout> | undefined
  const watcher = watch(dirname(path), (_event, name) => {
    if (name !== basename(path)) return
    clearTimeout(timer)
    timer = setTimeout(reload, 40)
  })

  const app = runApp({ view, keys, mouse: true })
  redraw = app.redraw
  if (src.id) {
    const id = src.id
    register(id)
    process.on("exit", () => unregister(id))
    for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => app.exit(0))
  }
  quit = () => {
    watcher.close()
    app.exit(0)
  }
}

async function main(argv: string[]) {
  const [command, ...args] = argv
  switch (command) {
    case "show":
      return cmdShow(args)
    case "snapshot":
      return cmdSnapshot(args)
    case "check":
      return cmdCheck(args)
    case "ls":
      return cmdLs()
    case "path":
      return cmdPath(args)
    case "close":
      return cmdClose(args)
    case "render":
      return cmdRender(args)
    case "schema":
      console.log(REFERENCE)
      return
    case undefined:
    case "-h":
    case "--help":
    case "help":
      console.log(USAGE)
      return
    default:
      fail(`comando desconhecido: ${command}\n\n${USAGE}`)
  }
}

main(process.argv.slice(2)).catch((error) => {
  if (error instanceof Exit) {
    console.error(error.message)
    process.exit(error.code)
  }
  throw error
})
