import * as fs from "fs/promises";
import { View, div, image } from "gpui-kit";
import { Editor, EditorState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { fingerprintFromText, stableSnapshot, themeKey } from "./theme.js";
import {
  appHome,
  checking,
  exec,
  home,
  nextCommand,
  notify,
  props,
  readTextFile,
  run,
  settings,
  theme,
  watchFolder,
  writeTextFile,
} from "herdr";

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MIN_WIDTH = 320;
const MAX_WIDTH = 2400;
const HORIZONTAL_PADDING = 32;
function validId(value) {
  return typeof value === "string" && ID_PATTERN.test(value) && value !== "." && value !== "..";
}

function parentPath(path) {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
}

function diagnosticMessage(item) {
  if (typeof item === "string") return item;
  if (item && typeof item.message === "string") return item.message;
  if (item && typeof item.error === "string") return item.error;
  try {
    return JSON.stringify(item);
  } catch {
    return String(item);
  }
}

function diagnosticCount(diagnostics) {
  if (!diagnostics) return 0;
  const count = [
    diagnostics.errors,
    diagnostics.warnings,
    diagnostics.blockedRequests,
    diagnostics.failedRequests,
  ].reduce((total, items) => total + (Array.isArray(items) ? items.length : 0), 0);
  return count + (Number(diagnostics.overflowX) > 0 ? 1 : 0);
}

function safeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export default class HtmlArtifact extends View {
  init(initialProps, cx) {
    const currentProps = props() ?? initialProps ?? {};
    this.id = validId(currentProps.id) ? currentProps.id : null;
    this.paneTitle = typeof currentProps.paneTitle === "string" ? currentProps.paneTitle : "";
    this.artifactsRoot = `${appHome()}/data/vis-html`;
    this.artifactDir = this.id ? `${this.artifactsRoot}/${this.id}` : null;
    this.statePath = this.artifactDir ? `${this.artifactDir}/state.json` : null;
    this.themePath = `${this.artifactsRoot}/theme.json`;
    this.state = null;
    this.manifest = null;
    this.stateLoadVersion = 0;
    this.error = null;
    this.codeError = null;
    this.loading = Boolean(this.id);
    this.rendering = false;
    this.mode = "visual";
    this.zoom = 1;
    this.layoutWidth = null;
    this.showDiagnostics = false;
    this.closed = false;
    this.scroll = ScrollHandle.new();
    this.focusHandle = cx.focus_handle();
    this.watchHandles = new Set();
    this.stateWatchGeneration = 0;
    this.sourceWatchGeneration = 0;
    this.sourcePath = null;
    this.sourceWatchDir = null;
    this.sourceWatchPending = null;
    this.sourceText = null;
    this.sourceLoadVersion = 0;
    this.editorState = null;
    this.retiredEditorStates = new Set();
    this.requestedWidth = null;
    this.resizeVersion = 0;
    this.sourceVersion = 0;
    this.themeVersion = 0;
    this.themeSyncing = false;
    this.pendingTheme = null;
    this.lastThemeFingerprint = null;
    this.lastThemeRenderFingerprint = null;
    this.themeRenderPending = false;
    if (checking()) return;
    if (!this.id) return;

    this.startStateWatch(cx);
    cx.spawn(async (cx) => {
      await this.loadState(cx);
      if (!this.state && !this.manifest) this.requestRender(this.targetWidth(), cx);
    });
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const command = await nextCommand();
        if (command === "focus") this.focusHandle.focus();
      }
    });
  }

  targetWidth() {
    return clamp(Math.round(this.layoutWidth ?? this.state?.width ?? 720), MIN_WIDTH, MAX_WIDTH);
  }

  themeSnapshot() {
    const currentSettings = settings();
    const snapshot = {
      dark: currentSettings.dark === true,
      colors: theme(),
    };
    if (typeof currentSettings.font_family === "string") snapshot.fontFamily = currentSettings.font_family;
    return snapshot;
  }

  syncTheme(cx) {
    if (!this.id || checking() || this.closed) return;
    const snapshot = this.themeSnapshot();
    const fingerprint = stableSnapshot(snapshot);
    if (fingerprint === this.lastThemeFingerprint || fingerprint === this.pendingTheme?.fingerprint) {
      this.ensureThemeRender(fingerprint, cx);
      return;
    }

    this.pendingTheme = { snapshot, fingerprint };
    if (this.themeSyncing) return;
    this.themeSyncing = true;
    const version = ++this.themeVersion;
    cx.spawn(async (cx) => {
      while (this.pendingTheme && !this.closed) {
        const next = this.pendingTheme;
        this.pendingTheme = null;
        try {
          await fs.mkdir(this.artifactsRoot, { recursive: true });
          let existing = await readTextFile(this.themePath);
          if (fingerprintFromText(existing) !== next.fingerprint) {
            const contents = `${JSON.stringify({ ...next.snapshot, updatedAt: new Date().toISOString() }, null, 2)}\n`;
            try {
              await writeTextFile(this.themePath, contents, existing);
            } catch {
              existing = await readTextFile(this.themePath);
              if (fingerprintFromText(existing) !== next.fingerprint) {
                await writeTextFile(this.themePath, contents, existing);
              }
            }
          }
          this.lastThemeFingerprint = next.fingerprint;
          this.themeError = null;
          if (this.editorState && this.sourceText !== null) this.replaceEditor(this.sourceText, true, cx);
          this.ensureThemeRender(next.fingerprint, cx);
        } catch (error) {
          if (version === this.themeVersion) this.themeError = safeError(error);
        }
      }
      this.themeSyncing = false;
      cx.notify();
      if (this.pendingTheme && !this.closed) this.syncTheme(cx);
    });
  }

  ensureThemeRender(fingerprint, cx) {
    if (!this.id || !this.state || checking() || this.closed) return;
    if (this.lastThemeFingerprint !== fingerprint) return;
    const currentThemeKey = themeKey(this.themeSnapshot());
    if (this.state.themeKey === currentThemeKey) return;
    if (this.lastThemeRenderFingerprint === fingerprint || this.themeRenderPending) return;
    this.themeRenderPending = true;
    cx.timer.after(160, (cx) => {
      this.themeRenderPending = false;
      if (this.closed || !this.id) return;
      const currentSnapshot = this.themeSnapshot();
      const currentFingerprint = stableSnapshot(currentSnapshot);
      if (currentFingerprint !== fingerprint || this.state?.themeKey === themeKey(currentSnapshot)) return;
      this.lastThemeRenderFingerprint = fingerprint;
      this.requestRender(this.targetWidth(), cx);
    });
  }

  startStateWatch(cx) {
    if (!this.id || checking()) return;
    const generation = ++this.stateWatchGeneration;
    cx.spawn(async (cx) => {
      while (!this.closed && generation === this.stateWatchGeneration) {
        let root = this.artifactDir;
        try {
          await fs.access(root);
        } catch {
          root = this.artifactsRoot;
        }

        try {
          const pending = watchFolder(root);
          this.watchHandles.add(pending);
          const paths = await pending;
          this.watchHandles.delete(pending);
          if (this.closed || generation !== this.stateWatchGeneration || !paths.length) continue;
          const relevant = paths.some((path) =>
            path === root || path === this.artifactDir || path === this.statePath || path.startsWith(`${this.artifactDir}/`),
          );
          if (relevant) await this.loadState(cx);
        } catch {
          await cx.sleep(800);
        }
      }
    });
  }

  syncSourceWatch(sourcePath, cx) {
    const safeSource = typeof sourcePath === "string" ? sourcePath : null;
    const homePath = home().replace(/\/$/, "");
    const safe = safeSource
      && safeSource.startsWith(`${homePath}/`)
      && safeSource.endsWith(".html")
      && !safeSource.split(/[\\/]/).includes("..");
    const nextPath = safe ? safeSource : null;
    if (nextPath === this.sourcePath) return;

    this.sourceLoadVersion += 1;
    this.sourcePath = nextPath;
    this.sourceWatchGeneration += 1;
    const generation = this.sourceWatchGeneration;
    this.sourceWatchPending?.cancel();
    this.sourceWatchPending = null;
    this.sourceWatchDir = nextPath ? parentPath(nextPath) : null;
    if (!this.sourceWatchDir) {
      this.sourceText = null;
      this.codeError = "O caminho do arquivo HTML não está disponível.";
      if (this.editorState) this.editorState.set_value("");
      return;
    }
    if (this.mode === "code") this.loadSource(cx);

    cx.spawn(async (cx) => {
      while (!this.closed && generation === this.sourceWatchGeneration) {
        try {
          const pending = watchFolder(this.sourceWatchDir);
          this.sourceWatchPending = pending;
          this.watchHandles.add(pending);
          const paths = await pending;
          this.watchHandles.delete(pending);
          if (this.sourceWatchPending === pending) this.sourceWatchPending = null;
          if (this.closed || generation !== this.sourceWatchGeneration || !paths.length) continue;
          const changed = paths.some((path) =>
            path === this.sourceWatchDir || path === this.sourcePath || path.startsWith(`${this.sourcePath}/`),
          );
          if (changed) this.scheduleSourceReload(cx);
        } catch {
          await cx.sleep(1200);
        }
      }
    });
  }

  scheduleSourceReload(cx) {
    const version = ++this.sourceVersion;
    cx.timer.after(180, (cx) => {
      if (this.closed || version !== this.sourceVersion) return;
      if (this.mode === "code") this.loadSource(cx);
      this.requestRender(this.targetWidth(), cx);
    });
  }

  async loadState(cx) {
    if (!this.statePath || this.closed) return;
    const version = ++this.stateLoadVersion;
    try {
      const contents = await readTextFile(this.statePath);
      if (this.closed || version !== this.stateLoadVersion) return;
      if (contents === null) {
        this.loading = !this.state;
        cx.notify();
        return;
      }

      const manifest = JSON.parse(contents);
      if (
        !manifest
        || manifest.id !== this.id
        || !Number.isFinite(manifest.rev)
        || !Number.isFinite(manifest.width)
        || manifest.width <= 0
        || !Array.isArray(manifest.tiles)
      ) {
        throw new Error("O manifesto do artefato está inválido.");
      }
      for (const tile of manifest.tiles) {
        if (
          !tile
          || typeof tile.path !== "string"
          || !tile.path.startsWith(`data/vis-html/${this.id}/`)
          || tile.path.split("/").includes("..")
          || !Number.isFinite(tile.width)
          || !Number.isFinite(tile.height)
          || tile.width <= 0
          || tile.height <= 0
        ) {
          throw new Error("O manifesto contém uma imagem inválida.");
        }
      }

      this.manifest = manifest;
      this.syncSourceWatch(manifest.sourcePath, cx);
      if (manifest.status === "error" || manifest.error) {
        this.error = typeof manifest.error === "string" ? manifest.error : diagnosticMessage(manifest.error);
      } else if (manifest.status === "ready") {
        const previousRevision = this.state?.rev;
        this.state = manifest;
        if (manifest.rev !== previousRevision) {
          this.error = null;
          // GPUI decodifica PNGs novos de forma assíncrona; garante repintura sem exigir interação.
          cx.timer.after(120, (cx) => {
            if (!this.closed) cx.notify();
          });
          cx.timer.after(360, (cx) => {
            if (!this.closed) cx.notify();
          });
        }
      }
      this.loading = false;
      this.ensureThemeRender(stableSnapshot(this.themeSnapshot()), cx);
      cx.notify();
    } catch (error) {
      if (this.closed || version !== this.stateLoadVersion) return;
      this.loading = false;
      this.error = `Não foi possível ler o artefato: ${safeError(error)}`;
      cx.notify();
    }
  }

  loadSource(cx) {
    if (!this.sourcePath || this.closed) {
      this.codeError = "O caminho do arquivo HTML não está disponível.";
      cx.notify();
      return;
    }
    const sourcePath = this.sourcePath;
    const version = ++this.sourceLoadVersion;
    cx.spawn(async (cx) => {
      try {
        const contents = await readTextFile(sourcePath);
        if (this.closed || sourcePath !== this.sourcePath || version !== this.sourceLoadVersion) return;
        if (contents === null) throw new Error("O arquivo HTML não foi encontrado.");
        this.sourceText = contents;
        this.codeError = null;
        if (this.mode === "code" || this.editorState) this.replaceEditor(contents);
      } catch (error) {
        if (!this.closed && sourcePath === this.sourcePath && version === this.sourceLoadVersion) {
          this.codeError = safeError(error);
        }
      }
      cx.notify();
    });
  }

  replaceEditor(value, refreshTheme = false, cx) {
    if (this.editorState && !refreshTheme) {
      this.editorState.set_value(value);
      return;
    }
    const previous = this.editorState;
    const t = theme();
    const currentSettings = settings();
    this.editorState = EditorState.new({
      language: "html",
      value,
      readonly: true,
      font_family: typeof currentSettings.font_family === "string" ? currentSettings.font_family : undefined,
      syntax: {
        keyword: t.ansi5,
        string: t.ansi2,
        comment: t.dim,
        function: t.ansi4,
        type: t.ansi3,
        number: t.ansi1,
        constant: t.ansi6,
      },
    });
    if (previous) {
      this.retiredEditorStates.add(previous);
      cx.timer.after(80, () => {
        this.retiredEditorStates.delete(previous);
        previous.release();
      });
    }
  }

  resize(size, cx) {
    const appZoom = Number(settings().zoom);
    const zoom = appZoom > 0 ? appZoom : 1;
    const width = clamp(Math.floor(size.width / zoom) - HORIZONTAL_PADDING, MIN_WIDTH, MAX_WIDTH);
    this.layoutWidth = width;
    if (!this.id || checking()) return;
    if (this.state && Math.abs(width - this.state.width) < 20) return;

    const version = ++this.resizeVersion;
    cx.timer.after(280, (cx) => {
      if (this.closed || version !== this.resizeVersion) return;
      if (this.state && Math.abs(width - this.state.width) < 20) return;
      this.requestRender(width, cx);
    });
  }

  requestRender(width, cx) {
    if (!this.id || checking() || this.closed) return;
    const target = clamp(Math.round(Number(width) || this.targetWidth()), MIN_WIDTH, MAX_WIDTH);
    this.requestedWidth = target;
    if (this.rendering) return;

    this.rendering = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let runs = 0;
      while (this.requestedWidth !== null && runs < 2 && !this.closed) {
        const currentWidth = this.requestedWidth;
        this.requestedWidth = null;
        this.error = null;
        try {
          const result = await exec(
            "herdr-vis",
            ["_render-html", this.id, "--width", String(currentWidth)],
            { timeout: 30000 },
          );
          if (result.code !== 0) throw new Error(result.stderr || `herdr-vis terminou com código ${result.code}.`);
          await this.loadState(cx);
        } catch (error) {
          this.error = `Falha ao renderizar o HTML: ${safeError(error)}`;
          await this.loadState(cx);
        }
        runs += 1;
      }
      this.rendering = false;
      cx.notify();
      if (this.requestedWidth !== null && !this.closed) {
        const latestWidth = this.requestedWidth;
        this.requestedWidth = null;
        this.requestRender(latestWidth, cx);
      }
    });
  }

  toggleMode(mode, cx) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === "code") this.loadSource(cx);
    cx.notify();
  }

  adjustZoom(amount, cx) {
    this.zoom = clamp(Math.round((this.zoom + amount) * 100) / 100, 0.5, 3);
    cx.notify();
  }

  resetZoom(cx) {
    this.zoom = 1;
    cx.notify();
  }

  reload(cx) {
    this.requestRender(this.targetWidth(), cx);
  }

  copyImage(cx) {
    const tile = this.state?.tiles?.[0];
    if (!tile || !tile.path.startsWith(`data/vis-html/${this.id}/`)) {
      this.error = "Ainda não há uma imagem para copiar.";
      cx.notify();
      return;
    }
    const absolutePath = `${appHome()}/${tile.path}`;
    cx.spawn(async (cx) => {
      try {
        let result;
        try {
          result = await exec("sh", ["-c", 'wl-copy --type image/png < "$1"', "herdr-vis", absolutePath], { timeout: 10000 });
        } catch {
          result = { code: 1, stderr: "wl-copy indisponível" };
        }
        if (result.code !== 0) {
          result = await exec(
            "sh",
            ["-c", 'xclip -selection clipboard -t image/png -i < "$1"', "herdr-vis", absolutePath],
            { timeout: 10000 },
          );
        }
        if (result.code !== 0) throw new Error(result.stderr || "Não foi possível copiar a imagem.");
        notify({ title: "Imagem copiada", level: "success", timeout: 1800 });
      } catch (error) {
        this.error = `Falha ao copiar a imagem: ${safeError(error)}`;
        notify({ title: "Falha ao copiar imagem", body: safeError(error), level: "error", timeout: 3000 });
      }
      cx.notify();
    });
  }

  openPopout(cx) {
    if (!this.id) return;
    cx.spawn(async (cx) => {
      try {
        const result = await exec("herdr-vis", ["popout", this.id], { timeout: 10000 });
        if (result.code !== 0) throw new Error(result.stderr || `herdr-vis terminou com código ${result.code}.`);
      } catch (error) {
        this.error = `Falha ao abrir o popout: ${safeError(error)}`;
        notify({ title: "Falha ao abrir popout", body: safeError(error), level: "error", timeout: 3000 });
      }
      cx.notify();
    });
  }

  closePane() {
    run("pane.close", {});
  }

  handleKey(event, cx) {
    const key = String(event.key ?? "").toLowerCase();
    const chord = String(event.keystroke ?? "").toLowerCase();
    const value = key || chord;
    if (value === "r") this.reload(cx);
    else if (value === "c") this.toggleMode(this.mode === "visual" ? "code" : "visual", cx);
    else if (value === "o") this.openPopout(cx);
    else if (value === "+" || value === "=" || chord === "shift-=") this.adjustZoom(0.1, cx);
    else if (value === "-") this.adjustZoom(-0.1, cx);
    else if (value === "0") this.resetZoom(cx);
    else if (value === "d") {
      this.showDiagnostics = !this.showDiagnostics;
      cx.notify();
    } else if (value === "q" || value === "escape") this.closePane();
  }

  toolbarButton(label, id, action, t, selected = false) {
    return h_flex()
      .id(id)
      .h(24)
      .px(7)
      .items_center()
      .rounded(5)
      .cursor_pointer()
      .text_size(11)
      .text_color(selected ? t.foreground : t.muted)
      .when(selected, (el) => el.bg(t.selected))
      .hover((el) => el.bg(t.hover))
      .on_click((_event, cx) => action(cx))
      .child(label);
  }

  diagnosticsRows(diagnostics, t) {
    if (!diagnostics) return [];
    const rows = [];
    const fontFamily = typeof settings().font_family === "string" ? settings().font_family : "monospace";
    const groups = [
      ["Erro JS", diagnostics.errors, t.blocked],
      ["Aviso", diagnostics.warnings, t.working],
      ["Requisição bloqueada", diagnostics.blockedRequests, t.dim],
      ["Falha de requisição", diagnostics.failedRequests, t.blocked],
    ];
    for (const [label, items, color] of groups) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        rows.push(
          h_flex()
            .gap(8)
            .items_center()
            .text_color(color)
            .text_size(11)
            .font_family(fontFamily)
            .child(div().flex_none().child(label))
            .child(div().min_w(0).truncate().child(diagnosticMessage(item))),
        );
      }
    }
    if (Number(diagnostics.overflowX) > 0) {
      rows.push(
        h_flex()
          .gap(8)
          .text_color(t.working)
          .text_size(11)
          .font_family(fontFamily)
          .child("Overflow horizontal")
          .child(`${Math.round(Number(diagnostics.overflowX))} px`),
      );
    }
    return rows;
  }

  render(cx) {
    this.syncTheme(cx);
    const t = theme();
    const currentState = this.state;
    const diagnostics = this.manifest?.diagnostics ?? currentState?.diagnostics;
    const count = diagnosticCount(diagnostics);
    const busy = this.rendering || this.manifest?.status === "rendering";
    const title = currentState?.title || this.id || this.paneTitle || "Artefato HTML";
    const root = v_flex()
      .id("vis-html-root")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .bg(t.surface)
      .text_color(t.foreground)
      .text_size(13)
      .track_focus(this.focusHandle)
      .on_key_down((event, cx) => this.handleKey(event, cx))
      .on_size_change((size, cx) => this.resize(size, cx));

    const headerLeft = h_flex()
      .min_w(0)
      .flex_1()
      .gap(7)
      .items_center()
      .child(
        h_flex()
          .h(19)
          .px(6)
          .items_center()
          .rounded(4)
          .bg(t.raised)
          .text_size(10)
          .font_semibold()
          .text_color(t.accent)
          .child("HTML"),
      )
      .child(div().min_w(0).truncate().font_medium().child(title))
      .when(busy, (el) => el.child(div().text_size(11).text_color(t.working).child("●")))
      .when(count > 0, (el) =>
        el.child(
          h_flex()
            .id("vis-html-diagnostics-toggle")
            .h(20)
            .px(6)
            .items_center()
            .rounded(5)
            .cursor_pointer()
            .hover((item) => item.bg(t.hover))
            .text_size(10)
            .text_color(t.working)
            .on_click((_event, cx) => {
              this.showDiagnostics = !this.showDiagnostics;
              cx.notify();
            })
            .child(`${count} diagnóstico${count === 1 ? "" : "s"}`),
        ),
      );

    const visualControls = h_flex()
      .gap(3)
      .items_center()
      .when(this.mode === "visual", (el) =>
        el.child(this.toolbarButton("−", "vis-html-zoom-out", (cx) => this.adjustZoom(-0.1, cx), t))
          .child(this.toolbarButton(`${Math.round(this.zoom * 100)}%`, "vis-html-zoom-reset", (cx) => this.resetZoom(cx), t, this.zoom !== 1))
          .child(this.toolbarButton("+", "vis-html-zoom-in", (cx) => this.adjustZoom(0.1, cx), t)),
      )
      .child(this.toolbarButton("Copiar", "vis-html-copy", (cx) => this.copyImage(cx), t))
      .child(this.toolbarButton("Recarregar", "vis-html-reload", (cx) => this.reload(cx), t))
      .child(this.toolbarButton("Popout", "vis-html-popout", (cx) => this.openPopout(cx), t));

    const modeToggle = h_flex()
      .p(2)
      .gap(1)
      .rounded(6)
      .bg(t.raised)
      .items_center()
      .child(this.toolbarButton("Visual", "vis-html-mode-visual", (cx) => this.toggleMode("visual", cx), t, this.mode === "visual"))
      .child(this.toolbarButton("Código", "vis-html-mode-code", (cx) => this.toggleMode("code", cx), t, this.mode === "code"));

    root.child(
      h_flex()
        .h(34)
        .flex_none()
        .px(8)
        .gap(8)
        .items_center()
        .justify_between()
        .bg(t.chrome)
        .border_b(1)
        .border_color(t.border)
        .child(headerLeft)
        .child(modeToggle)
        .child(visualControls),
    );

    if (this.showDiagnostics && count > 0) {
      root.child(
        v_flex()
          .flex_none()
          .max_h(180)
          .overflow_y_scrollbar()
          .gap(4)
          .p(8)
          .bg(t.background)
          .border_b(1)
          .border_color(t.border)
          .children(this.diagnosticsRows(diagnostics, t)),
      );
    }

    if (this.error || this.themeError || (this.mode === "code" && this.editorState && this.codeError)) {
      root.child(
        div()
          .flex_none()
          .px(10)
          .py(6)
          .bg(t.blocked)
          .text_color(t.foreground)
          .text_size(11)
          .child(
            this.error
              || (this.mode === "code" && this.editorState && this.codeError)
              || `Falha ao atualizar o tema: ${this.themeError}`,
          ),
      );
    }

    if (this.mode === "code") {
      root.child(
        this.editorState
          ? Editor.new(this.editorState).flex_1().min_h(0).bg(t.surface).text_color(t.foreground)
          : v_flex()
              .flex_1()
              .min_h(0)
              .items_center()
              .justify_center()
              .gap(6)
              .text_color(t.dim)
              .child(this.codeError || "Carregando o código HTML…"),
      );
      return root;
    }

    if (!currentState) {
      root.child(
        v_flex()
          .flex_1()
          .min_h(0)
          .items_center()
          .justify_center()
          .gap(6)
          .text_color(t.dim)
          .child(
            this.id
              ? this.loading || busy
                ? "Renderizando artefato HTML…"
                : "Artefato HTML sem renderização."
              : "Abra um artefato HTML para visualizar.",
          ),
      );
      return root;
    }

    const visual = v_flex()
      .id("vis-html-tiles")
      .flex_1()
      .min_h(0)
      .gap(0)
      .track_scroll(this.scroll)
      .p(16)
      .children(
        currentState.tiles.map((tile, index) =>
          image(tile.path)
            .id(`vis-html-tile-${currentState.rev}-${index}`)
            .flex_none()
            .w(Math.round(tile.width * this.zoom))
            .h(Math.round(tile.height * this.zoom)),
        ),
      );
    root.child(this.zoom > 1 ? visual.overflow_scrollbar() : visual.overflow_y_scrollbar());
    return root;
  }

  async close(_cx) {
    this.closed = true;
    this.stateWatchGeneration += 1;
    this.sourceWatchGeneration += 1;
    for (const pending of this.watchHandles) pending.cancel();
    this.watchHandles.clear();
    this.sourceWatchPending?.cancel();
    this.editorState?.release();
    this.editorState = null;
    for (const state of this.retiredEditorStates) state.release();
    this.retiredEditorStates.clear();
    this.scroll?.release();
    this.focusHandle?.release();
  }
}
