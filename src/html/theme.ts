import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { HerdrThemeSnapshot } from "./types.ts"

const FALLBACK_COLORS: Record<string, string> = {
  background: "#111216",
  surface: "#181a20",
  canvas: "#14161b",
  chrome: "#14161b",
  raised: "#20232b",
  border: "#2a2e39",
  foreground: "#e6e7eb",
  muted: "#9ca3af",
  dim: "#6b7280",
  accent: "#60a5fa",
  accent_foreground: "#0b1020",
  done: "#4ade80",
  working: "#fbbf24",
  blocked: "#f87171",
}

const FALLBACK_THEME: HerdrThemeSnapshot = { dark: true, colors: FALLBACK_COLORS }

export function resolveAppHome(override?: string): string {
  return override ?? process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app")
}

export function visHtmlDataDir(appHome?: string): string {
  return join(resolveAppHome(appHome), "data", "vis-html")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function readHerdrTheme(appHome?: string): HerdrThemeSnapshot {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(visHtmlDataDir(appHome), "theme.json"), "utf8"))
    if (!isRecord(parsed) || typeof parsed.dark !== "boolean" || !isRecord(parsed.colors))
      return { ...FALLBACK_THEME, colors: { ...FALLBACK_COLORS } }
    const colors: Record<string, string> = { ...FALLBACK_COLORS }
    for (const [key, value] of Object.entries(parsed.colors)) {
      if (typeof value === "string" && value.trim()) colors[key] = value.trim()
    }
    return {
      dark: parsed.dark,
      colors,
      ...(typeof parsed.fontFamily === "string" ? { fontFamily: parsed.fontFamily } : {}),
      ...(typeof parsed.updatedAt === "string" ? { updatedAt: parsed.updatedAt } : {}),
    }
  } catch {
    return { ...FALLBACK_THEME, colors: { ...FALLBACK_COLORS } }
  }
}

const CORE_COLORS = [
  "background",
  "surface",
  "canvas",
  "chrome",
  "raised",
  "border",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "done",
  "working",
  "blocked",
] as const

export function themeKey(theme: HerdrThemeSnapshot): string {
  const input = JSON.stringify([theme.dark, ...CORE_COLORS.map((name) => theme.colors[name] ?? "")])
  return createHash("sha256").update(input).digest("hex").slice(0, 12)
}

function decodeEntities(text: string): string {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|#39|nbsp);/gi, (entity, token: string) => {
    const normalized = token.toLowerCase()
    if (normalized === "amp") return "&"
    if (normalized === "lt") return "<"
    if (normalized === "gt") return ">"
    if (normalized === "quot") return '"'
    if (normalized === "apos" || normalized === "#39") return "'"
    if (normalized === "nbsp") return "\u00a0"
    const numeric = normalized.startsWith("#x")
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10)
    try {
      return Number.isFinite(numeric) && numeric >= 0 && numeric <= 0x10ffff ? String.fromCodePoint(numeric) : entity
    } catch {
      return entity
    }
  })
}

function textFromHtml(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
}

export function extractHtmlTitle(html: string, fallback: string): string {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]
  if (title) {
    const text = textFromHtml(title)
    if (text) return text
  }
  const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1]
  if (heading) {
    const text = textFromHtml(heading)
    if (text) return text
  }
  return fallback
}

function safeCssValue(value: string | undefined, fallback: string): string {
  if (!value || !/^[\da-z#(),.%/\s+-]+$/i.test(value.trim())) return fallback
  return value.trim()
}

function makeThemeStyle(theme: HerdrThemeSnapshot): string {
  const colors = theme.colors
  const fallbackFont = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const requestedFont = theme.fontFamily?.trim() ?? fallbackFont
  const font = /^[a-z\d ,_"'-]+$/i.test(requestedFont) ? requestedFont : fallbackFont
  const values: Record<string, string> = {
    "--herdr-bg": safeCssValue(colors.background, FALLBACK_COLORS.background),
    "--herdr-surface": safeCssValue(colors.surface, FALLBACK_COLORS.surface),
    "--herdr-canvas": safeCssValue(colors.canvas, FALLBACK_COLORS.canvas),
    "--herdr-raised": safeCssValue(colors.raised, FALLBACK_COLORS.raised),
    "--herdr-border": safeCssValue(colors.border, FALLBACK_COLORS.border),
    "--herdr-fg": safeCssValue(colors.foreground, FALLBACK_COLORS.foreground),
    "--herdr-muted": safeCssValue(colors.muted, FALLBACK_COLORS.muted),
    "--herdr-dim": safeCssValue(colors.dim, FALLBACK_COLORS.dim),
    "--herdr-accent": safeCssValue(colors.accent, FALLBACK_COLORS.accent),
    "--herdr-accent-fg": safeCssValue(colors.accent_foreground, FALLBACK_COLORS.accent_foreground),
    "--herdr-good": safeCssValue(colors.done, FALLBACK_COLORS.done),
    "--herdr-warn": safeCssValue(colors.working, FALLBACK_COLORS.working),
    "--herdr-bad": safeCssValue(colors.blocked, FALLBACK_COLORS.blocked),
    "--herdr-font": font,
    "--bg": "var(--herdr-bg)",
    "--surface": "var(--herdr-surface)",
    "--border": "var(--herdr-border)",
    "--fg": "var(--herdr-fg)",
    "--muted": "var(--herdr-muted)",
    "--accent": "var(--herdr-accent)",
  }
  const properties = Object.entries(values)
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n  ")
  return `<style data-herdr-vis-theme>:where(:root) {\n  ${properties}\n  color-scheme: ${theme.dark ? "dark" : "light"};\n}\n:where(html, body) { background: var(--herdr-bg); color: var(--herdr-fg); margin: 0; padding: 20px; font-family: var(--herdr-font); overflow-wrap: break-word; }\n:where(*, *::before, *::after) { box-sizing: border-box; }\n:where(code, pre, kbd, samp) { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }</style>`
}

function makeGuard(forPopout: boolean): string {
  const linkCondition = forPopout ? "if(link && /^https?:/i.test(link.href))" : "if(link)"
  return `<script data-herdr-vis-guard>(()=>{window.open=()=>null;document.addEventListener("click",event=>{const target=event.target;const link=target instanceof Element?target.closest("a[href]"):null;${linkCondition}{event.preventDefault();event.stopImmediatePropagation()}},true)})()</script>`
}

function preparedHead(theme: HerdrThemeSnapshot, forPopout: boolean): string {
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">${makeThemeStyle(theme)}${makeGuard(forPopout)}`
}

export function prepareHtmlDocument(
  rawHtml: string,
  theme: HerdrThemeSnapshot,
  options: { forPopout?: boolean } = {},
): string {
  const base = rawHtml
    .replace(/<style\b[^>]*data-herdr-vis-theme[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<script\b[^>]*data-herdr-vis-guard[^>]*>[\s\S]*?<\/script\s*>/gi, "")
  const injection = preparedHead(theme, options.forPopout ?? false)
  if (!/<html\b/i.test(base)) {
    return `<!doctype html><html><head>${injection}</head><body>${base}</body></html>`
  }

  let document = base
  if (!/<head\b/i.test(document)) document = document.replace(/<html\b[^>]*>/i, (open) => `${open}<head></head>`)
  document = document.replace(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i, (head) => {
    const cleaned = head
      .replace(/<meta\b[^>]*charset\s*=\s*["']?[^"'\s/>]+[^>]*>/gi, "")
      .replace(/<meta\b(?=[^>]*\bname\s*=\s*["']?viewport\b)[^>]*>/gi, "")
    return cleaned.replace(/(<head\b[^>]*>)/i, `$1${injection}`)
  })
  if (!/<head\b[^>]*>[\s\S]*data-herdr-vis-theme/i.test(document)) {
    document = document.replace(/<head\b[^>]*>/i, (open) => `${open}${injection}`)
  }
  return document
}
