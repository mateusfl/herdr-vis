import { randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { classifyUrl } from "./sandbox.ts"
import {
  extractHtmlTitle,
  prepareHtmlDocument,
  readHerdrTheme,
  resolveAppHome,
  themeKey,
  visHtmlDataDir,
} from "./theme.ts"
import type {
  HtmlDiagnostics,
  HtmlRenderState,
  RenderHtmlOptions,
  RenderHtmlResult,
  SnapshotHtmlOptions,
  SnapshotHtmlResult,
} from "./types.ts"

interface CdpResponse {
  id?: number
  result?: Record<string, unknown>
  error?: { message?: string }
  method?: string
  params?: Record<string, unknown>
  sessionId?: string
}

type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void

interface PendingCommand {
  resolve: (result: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class CdpClient {
  private nextId = 0
  private readonly pending = new Map<number, PendingCommand>()
  private readonly handlers = new Map<string, Set<CdpEventHandler>>()
  private socket: WebSocket | null = null

  async connect(url: string, timeoutMs: number): Promise<void> {
    const socket = new WebSocket(url)
    this.socket = socket
    await new Promise<void>((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error("tempo esgotado ao conectar ao Chromium")), timeoutMs)
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer)
          resolveOpen()
        },
        { once: true },
      )
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer)
          rejectOpen(new Error("não foi possível conectar ao Chromium"))
        },
        { once: true },
      )
    })
    socket.addEventListener("message", (event) => this.onMessage(String(event.data)))
    socket.addEventListener("close", () => this.rejectPending(new Error("conexão com o Chromium encerrada")))
    socket.addEventListener("error", () => this.rejectPending(new Error("erro na conexão com o Chromium")))
  }

  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 15000,
  ): Promise<T> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("CDP desconectado"))
    const id = ++this.nextId
    return new Promise<T>((resolveCommand, rejectCommand) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectCommand(new Error(`tempo esgotado no comando Chromium ${method}`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (result) => resolveCommand(result as T),
        reject: rejectCommand,
        timer,
      })
      try {
        this.socket?.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        rejectCommand(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  on(method: string, handler: CdpEventHandler): () => void {
    const set = this.handlers.get(method) ?? new Set<CdpEventHandler>()
    set.add(handler)
    this.handlers.set(method, set)
    return () => {
      set.delete(handler)
      if (set.size === 0) this.handlers.delete(method)
    }
  }

  close(): void {
    this.rejectPending(new Error("conexão com o Chromium encerrada"))
    this.handlers.clear()
    try {
      this.socket?.close()
    } catch {
      this.socket = null
    }
    this.socket = null
  }

  private onMessage(raw: string): void {
    let message: CdpResponse
    try {
      message = JSON.parse(raw) as CdpResponse
    } catch {
      return
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(message.error.message ?? "erro no protocolo Chromium"))
      else pending.resolve(message.result ?? {})
      return
    }
    if (!message.method) return
    for (const handler of this.handlers.get(message.method) ?? []) {
      try {
        handler(message.params ?? {}, message.sessionId)
      } catch {}
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }
}

interface ChromiumProcess {
  pid: number
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill: (signal?: number | NodeJS.Signals) => void
}

export function findChromium(): string | null {
  const configured = process.env.HERDR_VIS_CHROMIUM
  if (configured) return configured
  for (const name of ["chromium", "google-chrome", "google-chrome-stable", "chromium-browser"]) {
    const found = Bun.which(name)
    if (found) return found
  }
  return null
}

function newDiagnostics(): HtmlDiagnostics {
  return { errors: [], warnings: [], blockedRequests: [], failedRequests: [], overflowX: 0 }
}

function positiveInteger(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(1, Math.floor(value)))
}

function cleanId(id: string): string {
  if (!id || id === "." || id === ".." || id.includes("/") || id.includes("\\") || id.includes("\0"))
    throw new Error("id de visualização inválido")
  return id
}

function createEventWaiter(
  client: CdpClient,
  method: string,
  sessionId: string,
  timeoutMs: number,
): { promise: Promise<void>; cancel: () => void } {
  let cancel = () => {}
  const promise = new Promise<void>((resolveEvent, rejectEvent) => {
    let done = false
    const unsubscribe = client.on(method, (_params, eventSession) => {
      if (eventSession !== sessionId || done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolveEvent()
    })
    const timer = setTimeout(() => {
      if (done) return
      done = true
      unsubscribe()
      rejectEvent(new Error(`tempo esgotado aguardando ${method}`))
    }, timeoutMs)
    cancel = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolveEvent()
    }
  })
  void promise.catch(() => {})
  return { promise, cancel: () => cancel() }
}

function startStderrReader(stream: ReadableStream<Uint8Array>, onText: (text: string) => void): void {
  void (async () => {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        onText(decoder.decode(chunk.value, { stream: true }))
      }
      const final = decoder.decode()
      if (final) onText(final)
    } catch {
      return
    } finally {
      reader.releaseLock()
    }
  })()
}

async function waitForDevToolsUrl(proc: ChromiumProcess, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolveUrl, rejectUrl) => {
    let output = ""
    let settled = false
    const timer = setTimeout(() => finish(new Error("tempo esgotado aguardando o Chromium iniciar")), timeoutMs)
    const finish = (error?: Error, url?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) rejectUrl(error)
      else resolveUrl(url as string)
    }
    startStderrReader(proc.stderr, (text) => {
      output += text
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) finish(undefined, match[1])
      if (output.length > 10000) output = output.slice(-5000)
    })
    void proc.exited.then((code) => {
      const details = output.trim().slice(-1200)
      finish(new Error(`Chromium encerrou ao iniciar (código ${code})${details ? `: ${details}` : ""}`))
    })
  })
}

function spawnChromium(chromium: string, userDataDir: string): ChromiumProcess {
  const args = [
    chromium,
    "--headless=new",
    "--remote-debugging-port=0",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-extensions",
    "--disable-default-apps",
    "--hide-scrollbars",
    "--mute-audio",
    `--user-data-dir=${userDataDir}`,
    ...(typeof process.getuid === "function" && process.getuid() === 0 ? ["--no-sandbox"] : []),
    "about:blank",
  ]
  return Bun.spawn(args, { stdin: "ignore", stdout: "ignore", stderr: "pipe", detached: true }) as ChromiumProcess
}

async function terminateChromium(proc: ChromiumProcess): Promise<void> {
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid, signal)
    } catch {
      try {
        proc.kill(signal)
      } catch {
        return
      }
    }
  }
  signalGroup("SIGTERM")
  await Promise.race([
    proc.exited.then(() => undefined),
    new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 800)),
  ])
  signalGroup("SIGKILL")
  try {
    await Promise.race([proc.exited, new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 1500))])
  } catch {
    return
  }
}

interface RenderMetrics {
  title: string
  width: number
  height: number
  overflowX: number
}

interface RenderContext {
  client: CdpClient
  sessionId: string
  metrics: RenderMetrics
  diagnostics: HtmlDiagnostics
  timeoutMs: number
}

interface EngineOptions {
  html: string
  width?: number
  scale?: number
  offline?: boolean
  timeoutMs?: number
  appHome?: string
}

async function withRenderedPage<T>(
  options: EngineOptions,
  capture: (context: RenderContext) => Promise<T>,
): Promise<{
  value: T
  metrics: RenderMetrics
  diagnostics: HtmlDiagnostics
}> {
  const theme = readHerdrTheme(options.appHome)
  const titleFallback = extractHtmlTitle(options.html, "Visualização HTML")
  const width = positiveInteger(options.width, 860, 10000)
  const scale = Math.max(0.25, Math.min(4, Number.isFinite(options.scale) ? (options.scale ?? 2) : 2))
  const timeoutMs = positiveInteger(options.timeoutMs, 30000, 120000)
  const offline = options.offline ?? false
  const prepared = prepareHtmlDocument(options.html, theme)
  const nonce = randomBytes(18).toString("hex")
  const artifactPath = `/${nonce}/index.html`
  let server: ReturnType<typeof Bun.serve> | null = null
  let proc: ChromiumProcess | null = null
  let client: CdpClient | null = null
  let targetId: string | null = null
  let sessionId: string | null = null
  let userDataDir: string | null = null
  const diagnostics = newDiagnostics()
  const blockedIds = new Set<string>()
  const blockedNetworkIds = new Set<string>()
  const requestUrls = new Map<string, string>()
  const inflightRequests = new Set<Promise<void>>()

  try {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const requestUrl = new URL(request.url)
        if (requestUrl.pathname !== artifactPath || request.method !== "GET")
          return new Response("Not found", { status: 404 })
        return new Response(prepared, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        })
      },
    })
    const artifactUrl = `http://127.0.0.1:${server.port}${artifactPath}`
    const chromium = findChromium()
    if (!chromium) throw new Error("Chromium não encontrado. Defina HERDR_VIS_CHROMIUM ou instale Chromium.")
    userDataDir = mkdtempSync(join(tmpdir(), "herdr-vis-chromium-"))
    proc = spawnChromium(chromium, userDataDir)
    const browserUrl = await waitForDevToolsUrl(proc, Math.min(timeoutMs, 15000))
    client = new CdpClient()
    await client.connect(browserUrl, Math.min(timeoutMs, 10000))
    const created = await client.send<{ targetId: string }>(
      "Target.createTarget",
      { url: "about:blank" },
      undefined,
      timeoutMs,
    )
    targetId = created.targetId
    const attached = await client.send<{ sessionId: string }>(
      "Target.attachToTarget",
      { targetId, flatten: true },
      undefined,
      timeoutMs,
    )
    sessionId = attached.sessionId

    client.on("Runtime.consoleAPICalled", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const type = String(params.type ?? "")
      const args = Array.isArray(params.args) ? params.args : []
      const message = args
        .map((arg) => {
          if (typeof arg !== "object" || arg === null) return String(arg)
          const item = arg as Record<string, unknown>
          if (typeof item.value === "string") return item.value
          if (item.value !== undefined) return JSON.stringify(item.value)
          return String(item.description ?? item.type ?? "")
        })
        .join(" ")
      if (type === "error") diagnostics.errors.push(message || "console.error")
      if (type === "warning" || type === "warn") diagnostics.warnings.push(message || "console.warn")
    })
    client.on("Runtime.exceptionThrown", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const details = params.exceptionDetails as Record<string, unknown> | undefined
      const exception = details?.exception as Record<string, unknown> | undefined
      const description = String(exception?.description ?? details?.text ?? "exceção JavaScript")
      const url = details?.url ? ` (${String(details.url)})` : ""
      diagnostics.errors.push(`${description}${url}`)
    })
    client.on("Network.requestWillBeSent", (params, eventSession) => {
      if (eventSession !== sessionId) return
      const request = params.request as Record<string, unknown> | undefined
      if (typeof params.requestId === "string" && typeof request?.url === "string")
        requestUrls.set(params.requestId, request.url)
    })
    client.on("Network.loadingFailed", (params, eventSession) => {
      if (
        eventSession !== sessionId ||
        typeof params.requestId !== "string" ||
        blockedIds.has(params.requestId) ||
        blockedNetworkIds.has(params.requestId)
      )
        return
      const url = requestUrls.get(params.requestId) ?? params.requestId
      diagnostics.failedRequests.push(`${url} (${String(params.errorText ?? "falha de rede")})`)
    })
    client.on("Fetch.requestPaused", (params, eventSession) => {
      const request = params.request as Record<string, unknown> | undefined
      if (eventSession !== sessionId || typeof params.requestId !== "string" || typeof request?.url !== "string") return
      const requestId = params.requestId
      const requestUrl = request.url
      const networkId = typeof params.networkId === "string" ? params.networkId : undefined
      const work = (async () => {
        const result = await classifyUrl(requestUrl, { allowedOriginUrl: artifactUrl, offline })
        if (result.allowed) {
          await client?.send("Fetch.continueRequest", { requestId }, sessionId ?? undefined, timeoutMs)
          return
        }
        blockedIds.add(requestId)
        if (networkId) blockedNetworkIds.add(networkId)
        diagnostics.blockedRequests.push(`${requestUrl} (${result.reason ?? "bloqueado"})`)
        await client?.send(
          "Fetch.failRequest",
          { requestId, errorReason: "BlockedByClient" },
          sessionId ?? undefined,
          timeoutMs,
        )
      })().catch(async (error: unknown) => {
        blockedIds.add(requestId)
        if (networkId) blockedNetworkIds.add(networkId)
        diagnostics.blockedRequests.push(`${requestUrl} (falha ao validar destino)`)
        try {
          await client?.send(
            "Fetch.failRequest",
            { requestId, errorReason: "BlockedByClient" },
            sessionId ?? undefined,
            timeoutMs,
          )
        } catch {
          return
        }
        if (error instanceof Error) diagnostics.errors.push(error.message)
      })
      inflightRequests.add(work)
      void work.finally(() => inflightRequests.delete(work))
    })

    await Promise.all([
      client.send("Page.enable", {}, sessionId, timeoutMs),
      client.send("Runtime.enable", {}, sessionId, timeoutMs),
      client.send("Network.enable", {}, sessionId, timeoutMs),
      client.send("Log.enable", {}, sessionId, timeoutMs),
      client.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId, timeoutMs),
      client.send(
        "Emulation.setDeviceMetricsOverride",
        {
          width,
          height: 720,
          deviceScaleFactor: scale,
          mobile: false,
        },
        sessionId,
        timeoutMs,
      ),
      client.send(
        "Emulation.setEmulatedMedia",
        {
          features: [{ name: "prefers-color-scheme", value: theme.dark ? "dark" : "light" }],
        },
        sessionId,
        timeoutMs,
      ),
    ])

    const loadWaiter = createEventWaiter(client, "Page.loadEventFired", sessionId, timeoutMs)
    try {
      await client.send("Page.navigate", { url: artifactUrl }, sessionId, timeoutMs)
      await loadWaiter.promise
    } catch (error) {
      loadWaiter.cancel()
      throw error
    }

    const settleBudget = Math.min(7000, Math.max(1000, timeoutMs))
    await client.send(
      "Runtime.evaluate",
      {
        expression:
          "(async()=>{const bounded=Promise.allSettled([document.fonts?.ready,...Array.from(document.images).map(img=>img.decode().catch(()=>undefined)),...(window.__herdrReady? [Promise.resolve(window.__herdrReady)]:[])]);await Promise.race([bounded,new Promise(resolve=>setTimeout(resolve,6000))]);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100))))})()",
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
      settleBudget,
    )
    const evaluated = await client.send<{ result?: { value?: Record<string, unknown> } }>(
      "Runtime.evaluate",
      {
        expression:
          "(()=>{const d=document.documentElement,b=document.body;const sw=Math.max(d?.scrollWidth||0,b?.scrollWidth||0);const sh=Math.max(d?.scrollHeight||0,b?.scrollHeight||0);const cw=d?.clientWidth||innerWidth;return {title:document.title||'',width:innerWidth,scrollWidth:sw,scrollHeight:sh,clientWidth:cw}})()",
        returnByValue: true,
      },
      sessionId,
      timeoutMs,
    )
    const value = evaluated.result?.value
    const measuredWidth = positiveInteger(Number(value?.width), width, 10000)
    const rawScrollWidth = Number(value?.scrollWidth)
    const rawScrollHeight = Number(value?.scrollHeight)
    const rawClientWidth = Number(value?.clientWidth)
    const scrollWidth = Number.isFinite(rawScrollWidth) ? Math.max(0, Math.ceil(rawScrollWidth)) : measuredWidth
    const scrollHeight = Number.isFinite(rawScrollHeight) ? Math.max(0, Math.ceil(rawScrollHeight)) : 120
    const clientWidth = Number.isFinite(rawClientWidth) ? Math.max(0, Math.ceil(rawClientWidth)) : measuredWidth
    const metrics: RenderMetrics = {
      title: typeof value?.title === "string" && value.title.trim() ? value.title.trim() : titleFallback,
      width: measuredWidth,
      height: Math.max(120, Math.min(Math.ceil(scrollHeight), 20000)),
      overflowX: Math.max(0, Math.ceil(scrollWidth - clientWidth)),
    }
    diagnostics.overflowX = metrics.overflowX
    await Promise.allSettled([...inflightRequests])
    const renderContext: RenderContext = { client, sessionId, metrics, diagnostics, timeoutMs }
    const captured = await capture(renderContext)
    return { value: captured, metrics, diagnostics }
  } finally {
    server?.stop(true)
    if (client && targetId) {
      try {
        await client.send("Target.closeTarget", { targetId }, undefined, 1000)
      } catch {
        targetId = null
      }
    }
    client?.close()
    if (proc) await terminateChromium(proc)
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true })
  }
}

function atomicWrite(path: string, data: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`
  writeFileSync(temporary, data)
  renameSync(temporary, path)
}

function relativeToAppHome(appHome: string, path: string): string {
  return relative(appHome, path).split(sep).join("/")
}

function previousRevision(statePath: string): number {
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as { rev?: unknown }
    return typeof parsed.rev === "number" && Number.isFinite(parsed.rev) && parsed.rev > 0 ? Math.floor(parsed.rev) : 0
  } catch {
    return 0
  }
}

function cleanStaleTiles(directory: string, keepRevision?: number): void {
  try {
    for (const name of readdirSync(directory)) {
      const match = name.match(/^tile-(\d+)-\d+\.png$/)
      if (match && Number(match[1]) !== keepRevision) rmSync(join(directory, name), { force: true })
    }
  } catch {
    return
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function renderHtmlArtifact(options: RenderHtmlOptions): Promise<RenderHtmlResult> {
  const id = cleanId(options.id)
  const appHome = resolve(resolveAppHome(options.appHome))
  const directory = join(visHtmlDataDir(appHome), id)
  const statePath = join(directory, "state.json")
  const rev = previousRevision(statePath) + 1
  const theme = readHerdrTheme(appHome)
  const width = positiveInteger(options.width, 860, 10000)
  const scale = Math.max(0.25, Math.min(4, Number.isFinite(options.scale) ? (options.scale ?? 2) : 2))
  const fallbackTitle = extractHtmlTitle(options.html, basename(options.sourcePath) || "Visualização HTML")
  const maxTileHeight = positiveInteger(options.maxTileHeight, 2400, 20000)
  const createdTiles: string[] = []

  try {
    const rendered = await withRenderedPage(
      { ...options, appHome },
      async ({ client, sessionId, metrics, timeoutMs }) => {
        const output: Array<{ path: string; width: number; height: number }> = []
        const paths: string[] = []
        const count = Math.ceil(metrics.height / maxTileHeight)
        for (let index = 0; index < count; index += 1) {
          const y = index * maxTileHeight
          const tileHeight = Math.min(maxTileHeight, metrics.height - y)
          const result = await client.send<{ data: string }>(
            "Page.captureScreenshot",
            {
              format: "png",
              captureBeyondViewport: true,
              fromSurface: true,
              clip: { x: 0, y, width: metrics.width, height: tileHeight, scale: 1 },
            },
            sessionId,
            timeoutMs,
          )
          const absPath = join(directory, `tile-${rev}-${index}.png`)
          const path = relativeToAppHome(appHome, absPath)
          atomicWrite(absPath, Buffer.from(result.data, "base64"))
          createdTiles.push(absPath)
          paths.push(path)
          output.push({ path, width: metrics.width, height: tileHeight })
        }
        return { tiles: output, paths }
      },
    )
    const state: HtmlRenderState = {
      id,
      title: rendered.metrics.title || fallbackTitle,
      sourcePath: options.sourcePath,
      rev,
      renderedAt: new Date().toISOString(),
      width: rendered.metrics.width,
      height: rendered.metrics.height,
      scale,
      themeDark: theme.dark,
      themeKey: themeKey(theme),
      tiles: rendered.value.tiles,
      diagnostics: rendered.diagnostics,
      status: "ready",
    }
    atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`)
    cleanStaleTiles(directory, rev)
    return { state, statePath, tilePaths: rendered.value.paths }
  } catch (error) {
    for (const path of createdTiles) rmSync(path, { force: true })
    const message = errorMessage(error)
    const diagnostics = newDiagnostics()
    diagnostics.errors.push(message)
    const state: HtmlRenderState = {
      id,
      title: fallbackTitle,
      sourcePath: options.sourcePath,
      rev,
      renderedAt: new Date().toISOString(),
      width,
      height: 0,
      scale,
      themeDark: theme.dark,
      themeKey: themeKey(theme),
      tiles: [],
      diagnostics,
      status: "error",
      error: message,
    }
    atomicWrite(statePath, `${JSON.stringify(state, null, 2)}\n`)
    cleanStaleTiles(directory)
    return { state, statePath, tilePaths: [] }
  }
}

export async function snapshotHtml(options: SnapshotHtmlOptions): Promise<SnapshotHtmlResult> {
  const result = await withRenderedPage(options, async ({ client, sessionId, metrics, timeoutMs }) => {
    const height = Math.min(metrics.height, 12000)
    const image = await client.send<{ data: string }>(
      "Page.captureScreenshot",
      {
        format: "png",
        captureBeyondViewport: true,
        fromSurface: true,
        clip: { x: 0, y: 0, width: metrics.width, height, scale: 1 },
      },
      sessionId,
      timeoutMs,
    )
    const outPath = resolve(options.outPath)
    atomicWrite(outPath, Buffer.from(image.data, "base64"))
    return { outPath, height }
  })
  return {
    outPath: result.value.outPath,
    width: result.metrics.width,
    height: result.value.height,
    title: result.metrics.title,
    diagnostics: result.diagnostics,
  }
}

export async function checkHtml(options: {
  html: string
  width?: number
  offline?: boolean
  timeoutMs?: number
  appHome?: string
}): Promise<{ title: string; width: number; height: number; diagnostics: HtmlDiagnostics }> {
  const width = positiveInteger(options.width, 860, 10000)
  try {
    const rendered = await withRenderedPage(options, async () => undefined)
    return {
      title: rendered.metrics.title,
      width: rendered.metrics.width,
      height: rendered.metrics.height,
      diagnostics: rendered.diagnostics,
    }
  } catch (error) {
    const diagnostics = newDiagnostics()
    diagnostics.errors.push(errorMessage(error))
    return {
      title: extractHtmlTitle(options.html, "Visualização HTML"),
      width,
      height: 0,
      diagnostics,
    }
  }
}

export function cleanupHtmlArtifacts(id: string, appHome?: string): void {
  if (!id || id === "." || id === ".." || id.includes("/") || id.includes("\\") || id.includes("\0")) return
  const root = resolve(visHtmlDataDir(appHome))
  const directory = resolve(root, id)
  if (dirname(directory) !== root || directory === root) return
  rmSync(directory, { recursive: true, force: true })
}
