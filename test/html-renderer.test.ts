import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkHtml, findChromium, renderHtmlArtifact, snapshotHtml } from "../src/html/renderer.ts"

const tempDirs: string[] = []

function temporaryHome(): string {
  const path = mkdtempSync(join(tmpdir(), "herdr-vis-html-test-"))
  tempDirs.push(path)
  return path
}

function pngSize(path: string): { width: number; height: number } {
  const png = readFileSync(path)
  expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  expect(png.subarray(12, 16).toString()).toBe("IHDR")
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

const chromiumTests = findChromium() ? describe : describe.skip

afterEach(() => {
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true })
})

chromiumTests("HTML renderer", () => {
  test("renders a document and SVG, increments revision, and removes old tiles", async () => {
    const appHome = temporaryHome()
    const html = `<!doctype html><html><head><title>SVG &amp; CSS</title><style>:root { --author-color: #e11d48 } body { color: var(--author-color) }</style></head><body><h1>Visualização</h1><svg width="160" height="80"><rect width="160" height="80" fill="var(--author-color)"/></svg></body></html>`
    const first = await renderHtmlArtifact({
      id: "simple",
      html,
      sourcePath: "/tmp/simple.html",
      width: 400,
      scale: 2,
      appHome,
    })
    expect(first.state.status).toBe("ready")
    expect(first.state.title).toBe("SVG & CSS")
    expect(first.state.rev).toBe(1)
    expect(first.statePath).toBe(join(appHome, "data", "vis-html", "simple", "state.json"))
    expect(first.tilePaths).toHaveLength(1)
    const firstTilePath = join(appHome, first.tilePaths[0] as string)
    const firstSize = pngSize(firstTilePath)
    expect(firstSize.width).toBe(first.state.width * first.state.scale)
    expect(firstSize.height).toBe((first.state.tiles[0]?.height ?? 0) * first.state.scale)
    const stored = JSON.parse(readFileSync(first.statePath, "utf8")) as typeof first.state
    expect(stored.themeKey).toBe(first.state.themeKey)

    const second = await renderHtmlArtifact({
      id: "simple",
      html,
      sourcePath: "/tmp/simple.html",
      width: 400,
      scale: 2,
      appHome,
    })
    expect(second.state.rev).toBe(2)
    expect(readdirSync(join(appHome, "data", "vis-html", "simple"))).toContain("tile-2-0.png")
    expect(readdirSync(join(appHome, "data", "vis-html", "simple"))).not.toContain("tile-1-0.png")
    expect(statSync(join(appHome, second.tilePaths[0] as string)).size).toBeGreaterThan(100)
  })

  test("splits tall documents into tiles whose logical heights cover the page", async () => {
    const appHome = temporaryHome()
    const html = `<title>Tall</title><div style="height: 2700px; background: linear-gradient(red, blue)">tall</div>`
    const result = await renderHtmlArtifact({
      id: "tall",
      html,
      sourcePath: "/tmp/tall.html",
      width: 320,
      scale: 2,
      maxTileHeight: 1000,
      appHome,
    })
    expect(result.state.status).toBe("ready")
    expect(result.state.height).toBeGreaterThan(2600)
    expect(result.state.tiles.length).toBeGreaterThan(1)
    expect(result.state.tiles.reduce((total, tile) => total + tile.height, 0)).toBe(result.state.height)
    expect(result.tilePaths).toHaveLength(result.state.tiles.length)
    for (let index = 0; index < result.tilePaths.length; index += 1) {
      const size = pngSize(join(appHome, result.tilePaths[index] as string))
      expect(size.width).toBe(640)
      expect(size.height).toBe((result.state.tiles[index]?.height ?? 0) * 2)
    }
  })

  test("reports console errors, exceptions, blocked requests, and horizontal overflow", async () => {
    const appHome = temporaryHome()
    const html = `<title>Diagnostics</title><style>.wide{width:1000px;height:30px}</style><div class="wide">wide</div><script>console.error("console marker")</script><script>throw new Error("exception marker")</script><script>fetch("http://127.0.0.1:9/secret").catch(()=>{})</script>`
    const result = await checkHtml({ html, width: 320, appHome })
    expect(result.title).toBe("Diagnostics")
    expect(result.diagnostics.errors.join("\n")).toContain("console marker")
    expect(result.diagnostics.errors.join("\n")).toContain("exception marker")
    expect(result.diagnostics.blockedRequests.join("\n")).toContain("127.0.0.1:9/secret")
    expect(result.diagnostics.failedRequests.join("\n")).not.toContain("127.0.0.1:9/secret")
    expect(result.diagnostics.overflowX).toBeGreaterThan(0)
  })

  test("writes a standalone PNG snapshot", async () => {
    const appHome = temporaryHome()
    const outPath = join(appHome, "snapshot.png")
    const result = await snapshotHtml({
      html: `<title>Snapshot</title><h1>Captured</h1>`,
      width: 360,
      outPath,
      appHome,
    })
    expect(result.outPath).toBe(outPath)
    expect(result.title).toBe("Snapshot")
    expect(result.height).toBeGreaterThanOrEqual(120)
    expect(pngSize(outPath).width).toBe(720)
  })
})
