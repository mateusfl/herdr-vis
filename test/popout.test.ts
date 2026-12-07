import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { type PopoutServer, startPopoutServer } from "../src/html/popout.ts"

const artifactDirs: string[] = []
const servers: PopoutServer[] = []
const pythonScript = resolve(import.meta.dir, "../popout/webkit_popout.py")
const decoder = new TextDecoder()
type StreamReader = { read(): Promise<{ done: boolean; value?: Uint8Array }> }
type StreamReadResult = { done: boolean; value?: Uint8Array }

afterEach(async () => {
  for (const server of servers.splice(0)) server.close()
  await Promise.all(artifactDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function createArtifact(html: string) {
  const directory = await mkdtemp(join(tmpdir(), "herdr-vis-popout-test-"))
  artifactDirs.push(directory)
  const path = join(directory, "index.html")
  await writeFile(path, html)
  return { directory, path }
}

async function readWithTimeout(reader: StreamReader): Promise<StreamReadResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("tempo esgotado aguardando SSE")), 3_000)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function startServer(options: Parameters<typeof startPopoutServer>[0]) {
  const server = startPopoutServer(options)
  servers.push(server)
  return server
}

describe("servidor do popout", () => {
  test("serve o HTML preparado com live reload e cabeçalhos de segurança", async () => {
    const artifact = await createArtifact("<html><body>artefato</body></html>")
    const server = startServer({
      sourcePath: artifact.path,
      prepareHtml: (html) => html.replace("artefato", "artefato pronto"),
    })

    const response = await fetch(server.url)
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8")
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(html).toContain("artefato pronto")
    expect(html).toContain(`<script>(() => { const events = new EventSource("/${server.nonce}/events");`)
    expect(html).toContain('events.addEventListener("reload", () => location.reload()); })();</script></body>')
  })

  test("responde 404 para caminhos fora do nonce", async () => {
    const artifact = await createArtifact("<html><body>artefato</body></html>")
    const server = startServer({ sourcePath: artifact.path })

    const root = await fetch(`http://127.0.0.1:${server.port}/`)
    const wrongNonce = await fetch(`http://127.0.0.1:${server.port}/000000000000000000000000/index.html`)

    expect(root.status).toBe(404)
    expect(await root.text()).toBe("Not Found")
    expect(wrongNonce.status).toBe(404)
    expect(await wrongNonce.text()).toBe("Not Found")
  })

  test("aplica CSP restritiva quando o artefato está offline", async () => {
    const artifact = await createArtifact("<html><body>offline</body></html>")
    const server = startServer({ sourcePath: artifact.path, offline: true })

    const response = await fetch(server.url)

    expect(response.headers.get("Content-Security-Policy")).toBe(
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:;",
    )
  })

  test("notifica recarga quando o arquivo é salvo por rename atômico", async () => {
    const artifact = await createArtifact("<html><body>versão inicial</body></html>")
    const server = startServer({ sourcePath: artifact.path })
    const response = await fetch(`http://127.0.0.1:${server.port}/${server.nonce}/events`)
    const reader = response.body?.getReader()
    if (!reader) throw new Error("o endpoint SSE não retornou um stream")

    const connected = await readWithTimeout(reader)
    expect(decoder.decode(connected.value)).toBe(": connected\n\n")

    const tempPath = join(artifact.directory, "index.html.tmp")
    await writeFile(tempPath, "<html><body>versão nova</body></html>")
    await rename(tempPath, artifact.path)
    const reload = await readWithTimeout(reader)

    expect(decoder.decode(reload.value)).toMatch(/^event: reload\ndata: \d{4}-\d{2}-\d{2}T/)
    await reader.cancel()
  })

  test("fecha os streams e libera a porta", async () => {
    const artifact = await createArtifact("<html><body>fechar</body></html>")
    const server = startServer({ sourcePath: artifact.path })
    const response = await fetch(`http://127.0.0.1:${server.port}/${server.nonce}/events`)
    const reader = response.body?.getReader()
    if (!reader) throw new Error("o endpoint SSE não retornou um stream")
    await readWithTimeout(reader)

    server.close()
    server.close()
    const result = await readWithTimeout(reader)
    expect(result.done).toBe(true)

    const replacement = Bun.serve({
      hostname: "127.0.0.1",
      port: server.port,
      fetch: () => new Response("porta liberada"),
    })
    try {
      const reopened = await fetch(`http://127.0.0.1:${server.port}/`)
      expect(await reopened.text()).toBe("porta liberada")
    } finally {
      replacement.stop(true)
    }
  })
})

test("o helper Python compila e apresenta ajuda sem iniciar o WebKit", async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), "herdr-vis-python-cache-"))
  try {
    const compiled = Bun.spawnSync(["python3", "-m", "py_compile", pythonScript], {
      env: { ...process.env, PYTHONPYCACHEPREFIX: cacheDir },
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(compiled.exitCode).toBe(0)

    const help = Bun.spawnSync(["python3", pythonScript, "--help"], {
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(help.exitCode).toBe(0)
    expect(decoder.decode(help.stdout)).toContain("--url URL")
    expect(decoder.decode(help.stdout)).toContain("--devtools")
  } finally {
    await rm(cacheDir, { recursive: true, force: true })
  }
})
