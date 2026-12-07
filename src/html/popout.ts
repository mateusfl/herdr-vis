import { randomBytes } from "node:crypto"
import { watch } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export interface PopoutServerOptions {
  sourcePath: string
  title?: string
  offline?: boolean
  prepareHtml?: (rawHtml: string) => string
  onReload?: () => void
}

export interface PopoutServer {
  url: string
  port: number
  nonce: string
  close(): void
}

export interface PopoutSessionOptions extends PopoutServerOptions {
  width?: number
  height?: number
  dark?: boolean
  devtools?: boolean
}

const LIVE_RELOAD_INTERVAL = 15_000
const LIVE_RELOAD_DEBOUNCE = 60
const OFFLINE_CSP = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:;"
const notFound = () => new Response("Not Found", { status: 404 })

function liveReloadScript(nonce: string): string {
  return `<script>(() => { const events = new EventSource("/${nonce}/events"); events.addEventListener("reload", () => location.reload()); })();</script>`
}

function injectLiveReload(html: string, nonce: string): string {
  const script = liveReloadScript(nonce)
  const closingBody = /<\/body\s*>/i
  return closingBody.test(html) ? html.replace(closingBody, `${script}</body>`) : `${html}${script}`
}

export function startPopoutServer(options: PopoutServerOptions): PopoutServer {
  const sourcePath = resolve(options.sourcePath)
  const sourceName = basename(sourcePath)
  const nonce = randomBytes(12).toString("hex")
  const encoder = new TextEncoder()
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>()
  let closed = false
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  const publish = (message: string) => {
    const encoded = encoder.encode(message)
    for (const client of clients) {
      if (client.desiredSize === null) {
        clients.delete(client)
      } else {
        client.enqueue(encoded)
      }
    }
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "GET") return notFound()

      const path = new URL(request.url).pathname
      if (path === `/${nonce}/events`) {
        let client: ReadableStreamDefaultController<Uint8Array> | undefined
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            client = controller
            clients.add(controller)
            controller.enqueue(encoder.encode(": connected\n\n"))
          },
          cancel() {
            if (client) clients.delete(client)
          },
        })
        return new Response(stream, {
          headers: {
            "Cache-Control": "no-store",
            Connection: "keep-alive",
            "Content-Type": "text/event-stream; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          },
        })
      }

      if (path !== `/${nonce}/index.html`) return notFound()

      try {
        const rawHtml = await readFile(sourcePath, "utf8")
        const preparedHtml = options.prepareHtml?.(rawHtml) ?? rawHtml
        const html = injectLiveReload(preparedHtml, nonce)
        const headers = new Headers({
          "Cache-Control": "no-store",
          "Content-Type": "text/html; charset=utf-8",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
        })
        if (options.offline) headers.set("Content-Security-Policy", OFFLINE_CSP)
        return new Response(html, { headers })
      } catch {
        return new Response("Não foi possível carregar o artefato.", {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        })
      }
    },
  })

  let watcher: ReturnType<typeof watch>
  try {
    watcher = watch(dirname(sourcePath), (_event, filename) => {
      if (filename !== null && filename.toString() !== sourceName) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined
        if (closed) return
        publish(`event: reload\ndata: ${new Date().toISOString()}\n\n`)
        options.onReload?.()
      }, LIVE_RELOAD_DEBOUNCE)
    })
  } catch (error) {
    server.stop(true)
    throw error
  }

  const keepaliveTimer = setInterval(() => {
    if (clients.size > 0) publish(": keep-alive\n\n")
  }, LIVE_RELOAD_INTERVAL)
  const port = server.port
  if (port === undefined) {
    watcher.close()
    clearInterval(keepaliveTimer)
    server.stop(true)
    throw new Error("Não foi possível descobrir a porta local do popout.")
  }
  const url = `http://127.0.0.1:${port}/${nonce}/index.html`

  return {
    url,
    port,
    nonce,
    close() {
      if (closed) return
      closed = true
      watcher.close()
      if (debounceTimer) clearTimeout(debounceTimer)
      clearInterval(keepaliveTimer)
      for (const client of clients) {
        if (client.desiredSize !== null) client.close()
      }
      clients.clear()
      server.stop()
    },
  }
}

let webKitPopoutAvailable: boolean | undefined

export function hasWebKitPopout(): boolean {
  if (webKitPopoutAvailable !== undefined) return webKitPopoutAvailable
  try {
    const probe = Bun.spawnSync(
      [
        "python3",
        "-c",
        "import gi; gi.require_version('Gdk', '3.0'); gi.require_version('Gtk', '3.0'); gi.require_version('WebKit2', '4.1'); from gi.repository import Gdk, GLib, Gtk, WebKit2",
      ],
      { stdout: "ignore", stderr: "ignore" },
    )
    webKitPopoutAvailable = probe.exitCode === 0
  } catch {
    webKitPopoutAvailable = false
  }
  return webKitPopoutAvailable
}

export function findBrowserFallback(): string | null {
  for (const browser of ["chromium", "google-chrome", "google-chrome-stable", "chromium-browser"]) {
    const found = Bun.which(browser)
    if (found) return found
  }
  return null
}

export async function runPopoutSession(options: PopoutSessionOptions): Promise<void> {
  const server = startPopoutServer(options)
  let tempDir: string | undefined
  let child: Bun.Subprocess | undefined
  let interrupted = false
  const stopChild = () => {
    interrupted = true
    child?.kill("SIGTERM")
  }

  process.on("SIGINT", stopChild)
  process.on("SIGTERM", stopChild)

  try {
    let command: string[]
    if (hasWebKitPopout()) {
      const scriptPath = fileURLToPath(new URL("../../popout/webkit_popout.py", import.meta.url))
      command = [
        "python3",
        scriptPath,
        "--url",
        server.url,
        "--title",
        options.title ?? "herdr-vis",
        "--width",
        String(options.width ?? 960),
        "--height",
        String(options.height ?? 720),
        "--dark",
        options.dark === false ? "0" : "1",
        "--offline",
        options.offline ? "1" : "0",
      ]
      if (options.devtools) command.push("--devtools")
    } else {
      const browser = findBrowserFallback()
      if (!browser) throw new Error("WebKit2 GTK 4.1 e Chromium não estão disponíveis")
      tempDir = await mkdtemp(join(tmpdir(), "herdr-vis-popout-"))
      command = [browser, `--app=${server.url}`, "--new-window", `--user-data-dir=${tempDir}`]
    }

    const spawned = Bun.spawn({ cmd: command, stdin: "ignore", stdout: "ignore", stderr: "pipe" })
    child = spawned
    if (interrupted) spawned.kill("SIGTERM")
    const [exitCode, stderr] = await Promise.all([spawned.exited, new Response(spawned.stderr).text()])
    if (exitCode !== 0 && !interrupted) {
      const detail = stderr.trim()
      throw new Error(
        detail ? `Popout encerrou com código ${exitCode}: ${detail}` : `Popout encerrou com código ${exitCode}`,
      )
    }
  } finally {
    process.off("SIGINT", stopChild)
    process.off("SIGTERM", stopChild)
    child?.kill("SIGTERM")
    server.close()
    if (tempDir) await rm(tempDir, { force: true, recursive: true })
  }
}

export function launchPopoutDetached(
  cliPath: string,
  id: string,
  extraArgs: string[] = [],
): { ok: boolean; pid?: number; error?: string } {
  try {
    const child = Bun.spawn({
      cmd: [process.execPath, cliPath, "_popout-serve", id, ...extraArgs],
      detached: true,
      stdio: ["ignore", "ignore", "ignore"],
    })
    child.unref()
    return { ok: true, pid: child.pid }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
