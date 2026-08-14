// app/(app)/[slug]/dataprep/DataPrepClient.tsx
//
// Data Prep — a new, standalone curation shell (independent of the legacy
// canvas/pipeline builder: different route, different state model, no
// shared code). Visual-only for this pass: nodes, edges, pan/zoom and
// connections are pure client state — nothing here executes or persists
// yet, per the current scope.
//
// Interaction model: every gesture (drop a node from the palette,
// reposition a node, draw a connection, pan the canvas) is built on plain
// pointer events with an imperative addEventListener/removeEventListener
// pair started on pointerdown and torn down on pointerup — the standard,
// dependency-free pattern for drag interactions, and one consistent model
// instead of mixing the HTML5 DnD API in for just one of the four gestures.

"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { Button, Tag, TextInput } from "@carbon/react";
import { Play, Time, Share, Rocket, DataUnstructured } from "@carbon/icons-react";
import { useWorkspaceSlug } from "@/lib/workspace/useWorkspaceSlug";
import { buildWorkspacePath, getAppRootUrl } from "@/lib/workspace/url";
import { platformNavHref } from "@/lib/workspace/openInWorkspaceShell";
import AppTopBar from "@/components/workspace-carbon/shared/AppTopBar";
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from "@/components/platform-shell/PlatformSidebar";
import { usePersistedSidebarExpanded } from "@/components/platform-shell/usePersistedSidebarExpanded";
import PaletteSidebar from "./components/PaletteSidebar";
import PrepCanvas, {
  NODE_COL_WIDTH,
  NODE_APPROX_HEIGHT,
} from "./components/PrepCanvas";
import PreviewPanel from "./components/PreviewPanel";
import ArtifactInspector from "./components/ArtifactInspector";
import { OPERATOR_BY_ID } from "./operators";
import type { PrepNode, PrepEdge, GhostDrag, ConnectDraft } from "./types";
import type { DatasetTier } from "@/lib/datasets/tier";
import styles from "./dataprep.module.css";

const ZOOM_MIN = 0.4;
const ZOOM_MAX = 1.6;
const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

// How far a node's pointerdown→pointerup can drift (screen px) and still
// count as a click rather than a drag — see handleNodePointerDown's onUp.
const NODE_CLICK_THRESHOLD = 4;

// Every drag gesture in this shell (pan, node move, connect-line, palette
// ghost) used to call its setState directly from the `pointermove` handler
// — one React re-render per native mousemove event, which fires more often
// than the browser actually paints. That's the jank: work piling up between
// frames instead of landing in sync with them. This collapses any number of
// scheduled updates within a frame into exactly one `setState`, timed to
// requestAnimationFrame — the same batching technique drag libraries
// (Framer Motion, dnd-kit, tldraw) use for 1:1 pointer tracking without
// tearing. `flush` commits immediately and cancels anything pending — used
// on pointerup so the gesture ends exactly where the pointer was released,
// not up to one frame later.
function useRafBatchedState<T>(setState: Dispatch<SetStateAction<T>>) {
  const rafId = useRef<number | null>(null);
  const pending = useRef<((prev: T) => T) | null>(null);

  const schedule = useCallback((updater: (prev: T) => T) => {
    pending.current = updater;
    if (rafId.current != null) return;
    rafId.current = requestAnimationFrame(() => {
      rafId.current = null;
      const fn = pending.current;
      pending.current = null;
      if (fn) setState(fn);
    });
  }, [setState]);

  const flush = useCallback((updater: (prev: T) => T) => {
    if (rafId.current != null) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    pending.current = null;
    setState(updater);
  }, [setState]);

  return [schedule, flush] as const;
}

// Same identity as the DataUnstructured glyph above the empty canvas state
// — a dark gold glyph over a lighter orange-yellow band (AppTopBar's
// default band tint is a low-alpha wash of the glyph colour, which read as
// too muddy here; both are set explicitly instead).
const TOPBAR_ICON_COLOR = "#8A6100";
const TOPBAR_ICON_BG = "#FBE7BD";

export default function DataPrepClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();

  const [flowName, setFlowName] = useState("Untitled flow");
  const [nodes, setNodes] = useState<PrepNode[]>([]);
  const [edges, setEdges] = useState<PrepEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 60, y: 60 });
  const [zoom, setZoom] = useState(1);
  const [ghost, setGhost] = useState<GhostDrag | null>(null);
  const [connectDraft, setConnectDraft] = useState<ConnectDraft | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  // Collapsed by default, same as WorkspaceShell's own rail — Data Prep is
  // reached via Projects > Workspaces > Carbon Flows, so that's the section
  // shown active; other leaves don't have a real destination from a
  // standalone route yet and are left inert (same degrade WorkspaceShell
  // itself uses for its own not-yet-wired leaves).
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const idRef = useRef(0);
  const nextId = (prefix: string) => `${prefix}-${++idRef.current}`;

  // "Latest ref" mirrors of pan/zoom for gesture handlers below. Reading
  // these instead of closing over `pan`/`zoom` state avoids two problems at
  // once: stale values in long-lived callbacks, and — the one that actually
  // bit here — React 18 Strict Mode double-invoking setState updater
  // functions in dev to catch impure updaters. Nesting `addNode` inside a
  // `setPan(p => { setZoom(z => { addNode(...); ...}); ...})` chain used to
  // do exactly that: each updater got called twice by Strict Mode, and
  // since they were nested, the impurity multiplied (2 x 2 = 4 nodes per
  // drop). Refs sidestep the whole class of bug — no updater, no
  // double-invoke, no side effect hiding inside a "pure" function.
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // RAF-batched commits for the four continuous-pointer gestures — see
  // useRafBatchedState above. Each gesture's onMove calls `schedule*`
  // instead of `set*` directly; onUp calls `flush*` once with the exact
  // final value so release never lags a frame behind the pointer.
  const [schedulePan, flushPan] = useRafBatchedState(setPan);
  const [scheduleNodes, flushNodes] = useRafBatchedState(setNodes);
  const [scheduleConnectDraft, flushConnectDraft] = useRafBatchedState(setConnectDraft);
  const [scheduleGhost, flushGhost] = useRafBatchedState(setGhost);

  // Purely visual: which node is being actively dragged, for the "lifted"
  // shadow while moving it. Only flips twice per gesture (pointerdown /
  // pointerup) — not on every move — so it costs nothing frame-to-frame.
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);

  const addNode = useCallback((
    operatorId: string, x: number, y: number, labelOverride?: string, logoSrc?: string,
    credentialId?: string, service?: string, tier?: DatasetTier | null, qualifiedName?: string,
  ) => {
    const op = OPERATOR_BY_ID[operatorId];
    if (!op) return;
    const id = nextId("node");
    setNodes((prev) => [...prev, { id, operatorId, x, y, label: labelOverride ?? op.title, logoSrc, credentialId, service, tier, qualifiedName }]);
    setSelectedNodeId(id);
  }, []);

  // Fired when "External data" successfully connects a source (see
  // FromSourceStage.tsx) — drops a new artifact next to the "External data"
  // node it was opened from, using the Index Data operator's shell but
  // stamped with the connector's own logo (logoSrc) instead of the generic
  // glyph, so e.g. a Snowflake connection reads as Snowflake on the canvas.
  // Naming mirrors the reference: "PostgreSQL_1", "Amazon_S3_1", etc.,
  // numbered per how many artifacts of that connector already exist.
  // credentialId/service ride along too (see FromSourceStage's doConnect) —
  // ExploreSourceStage needs them to fetch this connection's real schema.
  const handleCreateSourceArtifact = useCallback((connectorName: string, logoSrc: string, credentialId: string, service: string) => {
    const baseLabel = connectorName.replace(/\s+/g, "_");
    const existingCount = nodes.filter((n) => n.label === baseLabel || n.label.startsWith(`${baseLabel}_`)).length;
    const label = `${baseLabel}_${existingCount + 1}`;
    const origin = nodes.find((n) => n.id === selectedNodeId);
    const x = (origin?.x ?? 200) + NODE_COL_WIDTH + 60;
    const y = origin?.y ?? 200;
    addNode("src-database", x, y, label, logoSrc, credentialId, service);
  }, [nodes, selectedNodeId, addNode]);

  // Fired by SourceStage's "Pull dataset(s)" button (Index Data's catalog
  // browser) — one 'dataset' node per checked table, stacked vertically
  // next to the Index Data node that pulled them (NODE_APPROX_HEIGHT apart,
  // same spacing PrepCanvas already uses for laying out a column of nodes)
  // rather than side by side like handleCreateSourceArtifact's single new
  // node, since pulling N tables at once is the common case here.
  const handlePullDatasets = useCallback((tables: { id: string; qualifiedName: string; name: string; tier: DatasetTier | null }[]) => {
    const origin = nodes.find((n) => n.id === selectedNodeId);
    const x = (origin?.x ?? 200) + NODE_COL_WIDTH + 60;
    const startY = origin?.y ?? 200;
    tables.forEach((t, i) => {
      addNode("dataset", x, startY + i * NODE_APPROX_HEIGHT, t.name, undefined, undefined, undefined, t.tier, t.qualifiedName);
    });
  }, [nodes, selectedNodeId, addNode]);

  // ── Gesture: drag a palette item onto the canvas ───────────────────
  const handleOperatorPointerDown = useCallback(
    (operatorId: string, e: React.PointerEvent) => {
      // Belt-and-suspenders alongside .paletteItem's own `user-select:
      // none` (dataprep.module.css) — this is what actually stops the
      // browser from treating the pointerdown as the start of a native
      // text-selection drag in the first place, rather than just hiding
      // the selection highlight after the fact.
      e.preventDefault();
      setGhost({ operatorId, clientX: e.clientX, clientY: e.clientY });

      const onMove = (ev: PointerEvent) =>
        scheduleGhost(() => ({ operatorId, clientX: ev.clientX, clientY: ev.clientY }));
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        flushGhost(() => null);

        const rect = viewportRef.current?.getBoundingClientRect();
        if (!rect) return;
        if (
          ev.clientX < rect.left ||
          ev.clientX > rect.right ||
          ev.clientY < rect.top ||
          ev.clientY > rect.bottom
        )
          return;

        const x =
          (ev.clientX - rect.left - panRef.current.x) / zoomRef.current -
          NODE_COL_WIDTH / 2;
        const y =
          (ev.clientY - rect.top - panRef.current.y) / zoomRef.current -
          NODE_APPROX_HEIGHT / 2;
        addNode(operatorId, x, y);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [addNode, scheduleGhost, flushGhost],
  );

  // ── Gesture: reposition a node ──────────────────────────────────────
  const handleNodePointerDown = useCallback(
    (nodeId: string, e: React.PointerEvent) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startX = node.x;
      const startY = node.y;
      // Selection is decided at pointerup, not here — see onUp below.
      let moved = false;

      setDraggingNodeId(nodeId);
      document.body.style.cursor = "grabbing";

      const moveTo = (ev: PointerEvent) => (prev: PrepNode[]) => {
        const dx = (ev.clientX - startClientX) / zoomRef.current;
        const dy = (ev.clientY - startClientY) / zoomRef.current;
        return prev.map((n) =>
          n.id === nodeId ? { ...n, x: startX + dx, y: startY + dy } : n,
        );
      };
      const onMove = (ev: PointerEvent) => {
        if (
          !moved &&
          (Math.abs(ev.clientX - startClientX) > NODE_CLICK_THRESHOLD ||
            Math.abs(ev.clientY - startClientY) > NODE_CLICK_THRESHOLD)
        ) {
          moved = true;
        }
        scheduleNodes(moveTo(ev));
      };
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        flushNodes(moveTo(ev));
        setDraggingNodeId(null);
        document.body.style.cursor = "";
        // A real drag repositions the node only — it must not also swap the
        // right-side inspector over to it, or every drag would yank focus
        // away from whatever the user actually meant to be looking at. A
        // plain click (down+up with no real movement) still selects it,
        // same as clicking anywhere else on the canvas always has.
        if (!moved) setSelectedNodeId(nodeId);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [nodes, scheduleNodes, flushNodes],
  );

  // ── Gesture: draw a connection from an output port ─────────────────
  // fromPort names which of the source's output ports the drag started
  // from (undefined for the common single-output case) — Create samples'
  // Estimation/Validation/Holdout each need their own independent edges.
  const handleOutputPortPointerDown = useCallback(
    (nodeId: string, e: React.PointerEvent, fromPort?: string) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;

      const toContent = (
        clientX: number,
        clientY: number,
        p = pan,
        z = zoom,
      ) => ({
        x: (clientX - rect.left - p.x) / z,
        y: (clientY - rect.top - p.y) / z,
      });

      const start = toContent(e.clientX, e.clientY);
      setConnectDraft({ fromNodeId: nodeId, toX: start.x, toY: start.y, fromPort });

      const onMove = (ev: PointerEvent) => {
        const p = toContent(ev.clientX, ev.clientY);
        scheduleConnectDraft(() => ({ fromNodeId: nodeId, toX: p.x, toY: p.y, fromPort }));
      };
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        flushConnectDraft(() => null);

        const target = document.elementFromPoint(
          ev.clientX,
          ev.clientY,
        ) as HTMLElement | null;
        const portEl = target?.closest(
          '[data-port="in"]',
        ) as HTMLElement | null;
        const toNodeId = portEl?.dataset.nodeId;
        if (!toNodeId || toNodeId === nodeId) return;
        const toPort = portEl?.dataset.portId;

        setEdges((prev) => {
          if (
            prev.some(
              (ed) =>
                ed.fromNodeId === nodeId &&
                ed.toNodeId === toNodeId &&
                ed.fromPort === fromPort &&
                ed.toPort === toPort,
            )
          )
            return prev;
          return [
            ...prev,
            { id: nextId("edge"), fromNodeId: nodeId, toNodeId, fromPort, toPort },
          ];
        });
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [pan, zoom, scheduleConnectDraft, flushConnectDraft],
  );

  // ── Gesture: pan the canvas ─────────────────────────────────────────
  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-node]") || target.closest("[data-port]"))
        return;
      setSelectedNodeId(null);

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const startPan = pan;

      document.body.style.cursor = "grabbing";

      const panTo = (ev: PointerEvent) => () => ({
        x: startPan.x + (ev.clientX - startClientX),
        y: startPan.y + (ev.clientY - startClientY),
      });
      const onMove = (ev: PointerEvent) => schedulePan(panTo(ev));
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        flushPan(panTo(ev));
        document.body.style.cursor = "";
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [pan, schedulePan, flushPan],
  );

  const handleWheelZoom = useCallback((e: React.WheelEvent) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.001);

    setZoom((prevZoom) => {
      const newZoom = clamp(prevZoom * factor, ZOOM_MIN, ZOOM_MAX);
      setPan((prevPan) => ({
        x: localX - ((localX - prevPan.x) / prevZoom) * newZoom,
        y: localY - ((localY - prevPan.y) / prevZoom) * newZoom,
      }));
      return newZoom;
    });
  }, []);

  const handleZoomStep = useCallback((dir: 1 | -1) => {
    setZoom((z) => clamp(z + dir * 0.1, ZOOM_MIN, ZOOM_MAX));
  }, []);

  const handleFitToScreen = useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || nodes.length === 0) {
      setPan({ x: 60, y: 60 });
      setZoom(1);
      return;
    }
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) + NODE_COL_WIDTH;
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys) + NODE_APPROX_HEIGHT;
    const pad = 80;
    const newZoom = clamp(
      Math.min(
        (rect.width - pad * 2) / (maxX - minX || 1),
        (rect.height - pad * 2) / (maxY - minY || 1),
        1.4,
      ),
      0.3,
      ZOOM_MAX,
    );
    setZoom(newZoom);
    setPan({
      x: rect.width / 2 - ((minX + maxX) / 2) * newZoom,
      y: rect.height / 2 - ((minY + maxY) / 2) * newZoom,
    });
  }, [nodes]);

  const handleQuickAdd = useCallback(
    (operatorId: string) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const x = rect
        ? (rect.width / 2 - pan.x) / zoom - NODE_COL_WIDTH / 2
        : 40;
      const y = rect
        ? (rect.height / 2 - pan.y) / zoom - NODE_APPROX_HEIGHT / 2
        : 40;
      addNode(operatorId, x, y);
    },
    [addNode, pan, zoom],
  );

  // "Add data" > "Upload files" — visual only (see PrepCanvas's own prop
  // comment): one 'src-external' node per chosen file, labeled with its
  // real filename, staggered slightly so a multi-file drop doesn't stack
  // every node exactly on top of the last. No fetch — there's no
  // catalog/schema destination for this canvas to upload into yet.
  const handleUploadFiles = useCallback(
    (files: File[]) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const baseX = rect
        ? (rect.width / 2 - pan.x) / zoom - NODE_COL_WIDTH / 2
        : 40;
      const baseY = rect
        ? (rect.height / 2 - pan.y) / zoom - NODE_APPROX_HEIGHT / 2
        : 40;
      files.forEach((file, i) => {
        addNode('src-external', baseX + i * 32, baseY + i * 32, file.name);
      });
    },
    [addNode, pan, zoom],
  );

  const handleSubmitPrompt = useCallback(
    (text: string) => {
      if (!text) return;
      const rect = viewportRef.current?.getBoundingClientRect();
      const x = rect
        ? (rect.width / 2 - pan.x) / zoom - NODE_COL_WIDTH / 2
        : 40;
      const y = rect
        ? (rect.height / 2 - pan.y) / zoom - NODE_APPROX_HEIGHT / 2
        : 40;
      const id = nextId("node");
      const label = text.length > 30 ? `${text.slice(0, 30)}…` : text;
      setNodes((prev) => [
        ...prev,
        { id, operatorId: "ai-transform", x, y, label },
      ]);
      setSelectedNodeId(id);
    },
    [pan, zoom],
  );

  const handleDeleteNode = useCallback((nodeId: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) =>
      prev.filter((ed) => ed.fromNodeId !== nodeId && ed.toNodeId !== nodeId),
    );
    setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
  }, []);

  const handleDeleteEdge = useCallback((edgeId: string) => {
    setEdges((prev) => prev.filter((ed) => ed.id !== edgeId));
  }, []);

  const handleSaveProperties = useCallback(
    (nodeId: string, properties: Record<string, string | number | boolean>) => {
      setNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, properties } : n)),
      );
    },
    [],
  );

  // Custom-stage counterpart to handleSaveProperties above — same shape,
  // writes into `customState` instead (see types.ts's CustomStageProps for
  // why the two are kept separate).
  const handleSaveCustomState = useCallback(
    (nodeId: string, customState: Record<string, unknown>) => {
      setNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, customState } : n)),
      );
    },
    [],
  );

  // Delete/Backspace removes the selected node — skipped while typing.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedNodeId) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      handleDeleteNode(selectedNodeId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedNodeId, handleDeleteNode]);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const ghostOperator = ghost ? OPERATOR_BY_ID[ghost.operatorId] : null;

  // The inspector panel's width transitions closed rather than unmounting
  // instantly (see .inspectorWrap), which needs something to keep rendering
  // during that animation — plain `{selectedNode && <ArtifactInspector/>}`
  // would vanish the instant selection clears, before the panel has shrunk.
  // This mirrors `selectedNode` while a node is selected and simply holds
  // its last value through the close.
  const [inspectorNode, setInspectorNode] = useState<PrepNode | null>(null);
  useEffect(() => {
    if (selectedNode) setInspectorNode(selectedNode);
  }, [selectedNode]);

  return (
    <>
      <PlatformSidebar
        activeId="projects.workspaces"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          const href = platformNavHref(id, slug);
          if (href) router.push(href);
        }}
      />
      <div
        className={styles.shell}
        style={{
          marginInlineStart: sidebarExpanded
            ? PLATFORM_SIDEBAR_WIDTH
            : PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
        }}
      >
        <div className={styles.topBarTint}>
          <AppTopBar
            iconNode={
              <DataUnstructured size={24} style={{ color: TOPBAR_ICON_COLOR }} />
            }
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() =>
              router.push(buildWorkspacePath(slug, "/dashboard"))
            }
            content={
              <>
                <TextInput
                  id="flow-name"
                  labelText="Flow name"
                  hideLabel
                  size="sm"
                  value={flowName}
                  onChange={(e) => setFlowName(e.target.value)}
                  className={styles.flowNameInput}
                />
                <Tag type="gray" size="sm">
                  Draft
                </Tag>
              </>
            }
            right={
              <>
                <Button kind="ghost" size="sm" renderIcon={Play}>
                  Run
                </Button>
                <Button kind="ghost" size="sm" renderIcon={Time}>
                  Schedule
                </Button>
                <Button kind="secondary" size="sm" renderIcon={Share}>
                  Share
                </Button>
                <Button kind="primary" size="sm" renderIcon={Rocket}>
                  Publish
                </Button>
                <UserButton afterSignOutUrl={getAppRootUrl("/sign-in")} />
              </>
            }
          />
        </div>

        <div className={styles.body}>
          <PaletteSidebar onOperatorPointerDown={handleOperatorPointerDown} isDragging={ghost !== null} />

          <div className={styles.canvasArea}>
            <PrepCanvas
              viewportRef={viewportRef}
              nodes={nodes}
              edges={edges}
              selectedNodeId={selectedNodeId}
              draggingNodeId={draggingNodeId}
              pan={pan}
              zoom={zoom}
              connectDraft={connectDraft}
              onViewportPointerDown={handleViewportPointerDown}
              onWheelZoom={handleWheelZoom}
              onNodePointerDown={handleNodePointerDown}
              onOutputPortPointerDown={handleOutputPortPointerDown}
              onDeleteNode={handleDeleteNode}
              onDeleteEdge={handleDeleteEdge}
              onZoomStep={handleZoomStep}
              onFitToScreen={handleFitToScreen}
              onQuickAdd={handleQuickAdd}
              onSubmitPrompt={handleSubmitPrompt}
              onCreateSourceArtifact={handleCreateSourceArtifact}
              onUploadFiles={handleUploadFiles}
              onPullDatasets={handlePullDatasets}
            />
            <PreviewPanel
              expanded={previewExpanded}
              onToggle={() => setPreviewExpanded((v) => !v)}
              selectedNode={selectedNode}
            />
          </div>

          <div className={`${styles.inspectorWrap} ${selectedNode ? styles.inspectorWrapOpen : ''}`}>
            {inspectorNode && (
              <ArtifactInspector
                node={inspectorNode}
                edges={edges}
                onSave={handleSaveProperties}
                onSaveCustomState={handleSaveCustomState}
                onClose={() => setSelectedNodeId(null)}
                onCreateSourceArtifact={handleCreateSourceArtifact}
                onPullDatasets={handlePullDatasets}
              />
            )}
          </div>
        </div>

        {ghost && ghostOperator && (
          <div
            className={styles.ghostChip}
            style={{ left: ghost.clientX, top: ghost.clientY }}
          >
            <span
              className={styles.ghostIcon}
              style={{
                background: `${ghostOperator.color}1f`,
                color: ghostOperator.color,
              }}
            >
              <ghostOperator.icon size={14} />
            </span>
            {ghostOperator.title}
          </div>
        )}
      </div>
    </>
  );
}
