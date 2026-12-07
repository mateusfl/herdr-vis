export interface HerdrThemeSnapshot {
  dark: boolean
  colors: Record<string, string>
  fontFamily?: string
  updatedAt?: string
}

export interface HtmlTile {
  path: string
  absPath: string
  width: number
  height: number
}

export interface HtmlDiagnostics {
  errors: string[]
  warnings: string[]
  blockedRequests: string[]
  failedRequests: string[]
  overflowX: number
}

export interface HtmlRenderState {
  id: string
  title: string
  sourcePath: string
  rev: number
  renderedAt: string
  width: number
  height: number
  scale: number
  themeDark: boolean
  themeKey: string
  tiles: Array<{ path: string; width: number; height: number }>
  diagnostics: HtmlDiagnostics
  status: "ready" | "error"
  error?: string
}

export interface RenderHtmlOptions {
  id: string
  html: string
  sourcePath: string
  width?: number
  scale?: number
  offline?: boolean
  timeoutMs?: number
  appHome?: string
  maxTileHeight?: number
}

export interface RenderHtmlResult {
  state: HtmlRenderState
  statePath: string
  tilePaths: string[]
}

export interface SnapshotHtmlOptions {
  html: string
  width?: number
  scale?: number
  offline?: boolean
  timeoutMs?: number
  outPath: string
  appHome?: string
}

export interface SnapshotHtmlResult {
  outPath: string
  width: number
  height: number
  title: string
  diagnostics: HtmlDiagnostics
}
