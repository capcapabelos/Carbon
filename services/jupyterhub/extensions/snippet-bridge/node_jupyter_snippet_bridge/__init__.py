"""Snippet bridge: parent-app side-panel → JupyterLab.

Inbound message types (parent → iframe), all over the same
postMessage channel:

  1. `snippet.insertAndRun` — drops a code snippet into a specific
     open notebook tab and runs it. Used by the dataset card's
     "Run snippet in a cell" picker.

         { ns: 'node',
           type: 'snippet.insertAndRun',
           target: { path: <ipynb path relative to notebook_dir> },
           code: <python source>,
           requestId: <uuid> }

  2. `terminal.openAndRun` — opens a new terminal tab in JupyterLab
     and runs a shell command in it. Used by the "Install" section's
     Run button so the package install lands in a separate tab the
     user can watch live without polluting the active notebook.

         { ns: 'node',
           type: 'terminal.openAndRun',
           command: <shell command>,
           requestId: <uuid> }

  3. `doc.reload` — asks JupyterLab to revert a notebook's in-memory
     model from disk. Paired with the parent's server-side append
     (POST /lab/insert-cell): the file write lands the cell on disk,
     this nudge pulls it into the live UI without forcing the user
     to refresh manually. No-op success if the notebook isn't open.

         { ns: 'node',
           type: 'doc.reload',
           target: { path: <ipynb path> },
           requestId: <uuid> }

  4. `file.open` — Phase 5 of the per-notebook env paradigm.
     Asks JupyterLab to open the file at `target.path` in a new
     editor tab via the `docmanager:open` command. Used by the
     Libraries panel's Manifest / Lockfile buttons so the user
     edits `.env-meta/manifest.yaml` and views `.env-meta/lock.yaml`
     directly inside Lab.

         { ns: 'node',
           type: 'file.open',
           target: { path: <relative to notebook_dir> },
           requestId: <uuid> }

Both reply on the same channel:

         { ns: 'node',
           type: '<original-type>:reply',
           requestId: <uuid>,
           ok: <boolean>,
           error: <string|null> }

Outbound push events (iframe → parent, unsolicited — no requestId):

  • `snippet-bridge-ready` — announces the extension loaded and is
    listening. Sent once on lab page bootstrap; the parent treats it
    as the "extension installed?" probe.

         { ns: 'node', type: 'snippet-bridge-ready' }

  • `tabs.snapshot` — full re-emission of the current open-notebook
    list, sourced from `app.serviceManager.sessions` filtered to
    type='notebook'. Sent on bridge-ready and on every change to the
    running session list. Small list, so full snapshots are cheaper
    than maintaining a delta protocol that can desync.

         { ns: 'node',
           type: 'tabs.snapshot',
           tabs: [{ sessionId, path, name,
                    kernelName, kernelStatus, lastActivity }, ...] }

  • `tabs.added` / `tabs.removed` — granular delta variants reserved
    in the protocol so the iframe can graduate to fine-grained
    pushes later without a parent update. The v1 publisher emits
    only `tabs.snapshot`; consumers handle all three.

         { ns: 'node', type: 'tabs.added',  tab: <tab> }
         { ns: 'node', type: 'tabs.removed', sessionId: <string> }

  • `file.saved` — Phase 5 of the per-notebook env paradigm.
    Pushed every time JupyterLab fires a content `save` event,
    regardless of which file. Subscribers in the parent (Libraries
    panel) filter by path themselves — that way the iframe stays
    generic, no env-specific knowledge inside the bridge.

         { ns: 'node', type: 'file.saved', path: <string> }

The targetOrigin on postMessage from the parent is the iframe's exact
origin (no wildcards). The iframe-side validates `event.origin`
against the allowlist below as a defence-in-depth check. Outbound
push events use targetOrigin '*' (they carry no secrets and no
commands); the parent filters incoming `event.origin` against the
registered iframe origin on its own listener.

Iframe-side (this module):
  - JupyterLab is configured with `LabApp.expose_app_in_browser = True`
    by the wrapping jupyter_server_config.py (same toggle the theme
    bridge relies on), so `window.jupyterapp` is reachable from a
    page-level <script>.
  - We monkey-patch `LabHandler.write` to inject a small inline
    <script> immediately before </body> on the lab page. The script
    validates `event.origin` against `window.__nodeAllowedOrigins`
    (populated at single-user start from `NODE_SNIPPET_BRIDGE_ORIGINS`),
    then dispatches inbound messages by `data.type` to either:
      • Walk `app.shell.widgets('main')` for the NotebookPanel whose
        `context.path` matches → activate, `notebook:insert-cell-below`,
        replace source via `cell.model.sharedModel.setSource(...)`,
        then `notebook:run-cell`.
      • `app.serviceManager.terminals.startNew()` → `terminal:open` →
        `session.send({type:'stdin', content:[cmd+'\\n']})`.
  - For outbound push, the script also subscribes to
    `app.serviceManager.sessions.runningChanged` and posts a fresh
    `tabs.snapshot` to the parent on each signal + once on startup,
    so the side-panel picker stays live without polling.

Why a server extension (and not a federated labextension):
  Same trade-off the theme bridge made — see its module docstring.
  A federated labextension would need a webpack/jlpm build at Docker
  build time. The injected script is small, dependency-free, and
  uses only public Lab commands, so a Python-side response wrapper
  is much cheaper to maintain.

Origin allowlist resolution:
  `NODE_SNIPPET_BRIDGE_ORIGINS`, comma-separated. Set by the
  wrapping jupyter_server_config.py from the same `NEXT_PUBLIC_APP_URL`
  that drives `frame-ancestors` and the theme bridge's allowlist.
  Empty / unset → extension still loads cleanly and silently rejects
  every postMessage (defence against accidental "any origin" misconfig).
"""
from __future__ import annotations

import importlib
import json
import os
from typing import Any


# ──────────────────────────────────────────────────────────────────────
# Inline bridge JS — kept tiny and dependency-free on purpose
# ──────────────────────────────────────────────────────────────────────
#
# Notes for the reader:
#   - IIFE + idempotency guard (`__nodeSnippetBridge`) so multiple
#     injections (hot-reload, double-write race) are safe.
#   - `window.jupyterapp` appears AFTER scripts in <body> finish, so the
#     handler waits-and-retries on first message until it's defined.
#   - All notebook mutations go through public Lab commands (no private
#     APIs) so future Lab updates don't silently break the bridge.
_BRIDGE_JS = r"""
(function () {
  if (window.__nodeSnippetBridge) return;
  window.__nodeSnippetBridge = true;

  var ALLOWED = window.__nodeAllowedOrigins || [];

  function log(level, msg, extra) {
    if (!window.console) return;
    var fn = window.console[level] || window.console.log;
    if (extra !== undefined) fn.call(window.console, '[node-snippet-bridge] ' + msg, extra);
    else fn.call(window.console, '[node-snippet-bridge] ' + msg);
  }

  // Walk all main-area widgets looking for a NotebookPanel whose
  // context.path matches the target. Handles both iterator dialects
  // we've seen across Lab versions:
  //   • Lumino's IIterator (Lab 3 + parts of 4): next() returns the
  //     value directly, undefined when exhausted.
  //   • Standard JS iterator (Lab 4+): next() returns {value, done}.
  // The wrong assumption produces "notebook_not_open" replies on a
  // notebook that's clearly open — exactly the silent failure mode
  // we hit in the field.
  function iterateMainWidgets(app, visit) {
    var widgets = app.shell.widgets('main');
    if (!widgets) return;
    if (typeof widgets[Symbol.iterator] === 'function') {
      var iter = widgets[Symbol.iterator]();
      var step = iter.next();
      while (step && step.done === false) {
        if (visit(step.value) === true) return;
        step = iter.next();
      }
      return;
    }
    // Lumino fallback.
    var w;
    while ((w = widgets.next()) !== undefined) {
      // Some versions wrap in {value, done} even via Lumino — guard.
      if (w && typeof w === 'object' && 'done' in w && 'value' in w) {
        if (w.done === true) return;
        if (visit(w.value) === true) return;
      } else {
        if (visit(w) === true) return;
      }
    }
  }

  function findNotebookByPath(app, targetPath) {
    var found = null;
    var seen = [];
    iterateMainWidgets(app, function (w) {
      if (!w) return false;
      var path = w.context && w.context.path;
      if (path) seen.push(path);
      if (w.context && path === targetPath) { found = w; return true; }
      return false;
    });
    if (!found) {
      log('warn', 'findNotebookByPath: target not found', {
        target: targetPath, seen: seen,
      });
    }
    return found;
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

  function reply(parentWindow, requestId, ok, error, replyType) {
    if (!parentWindow) return;
    // Phase 5 generalised this to take an explicit reply type. The
    // parent's matcher uses `endsWith(':reply')` so a missing arg
    // falls back to the legacy hardcoded value for backwards compat.
    var typeName = replyType || 'snippet.insertAndRun:reply';
    try {
      parentWindow.postMessage({
        ns: 'node',
        type: typeName,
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

  function reloadDoc(target, requestId, parentWindow) {
    var attempts = 0;
    function tryRun() {
      attempts += 1;
      var app = window.jupyterapp;
      if (!app || !app.commands) {
        if (attempts < 50) return setTimeout(tryRun, 200);
        log('warn', 'window.jupyterapp never ready — doc.reload dropped');
        return reply(parentWindow, requestId, false, 'jupyterapp_not_ready');
      }

      var widget = findNotebookByPath(app, target.path);
      if (!widget) {
        // Not open in the UI — the parent's external write to disk
        // is already complete, so this is a no-op success: when the
        // user opens the notebook later they'll see the new cell.
        return reply(parentWindow, requestId, true, null);
      }

      var ctx = widget.context;
      if (!ctx || typeof ctx.revert !== 'function') {
        log('warn', 'widget.context.revert unavailable — JupyterLab API drift?');
        return reply(parentWindow, requestId, false, 'revert_unavailable');
      }

      // revert() reloads the in-memory model from disk. The parent
      // just wrote the new cell to disk, so revert pulls it in. Any
      // unsaved local edits in the UI are lost — the parent should
      // only call this after a successful contents PUT.
      Promise.resolve()
        .then(function () { return ctx.revert(); })
        .then(function () { reply(parentWindow, requestId, true, null); })
        .catch(function (err) {
          log('error', 'context.revert failed:', err);
          reply(parentWindow, requestId, false, (err && err.message) || 'revert_failed');
        });
    }
    tryRun();
  }

  function openTerminalAndRun(command, requestId, parentWindow) {
    var attempts = 0;
    function tryRun() {
      attempts += 1;
      var app = window.jupyterapp;
      if (!app || !app.serviceManager || !app.serviceManager.terminals || !app.commands) {
        if (attempts < 50) return setTimeout(tryRun, 200);
        log('warn', 'serviceManager.terminals never ready — terminal request dropped');
        return reply(parentWindow, requestId, false, 'terminals_not_ready');
      }

      app.serviceManager.terminals.startNew()
        .then(function (session) {
          // Open the new terminal's UI tab so the user sees the command
          // run + its output. terminal:open is the public command that
          // mirrors what the launcher card does on click.
          return app.commands.execute('terminal:open', { name: session.name })
            .then(function () {
              // Wait briefly for the websocket on the freshly-created
              // terminal to be ready — sending stdin before connect
              // drops the input on the floor.
              setTimeout(function () {
                try {
                  session.send({ type: 'stdin', content: [command + '\n'] });
                  reply(parentWindow, requestId, true);
                } catch (err) {
                  log('error', 'terminal stdin send failed:', err);
                  reply(parentWindow, requestId, false, (err && err.message) || 'send_failed');
                }
              }, 250);
            });
        })
        .catch(function (err) {
          log('error', 'terminal startNew failed:', err);
          reply(parentWindow, requestId, false, (err && err.message) || 'unknown');
        });
    }
    tryRun();
  }

  function openFileInLab(target, requestId, parentWindow) {
    var attempts = 0;
    function tryRun() {
      attempts += 1;
      var app = window.jupyterapp;
      if (!app || !app.commands || typeof app.commands.execute !== 'function') {
        if (attempts < 50) return setTimeout(tryRun, 200);
        log('warn', 'window.jupyterapp never ready — file.open dropped');
        return reply(parentWindow, requestId, false, 'jupyterapp_not_ready', 'file.open:reply');
      }

      // docmanager:open is the public Lab command for opening any
      // file by path. JupyterLab handles unknown paths by surfacing
      // a "file not found" error in the UI; we still reply ok here
      // because the request reached Lab — the user sees the error.
      Promise.resolve()
        .then(function () {
          return app.commands.execute('docmanager:open', { path: target.path });
        })
        .then(function () { reply(parentWindow, requestId, true, null, 'file.open:reply'); })
        .catch(function (err) {
          log('error', 'docmanager:open failed:', err);
          reply(parentWindow, requestId, false, (err && err.message) || 'open_failed', 'file.open:reply');
        });
    }
    tryRun();
  }

  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.ns !== 'node') return;
    // From here on we know the message is meant for us — log so we
    // can see in the iframe console whether the listener is wired
    // and whether origin filtering is the silent rejecter.
    log('info', 'received', {
      origin: event.origin,
      type: data.type,
      requestId: data.requestId,
      originAllowed: ALLOWED.indexOf(event.origin) !== -1,
      allowedOrigins: ALLOWED,
    });
    if (ALLOWED.indexOf(event.origin) === -1) return;

    if (data.type === 'snippet.insertAndRun') {
      if (!data.target || typeof data.target.path !== 'string') return;
      if (typeof data.code !== 'string') return;
      insertAndRun(data.target, data.code, data.requestId, event.source);
      return;
    }

    if (data.type === 'terminal.openAndRun') {
      if (typeof data.command !== 'string') return;
      openTerminalAndRun(data.command, data.requestId, event.source);
      return;
    }

    if (data.type === 'doc.reload') {
      if (!data.target || typeof data.target.path !== 'string') return;
      reloadDoc(data.target, data.requestId, event.source);
      return;
    }

    if (data.type === 'file.open') {
      if (!data.target || typeof data.target.path !== 'string') return;
      openFileInLab(data.target, data.requestId, event.source);
      return;
    }
  });

  // Tell the parent we're ready — saves it from polling. targetOrigin '*'
  // is fine: the notification carries no secrets and the parent validates
  // origin on its own listener.
  if (window.parent && window.parent !== window) {
    try {
      window.parent.postMessage({ ns: 'node', type: 'snippet-bridge-ready' }, '*');
    } catch (err) { /* sandboxed parent — silently ignore */ }
  }

  // ── Tabs event publisher ────────────────────────────────────────
  //
  // Subscribe to JupyterLab's session manager and push `tabs.snapshot`
  // every time the running notebook list changes. The publisher
  // always re-emits the full list — the list is small enough that a
  // full snapshot is cheaper to ship than a delta protocol that can
  // desync. The `log('info', 'tabs.snapshot posted', ...)` line is
  // kept on purpose so the iframe console traces every push for
  // debugging.

  function postTabsSnapshot(sessions, parentWindow) {
    var raw = [];
    try {
      var iter = (typeof sessions.running === 'function') ? sessions.running() : null;
      if (Array.isArray(iter)) {
        raw = iter;
      } else if (iter && typeof iter[Symbol.iterator] === 'function') {
        for (var s of iter) raw.push(s);
      } else if (iter && typeof iter.next === 'function') {
        // Defensive iterator support — same dual-dialect handling as
        // findNotebookByPath: Lumino IIterator (returns value or
        // undefined) vs standard JS protocol ({value, done}).
        var step = iter.next();
        while (step !== undefined) {
          if (step && typeof step === 'object' && 'done' in step && 'value' in step) {
            if (step.done === true) break;
            raw.push(step.value);
          } else {
            raw.push(step);
          }
          step = iter.next();
        }
      }
    } catch (err) {
      log('error', 'sessions.running() threw:', err);
      return;
    }

    var tabs = [];
    for (var i = 0; i < raw.length; i++) {
      var m = raw[i];
      if (!m || m.type !== 'notebook') continue;
      var p = (m.path != null) ? String(m.path) : (m.name != null ? String(m.name) : '');
      var base = p.split('/').pop() || p || 'Untitled.ipynb';
      var k = m.kernel || {};
      tabs.push({
        sessionId: m.id,
        path: p,
        name: base,
        kernelName: k.name || null,
        kernelStatus: k.execution_state || null,
        lastActivity: k.last_activity || null,
      });
    }

    if (parentWindow) {
      try {
        parentWindow.postMessage(
          { ns: 'node', type: 'tabs.snapshot', tabs: tabs },
          '*'
        );
        log('info', 'tabs.snapshot posted', { count: tabs.length });
      } catch (err) { /* sandboxed parent — silently ignore */ }
    }
  }

  function startTabsEventStream() {
    var parentWindow = (window.parent && window.parent !== window) ? window.parent : null;
    if (!parentWindow) return;

    var attempts = 0;
    function tryStart() {
      attempts += 1;
      var app = window.jupyterapp;
      var sessions = app && app.serviceManager && app.serviceManager.sessions;
      if (
        !sessions ||
        !sessions.runningChanged ||
        typeof sessions.runningChanged.connect !== 'function'
      ) {
        if (attempts < 50) return setTimeout(tryStart, 200);
        log('warn', 'serviceManager.sessions never ready — tabs events disabled');
        return;
      }

      // Idempotent: prevent double-subscribe if the script is
      // re-injected (hot reload, double LabHandler write, etc.).
      if (sessions.__nodeTabsEventsWired) return;
      sessions.__nodeTabsEventsWired = true;

      sessions.runningChanged.connect(function () {
        postTabsSnapshot(sessions, parentWindow);
      });

      // Initial snapshot — gives the parent a starting state without
      // waiting for the first runningChanged signal.
      postTabsSnapshot(sessions, parentWindow);
    }
    tryStart();
  }

  startTabsEventStream();

  // ── File-saved event publisher (Phase 5) ───────────────────────
  //
  // JupyterLab's contents service emits `fileChanged` for save /
  // rename / new / delete. Phase 5 needs only saves — when the
  // user hits Cmd+S on `.env-meta/manifest.yaml`, the parent's
  // LibrariesPanel auto-triggers a build. The bridge stays generic:
  // emit every save, let the parent filter by path.

  function startFileSavedEventStream() {
    var parentWindow = (window.parent && window.parent !== window) ? window.parent : null;
    if (!parentWindow) return;

    var attempts = 0;
    function tryStart() {
      attempts += 1;
      var app = window.jupyterapp;
      var contents = app && app.serviceManager && app.serviceManager.contents;
      if (
        !contents ||
        !contents.fileChanged ||
        typeof contents.fileChanged.connect !== 'function'
      ) {
        if (attempts < 50) return setTimeout(tryStart, 200);
        log('warn', 'serviceManager.contents never ready — file.saved events disabled');
        return;
      }

      // Idempotency guard for hot-reload / double inject.
      if (contents.__nodeFileSavedWired) return;
      contents.__nodeFileSavedWired = true;

      contents.fileChanged.connect(function (_sender, args) {
        if (!args || args.type !== 'save') return;
        var newValue = args.newValue;
        var path = newValue && newValue.path;
        if (typeof path !== 'string' || !path) return;

        try {
          parentWindow.postMessage(
            { ns: 'node', type: 'file.saved', path: path },
            '*',
          );
          log('info', 'file.saved posted', { path: path });
        } catch (err) { /* sandboxed parent — silently ignore */ }
      });

      log('info', 'file.saved publisher wired');
    }
    tryStart();
  }

  startFileSavedEventStream();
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
        f"window.__nodeAllowedOrigins = (window.__nodeAllowedOrigins || []).concat({origins_literal});"
        f"{_BRIDGE_JS}"
        "</script>"
    )


# ──────────────────────────────────────────────────────────────────────
# LabHandler patch
# ──────────────────────────────────────────────────────────────────────


_LAB_HANDLER_CANDIDATES = [
    # Historical path (JupyterLab 4.0–4.4).
    ("jupyterlab.handlers.lab_handler", "LabHandler"),
    # Possible refactored locations in newer JupyterLab versions.
    ("jupyterlab.handlers", "LabHandler"),
    ("jupyterlab_server.handlers", "LabHandler"),
    ("jupyterlab.serverextension", "LabHandler"),
]


def _resolve_lab_handler(log: Any) -> tuple[Any, str | None]:
    """Find the LabHandler class across JupyterLab version variants.

    Returns (cls, found_at) where `found_at` is the importable module
    path that yielded the class, or (None, None) if no candidate
    imported cleanly. Logs each attempt at debug level so a failed
    discovery leaves a breadcrumb in Hub logs.
    """
    attempts: list[str] = []
    for module_path, attr in _LAB_HANDLER_CANDIDATES:
        try:
            mod = importlib.import_module(module_path)
        except ImportError as err:
            attempts.append(f"{module_path}: ImportError ({err})")
            continue
        cls = getattr(mod, attr, None)
        if cls is None:
            attempts.append(f"{module_path}: module imported but '{attr}' not found")
            continue
        log.info(
            "node-snippet-bridge: resolved LabHandler at %s.%s",
            module_path, attr,
        )
        return cls, f"{module_path}.{attr}"
    log.error(
        "node-snippet-bridge: LabHandler not found. Attempts:\n  - %s",
        "\n  - ".join(attempts),
    )
    return None, None


def _patch_lab_handler(allowed_origins: list[str], log: Any) -> None:
    """Wrap LabHandler.write so every lab page gets the bridge script.

    Idempotent — the `_node_snippet_bridge_patched` sentinel guards
    against double-patching when the extension reloads. The theme
    bridge guards on its own sentinel, so the two coexist on the same
    LabHandler without stomping each other.
    """
    LabHandler, _found_at = _resolve_lab_handler(log)
    if LabHandler is None:
        return

    if getattr(LabHandler, "_node_snippet_bridge_patched", False):
        log.info("node-snippet-bridge: LabHandler already patched (idempotent skip)")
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
    LabHandler._node_snippet_bridge_patched = True
    log.info(
        "node-snippet-bridge: LabHandler patched (allowed origins=%s)",
        allowed_origins,
    )


# ──────────────────────────────────────────────────────────────────────
# jupyter_server extension entry points
# ──────────────────────────────────────────────────────────────────────


def _resolve_allowed_origins() -> list[str]:
    """Parse + sanitise NODE_SNIPPET_BRIDGE_ORIGINS.

    Same shape as the theme bridge's `NODE_THEME_BRIDGE_ORIGINS`:
    comma-separated, trailing slash stripped, only kept if it carries
    a recognised protocol. Both env vars are derived from
    NEXT_PUBLIC_APP_URL by jupyterhub_config.py.
    """
    # Phase 6 dual-emit: prefer NODE_*, fall back to legacy STORELY_*.
    # Drop the fallback once every Hub deployment emits NODE_* exclusively.
    raw = (
        os.environ.get("NODE_SNIPPET_BRIDGE_ORIGINS")
        or os.environ.get("STORELY_SNIPPET_BRIDGE_ORIGINS")
        or ""
    )
    candidates = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    return [
        o for o in candidates
        if o.startswith("http://") or o.startswith("https://")
    ]


def _load_jupyter_server_extension(serverapp: Any) -> None:
    log = serverapp.log
    log.info("node-snippet-bridge: extension load entry called")
    origins = _resolve_allowed_origins()
    if not origins:
        log.warning(
            "node-snippet-bridge: NODE_SNIPPET_BRIDGE_ORIGINS is empty — "
            "extension loaded but every postMessage will be rejected. Set "
            "NEXT_PUBLIC_APP_URL on the Hub deployment to enable.",
        )
    else:
        log.info("node-snippet-bridge: allowed origins = %s", origins)
    _patch_lab_handler(origins, log)
    log.info("node-snippet-bridge: extension load complete")


def _jupyter_server_extension_points() -> list[dict[str, str]]:
    return [{"module": "node_jupyter_snippet_bridge"}]


# Backwards-compat alias for jupyter_server <2.
def load_jupyter_server_extension(serverapp: Any) -> None:  # pragma: no cover
    _load_jupyter_server_extension(serverapp)
