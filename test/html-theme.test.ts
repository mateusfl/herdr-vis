import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  extractHtmlTitle,
  prepareHtmlDocument,
  readHerdrTheme,
  resolveAppHome,
  themeKey,
  visHtmlDataDir,
} from "../src/html/theme.ts"
import type { HerdrThemeSnapshot } from "../src/html/types.ts"

const temporaryHomes: string[] = []

function temporaryHome(): string {
  const path = mkdtempSync(join(tmpdir(), "herdr-vis-theme-test-"))
  temporaryHomes.push(path)
  return path
}

afterEach(() => {
  for (const path of temporaryHomes.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe("Herdr theme", () => {
  test("resolves its data directory and falls back to the built-in dark palette", () => {
    const home = temporaryHome()
    expect(resolveAppHome(home)).toBe(home)
    expect(visHtmlDataDir(home)).toBe(join(home, "data", "vis-html"))
    const theme = readHerdrTheme(home)
    expect(theme.dark).toBe(true)
    expect(theme.colors.background).toBe("#111216")
    expect(theme.colors.accent).toBe("#60a5fa")
  })

  test("reads a valid snapshot and derives a stable key from its core colors", () => {
    const home = temporaryHome()
    const directory = visHtmlDataDir(home)
    mkdirSync(directory, { recursive: true })
    writeFileSync(
      join(directory, "theme.json"),
      JSON.stringify({
        dark: false,
        colors: { background: "#ffffff", foreground: "#101010", accent: "#2563eb" },
        fontFamily: "Inter, sans-serif",
        updatedAt: "2026-12-07T00:00:00.000Z",
      }),
    )
    const theme = readHerdrTheme(home)
    expect(theme.dark).toBe(false)
    expect(theme.colors.background).toBe("#ffffff")
    expect(theme.colors.border).toBe("#2a2e39")
    expect(theme.fontFamily).toBe("Inter, sans-serif")
    expect(themeKey(theme)).toBe(themeKey({ ...theme, updatedAt: "later" }))
    expect(themeKey(theme)).not.toBe(themeKey({ ...theme, colors: { ...theme.colors, accent: "#000000" } }))
    expect(themeKey(theme)).not.toBe(themeKey({ ...theme, dark: true }))
  })

  test("extracts title or first heading and decodes basic entities", () => {
    expect(extractHtmlTitle("<title>Flow &amp; &lt;status&gt;</title><h1>Ignored</h1>", "fallback")).toBe(
      "Flow & <status>",
    )
    expect(extractHtmlTitle("<main><h1>Build &#x2713; <em>ready</em></h1></main>", "fallback")).toBe("Build ✓ ready")
    expect(extractHtmlTitle("<div>empty</div>", "fallback")).toBe("fallback")
  })

  test("prepares fragments and full documents with early low-specificity defaults", () => {
    const theme: HerdrThemeSnapshot = {
      dark: false,
      colors: { background: "#fafafa", foreground: "#202020", accent: "#0055aa" },
    }
    const fragment = prepareHtmlDocument(`<div class="chart">Hello</div><style>.chart { color: red }</style>`, theme)
    expect(fragment.startsWith("<!doctype html>")).toBe(true)
    expect(fragment).toContain('<meta charset="utf-8">')
    expect(fragment).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(fragment).toContain("--herdr-bg: #fafafa")
    expect(fragment).toContain("color-scheme: light")
    expect(fragment).toContain("data-herdr-vis-guard")
    expect(fragment.indexOf("data-herdr-vis-theme")).toBeLessThan(fragment.indexOf(".chart { color: red }"))

    const full = prepareHtmlDocument(
      `<!doctype html><html><head><meta charset="iso-8859-1"><title>Author</title><style>body{color:blue}</style></head><body></body></html>`,
      theme,
    )
    expect(full.match(/data-herdr-vis-theme/g)).toHaveLength(1)
    expect(full.match(/name="viewport"/g)).toHaveLength(1)
    expect(full).toContain('<meta charset="utf-8">')
    expect(full.indexOf("data-herdr-vis-theme")).toBeLessThan(full.indexOf("body{color:blue}"))
    expect(prepareHtmlDocument(full, theme).match(/data-herdr-vis-guard/g)).toHaveLength(1)
  })
})
