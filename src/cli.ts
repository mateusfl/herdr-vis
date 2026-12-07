#!/usr/bin/env bun
import { existsSync, readFileSync, statSync, watch } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, extname, join, resolve } from "node:path"
import { runApp } from "tui"
import {
  close,
  focusHtmlPane,
  live,
  liveHtmlPane,
  liveInfo,
  open,
  openHtmlPane,
  type Place,
  register,
  reveal,
  stale,
  terminalName,
  unregister,
} from "./herdr.ts"
import { launchPopoutDetached, runPopoutSession } from "./html/popout.ts"
import { checkHtml, cleanupHtmlArtifacts, renderHtmlArtifact, snapshotHtml } from "./html/renderer.ts"
import { extractHtmlTitle, prepareHtmlDocument, readHerdrTheme } from "./html/theme.ts"
import type { HtmlDiagnostics } from "./html/types.ts"
import { REFERENCE } from "./reference.ts"
import { snapshot } from "./snapshot.ts"
import { type ParseResult, parseSpecText } from "./spec.ts"
import type { Kind } from "./store.ts"
import * as store from "./store.ts"
import { createView, type ViewState } from "./view.ts"

const USAGE = `herdr-vis: visualizações TUI e artefatos HTML em painéis do Herdr

  herdr-vis show <id> [arquivo|-]   valida, salva e abre ou recarrega uma visualização
      --place right|down            posição do painel (padrão: right)
      --html | --tui                força o formato; por padrão usa extensão ou conteúdo
      --no-open                     só salva e renderiza; painel aberto continua atualizando
      --interactive                 abre também o Popout interativo (HTML)
      --offline                     bloqueia rede no render e no Popout (HTML)
      --width <px>                  largura do artefato HTML (padrão: 860)
  herdr-vis check <id|arquivo|->    valida uma spec ou executa um artefato HTML
      --html --offline --width <px> opções do HTML
  herdr-vis snapshot <id|arquivo|-> cria PNG do HTML ou imprime snapshot TUI
      --out <arquivo.png>           destino do PNG (HTML; padrão: /tmp/herdr-vis-snapshot.png)
      --width <px> --scale <n>      tamanho do PNG HTML
      --size 100x30 --full          tamanho do snapshot TUI e página inteira
  herdr-vis popout <id|arquivo>     abre HTML em WebKitGTK ou Chromium --app
      --offline --width <px> --height <px> --devtools --foreground
  herdr-vis _render-html <id>       render interno para os tiles do mod vis-html
  herdr-vis ls                      visualizações salvas, tipo, estado e título
  herdr-vis path <id> [--html]      caminho do arquivo salvo para edição incremental
  herdr-vis close <id> [--rm]       fecha o painel; --rm apaga arquivo e tiles HTML
  herdr-vis render <id|arquivo>     painel TUI no terminal atual
  herdr-vis schema                  referência da spec TUI e de todos os blocos

O id tem 1 a 28 caracteres de a-z, 0-9, - e _, começando por letra ou dígito. Um painel por visualização.
HTML usa Chromium headless para tiles PNG no Mod Pane e WebKitGTK 4.1 no Popout interativo.
Arquivos: ${"$HERDR_VIS_HOME"} ou ~/.local/share/herdr-vis`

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

function numericOption(args: string[], name: string): number | undefined {
  const raw = option(args, name)
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) fail(`${name} precisa ser um número positivo`)
  return value
}

function forcedKind(args: string[]): Kind | undefined {
  const html = flag(args, "--html")
  const tui = flag(args, "--tui")
  if (html && tui) fail("use --html ou --tui, não os dois")
  if (html) return "html"
  if (tui) return "tui"
  return undefined
}

interface Source {
  /** O id, quando a spec vem da pasta das visualizações. */
  id: string | null
  /** O arquivo, quando há um para observar. */
  path: string | null
  text: string
  kind: Kind
}

function pathKind(path: string): Kind | null {
  const extension = extname(path).toLowerCase()
  if (extension === ".html" || extension === ".htm") return "html"
  if (extension === ".json") return "tui"
  return null
}

function textKind(text: string): Kind | null {
  const first = text.trimStart()[0]
  if (first === "<") return "html"
  if (first === "{") return "tui"
  return null
}

function isFilePath(arg: string): boolean {
  if (arg.includes("/") || pathKind(arg)) return true
  try {
    return statSync(arg).isFile()
  } catch {
    return false
  }
}

function readFile(path: string): string {
  if (!existsSync(path) || !statSync(path).isFile()) fail(`arquivo não encontrado: ${path}`)
  return readFileSync(path, "utf8")
}

/** Lê `<id|arquivo|->`: stdin, um arquivo ou uma visualização salva. */
async function source(arg: string | undefined, selectedKind?: Kind): Promise<Source> {
  if (arg === undefined) return fail("falta o id, o arquivo ou - (stdin)")
  if (arg === "-") {
    const text = await Bun.stdin.text()
    const kind = selectedKind ?? textKind(text)
    if (!kind) return fail("não consegui identificar o formato: passe --html, --tui, ou comece com < ou {")
    return { id: null, path: null, text, kind }
  }
  if (isFilePath(arg)) {
    const path = resolve(arg)
    const text = readFile(path)
    const kind = selectedKind ?? pathKind(path) ?? textKind(text)
    if (!kind) return fail("não consegui identificar o formato do arquivo: passe --html ou --tui")
    return { id: null, path, text, kind }
  }
  const error = store.checkId(arg)
  if (error) fail(error)
  const kind = selectedKind ?? store.detectKind(arg)
  if (!kind || !store.exists(arg, kind)) return fail(`não há visualização "${arg}" nesse formato (veja herdr-vis ls)`)
  return { id: arg, path: store.pathFor(arg, kind), text: store.read(arg, kind), kind }
}

function report(result: ParseResult) {
  for (const warning of result.warnings) console.error(`! ${warning}`)
  if (result.errors.length > 0) {
    fail(
      [
        `✗ spec inválida (${result.errors.length} erro${result.errors.length > 1 ? "s" : ""}):`,
        ...result.errors.map((error) => `  ${error}`),
        "",
        "herdr-vis schema mostra todos os blocos e campos.",
      ].join("\n"),
      1,
    )
  }
}

function reportHtmlDiagnostics(diagnostics: HtmlDiagnostics) {
  for (const error of diagnostics.errors) console.error(`✗ erro JavaScript: ${error}`)
  for (const warning of diagnostics.warnings) console.error(`! aviso: ${warning}`)
  for (const request of diagnostics.blockedRequests) console.error(`! requisição bloqueada: ${request}`)
  for (const request of diagnostics.failedRequests) console.error(`! falha de requisição: ${request}`)
  if (diagnostics.overflowX > 0) console.error(`! overflow horizontal: ${diagnostics.overflowX} px`)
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
  const placeValue = option(args, "--place") ?? "right"
  const place: Place =
    placeValue === "right" || placeValue === "down" ? placeValue : fail("--place aceita right ou down")
  const kindFlag = forcedKind(args)
  const noOpen = flag(args, "--no-open")
  const interactive = flag(args, "--interactive")
  const offline = flag(args, "--offline")
  const width = numericOption(args, "--width")
  const [id, file] = args
  if (!id || args.length > 2) fail("uso: herdr-vis show <id> [arquivo|-]")
  const idError = store.checkId(id)
  if (idError) fail(idError)

  let text: string | null = null
  if (file === "-") text = await Bun.stdin.text()
  else if (file !== undefined) text = readFile(file)
  const kind = kindFlag ?? (file === undefined ? store.detectKind(id) : (pathKind(file) ?? textKind(text ?? "")))
  if (!kind) {
    if (file === undefined) fail(`não há visualização "${id}": passe um arquivo, stdin ou consulte herdr-vis ls`)
    fail(
      "não consegui identificar o formato: passe --html, --tui, um arquivo .html/.json ou conteúdo começando com < ou {",
    )
  }
  if (kind === "tui" && text?.trim() === "") text = null
  if (interactive && kind !== "html") fail("--interactive só funciona com HTML")
  if ((offline || width !== undefined) && kind !== "html") fail("--offline e --width só se aplicam a HTML")

  if (kind === "tui") {
    const oldHtmlPane = liveHtmlPane(id)
    if (oldHtmlPane) close(id)
    if (text !== null) {
      report(parseSpecText(text))
      store.write(id, text, "tui")
      console.log(`✓ spec salva: ${store.specPath(id)}`)
    } else if (!store.exists(id, "tui")) {
      fail(`não há visualização TUI "${id}": passe a spec num arquivo ou em - (stdin)`)
    } else {
      report(parseSpecText(store.read(id, "tui")))
    }

    let terminal = live(id)
    if (terminal && stale(id)) {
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
    return
  }

  const previous = liveInfo(id)
  if (previous?.kind === "tui") {
    close(id)
    await gone(id)
  }
  if (text !== null) {
    store.write(id, text, "html")
    console.log(`✓ HTML salvo: ${store.htmlPath(id)}`)
  } else if (!store.exists(id, "html")) {
    fail(`não há artefato HTML "${id}": passe um arquivo .html ou HTML em - (stdin)`)
  }

  const html = text ?? store.read(id, "html")
  const result = await renderHtmlArtifact({
    id,
    html,
    sourcePath: store.htmlPath(id),
    ...(width === undefined ? {} : { width }),
    offline,
  })
  reportHtmlDiagnostics(result.state.diagnostics)
  if (result.state.status === "error") {
    fail(`falha ao renderizar HTML: ${result.state.error ?? result.state.diagnostics.errors.join("; ")}`, 1)
  }
  console.log(
    `✓ HTML renderizado: ${JSON.stringify(result.state.title)} (${result.state.width}x${result.state.height})`,
  )

  const htmlPane = liveHtmlPane(id)
  if (htmlPane) {
    const entry = store.readRun(id)
    if (entry?.kind === "html")
      store.writeRun(id, {
        kind: "html",
        pane: htmlPane,
        ...(entry.code ? { code: entry.code } : {}),
        ...(offline ? { offline: true } : {}),
      })
    console.log(`✓ painel HTML vis-${id} já aberto (${htmlPane}): recarregou`)
    if (text === null && !focusHtmlPane(htmlPane)) console.error(`! não foi possível focar o painel ${htmlPane}`)
  } else if (noOpen) {
    console.log("  painel HTML não aberto (--no-open)")
  } else {
    const opened = openHtmlPane(id, place, { offline, paneTitle: result.state.title })
    console.log(`${opened.shown ? "✓" : "!"} ${opened.message}`)
  }

  if (interactive) {
    const extraArgs = offline ? ["--offline"] : []
    const launched = launchPopoutDetached(import.meta.path, id, extraArgs)
    console.log(
      launched.ok
        ? `✓ Popout interativo iniciado para ${id}${launched.pid ? ` (pid ${launched.pid})` : ""}`
        : `! não foi possível iniciar o Popout: ${launched.error ?? "erro desconhecido"}`,
    )
  }
  console.log(`  para mudar: edite ${store.htmlPath(id)} ou rode show de novo`)
  console.log(`  para abrir interativo: herdr-vis popout ${id}`)
  console.log(`  para conferir em PNG: herdr-vis snapshot ${id} --out ...`)
}

async function cmdSnapshot(args: string[]) {
  const kindFlag = forcedKind(args)
  const full = flag(args, "--full")
  const offline = flag(args, "--offline")
  const outPath = option(args, "--out")
  const width = numericOption(args, "--width")
  const scale = numericOption(args, "--scale")
  const sizeOption = option(args, "--size")
  const size = sizeOption ?? "100x30"
  const match = /^(\d+)x(\d+)$/.exec(size)
  if (!match) return fail("--size é COLUNASxLINHAS, ex.: 100x30")
  const [columns, rows] = [Number(match[1]), Number(match[2])]
  const src = await source(args[0], kindFlag)
  if (src.kind === "html") {
    if (full || sizeOption !== undefined) fail("--size e --full só se aplicam ao snapshot TUI")
    const name = src.id ?? "snapshot"
    const destination = outPath ?? join(tmpdir(), `herdr-vis-${name}.png`)
    const result = await snapshotHtml({
      html: src.text,
      outPath: destination,
      offline,
      ...(width === undefined ? {} : { width }),
      ...(scale === undefined ? {} : { scale }),
    })
    console.log(`✓ PNG salvo: ${result.outPath} (${result.width}x${result.height}) · ${JSON.stringify(result.title)}`)
    reportHtmlDiagnostics(result.diagnostics)
    return
  }
  if (outPath || width !== undefined || scale !== undefined || offline)
    fail("--out, --width, --scale e --offline só se aplicam ao snapshot HTML")
  const result = parseSpecText(src.text)
  report(result)
  if (!result.spec) return
  const lines = snapshot(src.id ?? "snapshot", result.spec, columns, full ? "full" : rows)
  if (!full) while (lines.length < rows) lines.push("")
  console.log(lines.join("\n"))
}

async function cmdCheck(args: string[]) {
  const kindFlag = forcedKind(args)
  const offline = flag(args, "--offline")
  const width = numericOption(args, "--width")
  const src = await source(args[0], kindFlag)
  if (src.kind === "html") {
    const result = await checkHtml({ html: src.text, offline, ...(width === undefined ? {} : { width }) })
    if (result.diagnostics.errors.length > 0 || result.height === 0) {
      reportHtmlDiagnostics(result.diagnostics)
      if (result.diagnostics.errors.length === 0) console.error("✗ a renderização HTML terminou com altura 0")
      fail("HTML inválido ou não renderizável", 1)
    }
    console.log(`✓ HTML válido: ${JSON.stringify(result.title)} (${result.width}x${result.height})`)
    reportHtmlDiagnostics(result.diagnostics)
    return
  }
  if (offline || width !== undefined) fail("--offline e --width só se aplicam a HTML")
  const result = parseSpecText(src.text)
  report(result)
  const spec = result.spec
  if (spec) {
    console.log(
      `✓ spec válida: ${spec.blocks.length} bloco${spec.blocks.length > 1 ? "s" : ""} em ${spec.layout.length} linha${spec.layout.length > 1 ? "s" : ""}`,
    )
  }
}

function tuiTitle(path: string): string {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (typeof value === "object" && value !== null && "title" in value) return String(value.title ?? "")
    return ""
  } catch {
    return "(JSON inválido)"
  }
}

function htmlTitle(path: string, fallback: string): string {
  try {
    return extractHtmlTitle(readFileSync(path, "utf8"), fallback)
  } catch {
    return "(HTML indisponível)"
  }
}

function cmdLs() {
  const items = store.list()
  if (items.length === 0) {
    console.log("nenhuma visualização salva")
    return
  }
  for (const item of items) {
    const running = liveInfo(item.id)
    const target = running?.kind === "html" ? running.pane : running?.kind === "tui" ? running.terminal : null
    const state = target ? `aberta (${target})` : "fechada"
    const title = item.kind === "html" ? htmlTitle(item.path, item.id) : tuiTitle(item.path)
    console.log(`${item.id.padEnd(28)} ${item.kind.padEnd(5)} ${state.padEnd(20)} ${title}`)
  }
}

function cmdPath(args: string[]) {
  const html = flag(args, "--html")
  const id = args[0] ?? fail("uso: herdr-vis path <id> [--html]")
  const error = store.checkId(id)
  if (error) fail(error)
  const kind = store.detectKind(id) ?? (html ? "html" : "tui")
  console.log(store.pathFor(id, kind))
}

function cmdClose(args: string[]) {
  const remove = flag(args, "--rm")
  const id = args[0] ?? fail("uso: herdr-vis close <id> [--rm]")
  const error = store.checkId(id)
  if (error) fail(error)
  const closed = close(id)
  if (remove) {
    store.remove(id)
    store.clearRun(id)
    cleanupHtmlArtifacts(id)
  }
  console.log(
    `${closed ? `✓ painel ${terminalName(id)} fechado` : `painel ${terminalName(id)} não estava aberto`}${remove ? " · artefatos apagados" : ""}`,
  )
}

interface HtmlFile {
  id: string | null
  path: string
  html: string
}

function htmlFile(target: string): HtmlFile {
  if (isFilePath(target)) {
    const path = resolve(target)
    return { id: null, path, html: readFile(path) }
  }
  const error = store.checkId(target)
  if (error) fail(error)
  if (!store.exists(target, "html")) fail(`não há artefato HTML "${target}" (veja herdr-vis ls)`)
  return { id: target, path: store.htmlPath(target), html: store.read(target, "html") }
}

function popoutOptions(args: string[]) {
  const offline = flag(args, "--offline")
  const width = numericOption(args, "--width")
  const height = numericOption(args, "--height")
  const devtools = flag(args, "--devtools")
  return { offline, width, height, devtools }
}

function forwardedPopoutArgs(options: ReturnType<typeof popoutOptions>, offline: boolean): string[] {
  return [
    ...(offline ? ["--offline"] : []),
    ...(options.width === undefined ? [] : ["--width", String(options.width)]),
    ...(options.height === undefined ? [] : ["--height", String(options.height)]),
    ...(options.devtools ? ["--devtools"] : []),
  ]
}

async function cmdPopout(args: string[]) {
  const foreground = flag(args, "--foreground")
  const options = popoutOptions(args)
  const target = args[0]
  if (!target || args.length > 1) fail("uso: herdr-vis popout <id|arquivo.html> [opções]")
  const artifact = htmlFile(target)
  const inheritedOffline = artifact.id ? store.readRun(artifact.id) : null
  const offline = options.offline || (inheritedOffline?.kind === "html" && inheritedOffline.offline === true)
  const extraArgs = forwardedPopoutArgs(options, offline)
  if (foreground) {
    await cmdPopoutServe([target, ...extraArgs])
    return
  }
  const launched = launchPopoutDetached(import.meta.path, target, extraArgs)
  if (!launched.ok) fail(`não foi possível iniciar o Popout: ${launched.error ?? "erro desconhecido"}`, 1)
  console.log(
    `✓ Popout interativo iniciado para ${artifact.id ?? artifact.path}${launched.pid ? ` (pid ${launched.pid})` : ""}`,
  )
}

async function cmdPopoutServe(args: string[]) {
  const options = popoutOptions(args)
  const target = args[0]
  if (!target || args.length > 1) fail("uso interno: herdr-vis _popout-serve <id|arquivo.html>")
  const artifact = htmlFile(target)
  const inheritedOffline = artifact.id ? store.readRun(artifact.id) : null
  const offline = options.offline || (inheritedOffline?.kind === "html" && inheritedOffline.offline === true)
  const theme = readHerdrTheme()
  await runPopoutSession({
    sourcePath: artifact.path,
    title: extractHtmlTitle(artifact.html, artifact.id ?? basename(artifact.path, extname(artifact.path))),
    offline,
    ...(options.width === undefined ? {} : { width: options.width }),
    ...(options.height === undefined ? {} : { height: options.height }),
    dark: theme.dark,
    devtools: options.devtools,
    prepareHtml: (rawHtml) => prepareHtmlDocument(rawHtml, readHerdrTheme(), { forPopout: true }),
  })
}

async function cmdRenderHtml(args: string[]) {
  const width = numericOption(args, "--width")
  const scale = numericOption(args, "--scale")
  const offlineOption = flag(args, "--offline")
  const id = args[0]
  if (!id || args.length > 1) fail("uso interno: herdr-vis _render-html <id> [--width <px>] [--scale <n>] [--offline]")
  const error = store.checkId(id)
  if (error) fail(error)
  if (!store.exists(id, "html")) fail(`não há artefato HTML "${id}"`)
  const entry = store.readRun(id)
  const offline = offlineOption || (entry?.kind === "html" && entry.offline === true)
  const result = await renderHtmlArtifact({
    id,
    html: store.read(id, "html"),
    sourcePath: store.htmlPath(id),
    ...(width === undefined ? {} : { width }),
    ...(scale === undefined ? {} : { scale }),
    offline,
  })
  if (result.state.status === "error") {
    console.error(`✗ falha ao renderizar HTML: ${result.state.error ?? result.state.diagnostics.errors.join("; ")}`)
    process.exitCode = 1
  }
}

async function cmdRender(args: string[]) {
  const src = await source(args[0])
  if (src.kind !== "tui") return fail("render só aceita specs TUI em JSON")
  const path = src.path ?? fail("render precisa de um id ou de um arquivo, não de stdin")
  const state: ViewState = { id: src.id ?? basename(path, extname(path)), spec: null, errors: [], updatedAt: null }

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
    case "popout":
      return cmdPopout(args)
    case "_render-html":
      return cmdRenderHtml(args)
    case "_popout-serve":
      return cmdPopoutServe(args)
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
