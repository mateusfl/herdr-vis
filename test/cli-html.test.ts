import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { checkHtml, findChromium } from "../src/html/renderer.ts"

const tempDirs: string[] = []
const cliPath = join(import.meta.dir, "../src/cli.ts")
const chromium = findChromium()
const htmlTests = chromium ? describe : describe.skip

interface TestHomes {
  root: string
  home: string
  vis: string
  app: string
  env: NodeJS.ProcessEnv
}

function homes(): TestHomes {
  const root = mkdtempSync(join(tmpdir(), "herdr-vis-cli-html-"))
  tempDirs.push(root)
  const home = join(root, "home")
  const vis = join(root, "vis")
  const app = join(root, "herdr-app")
  const safePath = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((directory) => !existsSync(join(directory, "herdr-app")))
    .join(delimiter)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    HERDR_VIS_HOME: vis,
    HERDR_APP_HOME: app,
    PATH: safePath,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    ...(chromium ? { HERDR_VIS_CHROMIUM: chromium } : {}),
  }
  return { root, home, vis, app, env }
}

async function runCli(
  args: string[],
  env: NodeJS.ProcessEnv,
  stdin?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = Bun.spawn([process.execPath, cliPath, ...args], {
    env,
    stdin: stdin === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  if (stdin !== undefined) {
    const input = child.stdin
    if (!input) throw new Error("a CLI não abriu o stdin")
    input.write(stdin)
    input.end()
  }
  const [code, stdout, stderr] = await Promise.all([child.exited, child.stdout.text(), child.stderr.text()])
  return { code, stdout, stderr }
}

function pngSize(path: string): { width: number; height: number } {
  const png = readFileSync(path)
  expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  expect(png.subarray(12, 16).toString()).toBe("IHDR")
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

const sampleHtml = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`
const sampleJson = JSON.stringify({
  title: "Visão TUI",
  blocks: [{ type: "stats", items: [{ label: "Total", value: 3 }] }],
})

afterEach(() => {
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true })
})

htmlTests("CLI para artefatos HTML", () => {
  test("show --no-open lê arquivo .html, grava state e tiles PNG", async () => {
    const context = homes()
    const sourcePath = join(context.root, "arquivo.html")
    writeFileSync(sourcePath, sampleHtml("Arquivo HTML"))

    const result = await runCli(["show", "arquivo", sourcePath, "--no-open", "--width", "720"], context.env)

    expect(result.code).toBe(0)
    expect(result.stdout).toContain("HTML salvo")
    expect(result.stdout).toContain("painel HTML não aberto (--no-open)")
    const storedPath = join(context.vis, "arquivo.html")
    const statePath = join(context.app, "data", "vis-html", "arquivo", "state.json")
    expect(existsSync(storedPath)).toBe(true)
    const state = JSON.parse(readFileSync(statePath, "utf8")) as {
      status: string
      width: number
      height: number
      title: string
      tiles: Array<{ path: string }>
    }
    expect(state.status).toBe("ready")
    expect(state.width).toBe(720)
    expect(state.title).toBe("Arquivo HTML")
    expect(state.tiles.length).toBeGreaterThan(0)
    expect(pngSize(join(context.app, state.tiles[0]?.path ?? "")).width).toBeGreaterThan(0)
  })

  test("show --no-open aceita HTML por stdin", async () => {
    const context = homes()
    const result = await runCli(["show", "via-stdin", "-", "--no-open"], context.env, sampleHtml("Do stdin"))

    expect(result.code).toBe(0)
    expect(existsSync(join(context.vis, "via-stdin.html"))).toBe(true)
    const state = JSON.parse(
      readFileSync(join(context.app, "data", "vis-html", "via-stdin", "state.json"), "utf8"),
    ) as { title: string; status: string }
    expect(state.status).toBe("ready")
    expect(state.title).toBe("Do stdin")
  })

  test("path e ls mostram TUI e HTML com tipo, estado e título", async () => {
    const context = homes()
    const jsonPath = join(context.root, "data.json")
    const htmlPath = join(context.root, "diagrama.html")
    writeFileSync(jsonPath, sampleJson)
    writeFileSync(htmlPath, sampleHtml("Diagrama"))
    expect((await runCli(["show", "dados", jsonPath, "--no-open"], context.env)).code).toBe(0)
    expect((await runCli(["show", "diagrama", htmlPath, "--no-open"], context.env)).code).toBe(0)

    const tuiPath = await runCli(["path", "dados"], context.env)
    const htmlArtifactPath = await runCli(["path", "diagrama"], context.env)
    const newHtmlPath = await runCli(["path", "novo", "--html"], context.env)
    const listing = await runCli(["ls"], context.env)

    expect(tuiPath.stdout.trim()).toBe(join(context.vis, "dados.json"))
    expect(htmlArtifactPath.stdout.trim()).toBe(join(context.vis, "diagrama.html"))
    expect(newHtmlPath.stdout.trim()).toBe(join(context.vis, "novo.html"))
    expect(listing.stdout).toContain(`${"dados".padEnd(28)} tui`)
    expect(listing.stdout).toContain(`${"diagrama".padEnd(28)} html`)
    expect(listing.stdout).toContain("Diagrama")
    expect(listing.stdout).toContain("Visão TUI")
  })

  test("check valida HTML e falha em erro JavaScript", async () => {
    const context = homes()
    const goodPath = join(context.root, "valido.html")
    const badPath = join(context.root, "invalido.html")
    writeFileSync(goodPath, sampleHtml("Válido"))
    writeFileSync(badPath, `${sampleHtml("Inválido")}<script>throw new Error("falha de execução")</script>`)

    const valid = await runCli(["check", goodPath], context.env)
    const invalid = await runCli(["check", badPath], context.env)

    expect(valid.code).toBe(0)
    expect(valid.stdout).toContain('✓ HTML válido: "Válido"')
    expect(invalid.code).toBe(1)
    expect(invalid.stderr).toContain("falha de execução")
  })

  test("snapshot HTML gera PNG válido e _render-html respeita width", async () => {
    const context = homes()
    mkdirSync(context.vis, { recursive: true })
    writeFileSync(join(context.vis, "captura.html"), sampleHtml("Captura"))
    const output = join(context.root, "captura.png")
    const snapshot = await runCli(
      ["snapshot", "captura", "--out", output, "--width", "700", "--scale", "2"],
      context.env,
    )
    expect(snapshot.code).toBe(0)
    expect(snapshot.stdout).toContain(output)
    expect(pngSize(output).width).toBe(1400)

    const rendered = await runCli(["_render-html", "captura", "--width", "840"], context.env)
    expect(rendered.code).toBe(0)
    const state = JSON.parse(readFileSync(join(context.app, "data", "vis-html", "captura", "state.json"), "utf8")) as {
      status: string
      width: number
    }
    expect(state.status).toBe("ready")
    expect(state.width).toBe(840)
  })

  test("close --rm remove HTML e dados renderizados", async () => {
    const context = homes()
    const sourcePath = join(context.root, "remover.html")
    writeFileSync(sourcePath, sampleHtml("Remover"))
    expect((await runCli(["show", "remover", sourcePath, "--no-open"], context.env)).code).toBe(0)

    const removed = await runCli(["close", "remover", "--rm"], context.env)

    expect(removed.code).toBe(0)
    expect(existsSync(join(context.vis, "remover.html"))).toBe(false)
    expect(existsSync(join(context.app, "data", "vis-html", "remover"))).toBe(false)
  })

  test("troca TUI por HTML no mesmo id sem manter o JSON", async () => {
    const context = homes()
    const jsonPath = join(context.root, "troca.json")
    const htmlPath = join(context.root, "troca.html")
    writeFileSync(jsonPath, sampleJson)
    writeFileSync(htmlPath, sampleHtml("Novo formato"))
    expect((await runCli(["show", "troca", jsonPath, "--no-open"], context.env)).code).toBe(0)
    expect(existsSync(join(context.vis, "troca.json"))).toBe(true)

    const replaced = await runCli(["show", "troca", htmlPath, "--no-open"], context.env)

    expect(replaced.code).toBe(0)
    expect(existsSync(join(context.vis, "troca.json"))).toBe(false)
    expect(existsSync(join(context.vis, "troca.html"))).toBe(true)
  })

  test("showcase funciona offline sem erros e sem overflow horizontal", async () => {
    const context = homes()
    const examplePath = join(import.meta.dir, "../examples/arquitetura-herdr-vis.html")
    const checked = await runCli(["check", examplePath, "--width", "680"], context.env)
    const html = readFileSync(examplePath, "utf8")
    const results = await Promise.all(
      [680, 860, 1000].map((width) => checkHtml({ html, width, offline: true, appHome: context.app })),
    )

    expect(checked.code).toBe(0)
    for (const result of results) {
      expect(result.diagnostics.errors).toEqual([])
      expect(result.diagnostics.overflowX).toBe(0)
    }
  })
})
