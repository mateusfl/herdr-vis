#!/usr/bin/env python3
import argparse
import signal
from urllib.parse import urlsplit


def build_parser():
    parser = argparse.ArgumentParser(description="Abre um artefato HTML numa janela WebKit isolada")
    parser.add_argument("--url", required=True, help="URL local do artefato")
    parser.add_argument("--title", default="herdr-vis", help="Título da janela")
    parser.add_argument("--width", type=int, default=960, help="Largura inicial da janela")
    parser.add_argument("--height", type=int, default=720, help="Altura inicial da janela")
    parser.add_argument("--dark", type=int, choices=(0, 1), default=1, help="Prefere o tema escuro")
    parser.add_argument("--offline", type=int, choices=(0, 1), default=0, help="O artefato está em modo offline")
    parser.add_argument("--devtools", action="store_true", help="Habilita as ferramentas de desenvolvimento")
    return parser


def is_artifact_url(uri, artifact_url):
    if uri == "about:blank" or uri.startswith("data:"):
        return True
    try:
        actual = urlsplit(uri)
        expected = urlsplit(artifact_url)
    except ValueError:
        return False
    return (actual.scheme, actual.netloc, actual.path, actual.query) == (
        expected.scheme,
        expected.netloc,
        expected.path,
        expected.query,
    )


def validate_artifact_url(parser, value):
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        parser.error("--url precisa ser um endereço HTTP local válido")
    if (
        parsed.scheme != "http"
        or parsed.hostname != "127.0.0.1"
        or port is None
        or not 1 <= port <= 65535
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or parsed.path.count("/") != 2
        or not parsed.path.startswith("/")
        or not parsed.path.endswith("/index.html")
        or len(parsed.path.split("/")[1]) != 24
        or any(char not in "0123456789abcdef" for char in parsed.path.split("/")[1])
    ):
        parser.error("--url precisa apontar para /<nonce>/index.html em 127.0.0.1")


def main():
    parser = build_parser()
    args = parser.parse_args()
    validate_artifact_url(parser, args.url)

    import gi

    gi.require_version("Gdk", "3.0")
    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import Gdk, GLib, Gtk, WebKit2

    Gtk.init([])
    dark = args.dark == 1
    gtk_settings = Gtk.Settings.get_default()
    if gtk_settings is not None:
        gtk_settings.set_property("gtk-application-prefer-dark-theme", dark)

    context = WebKit2.WebContext.new_ephemeral()
    window = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
    window.set_title(f"herdr-vis · {args.title}")
    window.set_default_size(max(args.width, 320), max(args.height, 240))

    background = Gdk.RGBA()
    background.parse("#1e1e1e" if dark else "#ffffff")
    window.override_background_color(Gtk.StateFlags.NORMAL, background)

    webview = WebKit2.WebView.new_with_context(context)
    webview.set_background_color(background)
    settings = webview.get_settings()
    settings.set_enable_developer_extras(args.devtools)
    settings.set_javascript_can_open_windows_automatically(False)

    def on_decide_policy(_view, decision, decision_type):
        if decision_type == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            action = decision.get_navigation_action()
            uri = action.get_request().get_uri()
            if is_artifact_url(uri, args.url):
                decision.use()
            else:
                decision.ignore()
            return True

        if decision_type == WebKit2.PolicyDecisionType.NEW_WINDOW_DECISION:
            decision.ignore()
            return True

        if decision_type == WebKit2.PolicyDecisionType.RESPONSE:
            response = decision.get_response()
            if decision.is_main_frame_main_resource() and not is_artifact_url(response.get_uri(), args.url):
                decision.ignore()
            elif not decision.is_mime_type_supported():
                decision.ignore()
            else:
                decision.use()
            return True

        return False

    webview.connect("decide-policy", on_decide_policy)
    webview.connect("create", lambda *_args: None)
    context.connect("download-started", lambda _context, download: download.cancel())
    window.connect("destroy", lambda *_args: Gtk.main_quit())

    def on_key_press(_window, event):
        key = Gdk.keyval_name(event.keyval) or ""
        control = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        if key == "Escape" or (control and key.lower() == "w"):
            window.close()
            return True
        if (control and key.lower() == "r") or key == "F5":
            webview.reload()
            return True
        if control and key in ("equal", "plus", "KP_Add"):
            webview.set_zoom_level(min(3.0, round(webview.get_zoom_level() + 0.1, 2)))
            return True
        if control and key in ("minus", "KP_Subtract"):
            webview.set_zoom_level(max(0.3, round(webview.get_zoom_level() - 0.1, 2)))
            return True
        if control and key in ("0", "KP_0"):
            webview.set_zoom_level(1.0)
            return True
        return False

    window.connect("key-press-event", on_key_press)
    window.add(webview)

    def close_from_signal(_signum, _frame):
        GLib.idle_add(window.close)

    signal.signal(signal.SIGINT, close_from_signal)
    signal.signal(signal.SIGTERM, close_from_signal)
    window.show_all()
    webview.load_uri(args.url)
    Gtk.main()


if __name__ == "__main__":
    main()
