"""Snippet bridge: parent-app side-panel → JupyterLab notebook cell.

Parent-side flow (components/workspace/tabs/jupyter/side-panel/...):
  1. The user pulls a dataset into a notebook artifact and expands the
     resulting card in the side panel. The "Run snippet in a cell"
     button opens a picker listing the notebooks currently open in
     JupyterLab (sourced from /api/sessions filtered to type=notebook).
  2. The user picks a target notebook. The parent posts a message to
     the iframe with shape:
       { ns: 'node',
         type: 'snippet.insertAndRun',
         target: { path: <ipynb path relative to notebook_dir> },
         code: <python source>,
         requestId: <uuid> }
     The targetOrigin on postMessage is the iframe's exact origin
     (no wildcards), and the iframe-side validates `event.origin`
     against the allowlist below as a defence-in-depth check.

Iframe-side (this module):
  3. JupyterLab is configured with `LabApp.expose_app_in_browser = True`
     by the wrapping jupyter_server_config.py (same toggle the theme
     bridge relies on), so `window.jupyterapp` is reachable from a
     page-level <script>.
  4. We monkey-patch `LabHandler.write` to inject a small inline
     <script> immediately before </body> on the lab page. The script:
       a) Validates `event.origin` against `window.__storelyAllowedOrigins`
          (populated at single-user start from `STORELY_SNIPPET_BRIDGE_ORIGINS`).
       b) Walks `app.shell.widgets('main')` to find the NotebookPanel
          whose `context.path` matches the target.
       c) Activates that tab, runs `notebook:insert-cell-below`,
          replaces the new cell's source with the snippet via
          `cell.model.sharedModel.setSource(...)`, then runs
          `notebook:run-cell`.

Why a server extension (and not a federated labextension):
  Same trade-off the theme bridge made — see its module docstring.
  A federated labextension would need a webpack/jlpm build at Docker
  build time. The injected script is small, dependency-free, and
  uses only public Lab commands, so a Python-side response wrapper
  is much cheaper to maintain.

Origin allowlist resolution:
  `STORELY_SNIPPET_BRIDGE_ORIGINS`, comma-separated. Set by the
  wrapping jupyter_server_config.py from the same `NEXT_PUBLIC_APP_URL`
  that drives `frame-ancestors` and the theme bridge's allowlist.
  Empty / unset → extension still loads cleanly and silently rejects
  every postMessage (defence against accidental "any origin" misconfig).
"""
from __future__ import annotations

import json
import os
from typing import Any


# ──────────────────────────────────────────────────────────────────────
# Inline bridge JS — kept tiny and dependency-free on purpose
# ──────────────────────────────────────────────────────────────────────
#
# Notes for the reader:
#   - IIFE + idempotency guard (`__storelySnippetBridge`) so multiple
#     injections (hot-reload, double-write race) are safe.
#   - `window.jupyterapp` appears AFTER scripts in <body> finish, so the
#     handler waits-and-retries on first message until it's defined.
#   - All notebook mutations go through public Lab commands (no private
#     APIs) so future Lab updates don't silently break the bridge.
_BRIDGE_JS = """
(function () {
  if (window.__storelySnippetBridge) return;
  window.__storelySnippetBridge = true;

  var ALLOWED = window.__storelyAllowedOrigins || [];

  function log(level, msg, extra) {
    if (!window.console) return;
    var fn = window.console[level] || window.console.log;
    if (extra !== undefined) fn.call(window.console, '[storely-snippet-bridge] ' + msg, extra);
    else fn.call(window.console, '[storely-snippet-bridge] ' + msg);
  }

  function findNotebookByPath(app, targetPath) {
    var widgets = app.shell.widgets('main');
    var step = widgets.next();
    while (step && !step.done) {
      var w = step.value;
      if (w && w.context && w.context.path === targetPath) return w;
      step = widgets.next();
    }
    return null;
  }

  function setCellSource(cell, code) {
    if (!cell || !cell.model) return false;
    // JupyterLab 4.x — collaborative-aware shared model.
    if (cell.model.sharedModel && typeof cell.model.sharedModel.setSource === 'function') {
      cell.model.sharedModel.setSource(code);
      return true;
    }
    // Fallback for older Lab versions.
    if (cell.model.value && typeof cell.model.value.text !== 'undefined') {
      cell.model.value.text = code;
      return true;
    }
    return false;
  }

  function reply(parentWindow, requestId, ok, error) {
    if (!parentWindow) return;
    try {
      parentWindow.postMessage({
        ns: 'node',
        type: 'snippet.insertAndRun:reply',
        requestId: requestId,
        ok: !!ok,
        error: error || null
      }, '*');
    } catch (err) { /* sandboxed parent — silently ignore */ }
  }

  function insertAndRun(target, code, requestId, parentWindow) {
    var attempts = 0;
    function tryRun() {
      attempts += 1;
      var app = window.jupyterapp;
      if (!app || !app.commands || typeof app.commands.execute !== 'function') {
        if (attempts < 50) return setTimeout(tryRun, 200);
        log('warn', 'window.jupyterapp never ready — message dropped');
        return reply(parentWindow, requestId, false, 'jupyterapp_not_ready');
      }

      var widget = findNotebookByPath(app, target.path);
      if (!widget) {
        log('warn', 'notebook not open: ' + target.path);
        return reply(parentWindow, requestId, false, 'notebook_not_open');
      }

      app.shell.activateById(widget.id);

      // Defer commands one tick so activateById finishes wiring focus
      // before `notebook:insert-cell-below` reads the active cell.
      setTimeout(function () {
        Promise.resolve()
          .then(function () { return app.commands.execute('notebook:insert-cell-below'); })
          .then(function () {
            var notebook = widget.content;
            var newCell = notebook && notebook.activeCell;
            if (!setCellSource(newCell, code)) {
              throw new Error('cell_source_unsupported');
            }
            return app.commands.execute('notebook:run-cell');
          })
          .then(function () { reply(parentWindow, requestId, true); })
          .catch(function (err) {
            log('error', 'insert+run failed:', err);
            reply(parentWindow, requestId, false, (err && err.message) || 'unknown');
          });
      }, 30);
    }
    tryRun();
  }

  window.addEventListener('message', function (event) {
    if (ALLOWED.indexOf(event.origin) === -1) return;
    var data = event.data;
    if (!data || data.ns !== 'node' || data.type !== 'snippet.insertAndRun') return;
    if (!data.target || typeof data.target.path !== 'string') return;
    if (typeof data.code !== 'string') return;
    insertAndRun(data.target, data.code, data.requestId, event.source);
  });

  // Tell the parent we're ready — saves it from polling. targetOrigin '*'
  // is fine: the notification carries no secrets and the parent validates
  // origin on its own listener.
  if (window.parent && window.parent !== window) {
    try {
      window.parent.postMessage({ ns: 'node', type: 'snippet-bridge-ready' }, '*');
    } catch (err) { /* sandboxed parent — silently ignore */ }
  }
})();
"""


def _build_inline_script(allowed_origins: list[str]) -> str:
    """Render the <script> tag the lab page will receive.

    Origins go in via json.dumps (not f-string interpolation) so quotes
    inside an origin string can never escape the JS string literal.
    """
    origins_literal = json.dumps(allowed_origins)
    return (
        "<script>"
        f"window.__storelyAllowedOrigins = (window.__storelyAllowedOrigins || []).concat({origins_literal});"
        f"{_BRIDGE_JS}"
        "</script>"
    )


# ──────────────────────────────────────────────────────────────────────
# LabHandler patch
# ──────────────────────────────────────────────────────────────────────


def _patch_lab_handler(allowed_origins: list[str], log: Any) -> None:
    """Wrap LabHandler.write so every lab page gets the bridge script.

    Idempotent — the `_storely_snippet_bridge_patched` sentinel guards
    against double-patching when the extension reloads. The theme
    bridge guards on its own sentinel, so the two coexist on the same
    LabHandler without stomping each other.
    """
    try:
        from jupyterlab.handlers.lab_handler import LabHandler
    except ImportError as err:
        log.warning(
            "storely-snippet-bridge: LabHandler import failed (%s) — "
            "extension installed but inactive",
            err,
        )
        return

    if getattr(LabHandler, "_storely_snippet_bridge_patched", False):
        return

    inline_script = _build_inline_script(allowed_origins)
    inline_script_bytes = inline_script.encode("utf-8")
    closing_body_bytes = b"</body>"
    closing_body_str = "</body>"

    original_write = LabHandler.write

    def patched_write(self: Any, chunk: Any) -> None:
        if isinstance(chunk, str) and closing_body_str in chunk:
            chunk = chunk.replace(
                closing_body_str, inline_script + closing_body_str, 1,
            )
        elif isinstance(chunk, bytes) and closing_body_bytes in chunk:
            chunk = chunk.replace(
                closing_body_bytes, inline_script_bytes + closing_body_bytes, 1,
            )
        return original_write(self, chunk)

    LabHandler.write = patched_write
    LabHandler._storely_snippet_bridge_patched = True
    log.info(
        "storely-snippet-bridge: LabHandler patched (allowed origins=%s)",
        allowed_origins,
    )


# ──────────────────────────────────────────────────────────────────────
# jupyter_server extension entry points
# ──────────────────────────────────────────────────────────────────────


def _resolve_allowed_origins() -> list[str]:
    """Parse + sanitise STORELY_SNIPPET_BRIDGE_ORIGINS.

    Same shape as the theme bridge's `STORELY_THEME_BRIDGE_ORIGINS`:
    comma-separated, trailing slash stripped, only kept if it carries
    a recognised protocol. Both env vars are derived from
    NEXT_PUBLIC_APP_URL by jupyterhub_config.py.
    """
    raw = os.environ.get("STORELY_SNIPPET_BRIDGE_ORIGINS", "")
    candidates = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    return [
        o for o in candidates
        if o.startswith("http://") or o.startswith("https://")
    ]


def _load_jupyter_server_extension(serverapp: Any) -> None:
    origins = _resolve_allowed_origins()
    if not origins:
        serverapp.log.warning(
            "storely-snippet-bridge: STORELY_SNIPPET_BRIDGE_ORIGINS is empty — "
            "extension loaded but every postMessage will be rejected. Set "
            "NEXT_PUBLIC_APP_URL on the Hub deployment to enable.",
        )
    _patch_lab_handler(origins, serverapp.log)


def _jupyter_server_extension_points() -> list[dict[str, str]]:
    return [{"module": "storely_jupyter_snippet_bridge"}]


# Backwards-compat alias for jupyter_server <2.
def load_jupyter_server_extension(serverapp: Any) -> None:  # pragma: no cover
    _load_jupyter_server_extension(serverapp)
