'use client';
// ============================================================================
// Semantic Context Graph — la capa semántica gobernada del Warehouse.
//
//   Árbol (izq)   = Glossary → Term → subtérminos    (= OM Glossary/GlossaryTerm)
//   Canvas (centro) = el GRAFO: conceptos, sus relaciones, y las aristas que
//                     los atan a assets reales del Warehouse
//   Panel (der)   = definición, sinónimos, estado de aprobación y bindings
//
// Espejo 1:1 de las primitivas de OpenMetadata. La VERDAD vive en el Index
// (PG); OpenMetadata es proyección (fase S2) — por eso cada fila trae su
// estado de proyección y la UI lo PINTA en vez de inferirlo.
//
// Esta pantalla NO es la ontología legacy (object_types/objects/links): no
// comparte tipos, tablas ni componentes con ella. Ver §3 del approach.
// Doc: docs/architecture/semantic-context-graph.md
// ============================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';
import WarehousePickerModal, { type WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';
import { toast } from 'sonner';
import {
  TreeGuides, TreeChevron, TreeChevronSpacer, buildGuides, selectionStyle, TREE_ROW_H,
} from '@/components/workspace/shared/warehouseTree';
import {
  EMPTY_GRAPH, TERM_STATUS_META,
  type Glossary, type GlossaryTerm, type SemanticGraph, type TermStatus,
} from '@/lib/semantic/types';
import SemanticTermPanel from './SemanticTermPanel';
import CreateGlossaryModal from './CreateGlossaryModal';

export const SEMANTIC_ACCENT = '#14b8a6';
/** Los assets del Warehouse en el canvas — mismo verde que la app Datasets, para
 *  que un nodo de dato se lea como dato tanto aquí como en el árbol del Warehouse. */
const ASSET_COLOR = '#2D8659';

const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

const Bp = ({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) =>
  <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;

// ── Árbol ───────────────────────────────────────────────────────────
interface TreeRow {
  kind: 'glossary' | 'term';
  id: string;
  label: string;
  depth: number;
  hasChildren: boolean;
  guides: ReturnType<typeof buildGuides>;
  status?: TermStatus;
  bindingCount?: number;
}

export default function SemanticGraphTab({ deepState }: { deepState?: Record<string, any> }) {
  const [graph, setGraph] = useState<SemanticGraph>(EMPTY_GRAPH);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedTermId, setSelectedTermId] = useState<string | null>(deepState?.termId ?? null);
  const [selectedGlossaryId, setSelectedGlossaryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [creatingGlossary, setCreatingGlossary] = useState(false);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  /** Término que está recibiendo un hijo nuevo — null = ninguno; '' = raíz del
   *  glosario seleccionado. Lo lleva el árbol para poder crear in-situ. */
  const [drafting, setDrafting] = useState<{ glossaryId: string; parentId: string | null } | null>(null);
  const [draftName, setDraftName] = useState('');
  const draftRef = useRef<HTMLInputElement | null>(null);

  // ── Carga ─────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/semantic/graph');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || `HTTP ${res.status}`);
      }
      setGraph(await res.json());
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e?.message ?? 'No se pudo cargar el grafo');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (drafting) draftRef.current?.focus();
  }, [drafting]);

  // ── Índices derivados ─────────────────────────────────────────────
  const termsById = useMemo(() => {
    const m = new Map<string, GlossaryTerm>();
    for (const t of graph.terms) m.set(t.id, t);
    return m;
  }, [graph.terms]);

  const childrenOf = useMemo(() => {
    const m = new Map<string, GlossaryTerm[]>();
    for (const t of graph.terms) {
      const key = t.parentId ?? `glossary:${t.glossaryId}`;
      const list = m.get(key) ?? [];
      list.push(t);
      m.set(key, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return m;
  }, [graph.terms]);

  const selectedTerm = selectedTermId ? termsById.get(selectedTermId) ?? null : null;

  /** El filtro de búsqueda casa por nombre, FQN y SINÓNIMO — el sinónimo es
   *  justamente lo que hace navegable un glosario grande. Un término que casa
   *  arrastra a sus ancestros, o el árbol lo dejaría inalcanzable. */
  const visibleTermIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const keep = new Set<string>();
    for (const t of graph.terms) {
      const hit = t.name.toLowerCase().includes(q)
        || t.fqn.toLowerCase().includes(q)
        || (t.displayName ?? '').toLowerCase().includes(q)
        || t.synonyms.some(s => s.toLowerCase().includes(q));
      if (!hit) continue;
      keep.add(t.id);
      let cursor = t.parentId;
      while (cursor) {
        if (keep.has(cursor)) break;
        keep.add(cursor);
        cursor = termsById.get(cursor)?.parentId ?? null;
      }
    }
    return keep;
  }, [search, graph.terms, termsById]);

  // ── Filas del árbol ───────────────────────────────────────────────
  const rows = useMemo<TreeRow[]>(() => {
    const out: TreeRow[] = [];
    const searching = visibleTermIds != null;

    const walk = (parentKey: string, depth: number, ancestorContinues: boolean[]) => {
      const kids = (childrenOf.get(parentKey) ?? [])
        .filter(t => !searching || visibleTermIds!.has(t.id));
      kids.forEach((t, i) => {
        const isLast = i === kids.length - 1;
        const grandKids = (childrenOf.get(t.id) ?? [])
          .filter(k => !searching || visibleTermIds!.has(k.id));
        out.push({
          kind: 'term',
          id: t.id,
          label: t.displayName || t.name,
          depth,
          hasChildren: grandKids.length > 0,
          guides: buildGuides(ancestorContinues, isLast),
          status: t.status,
          bindingCount: t.bindingCount,
        });
        // Al buscar se abre todo: esconder un resultado tras un chevron
        // cerrado convierte la búsqueda en un juego de adivinanzas.
        if (grandKids.length && (searching || expanded.has(t.id))) {
          walk(t.id, depth + 1, [...ancestorContinues, !isLast]);
        }
      });
    };

    for (const g of graph.glossaries) {
      const roots = (childrenOf.get(`glossary:${g.id}`) ?? [])
        .filter(t => !searching || visibleTermIds!.has(t.id));
      // Buscando, un glosario sin ningún término que case no pinta nada.
      if (searching && roots.length === 0) continue;
      out.push({
        kind: 'glossary', id: g.id, label: g.displayName || g.name, depth: 0,
        hasChildren: roots.length > 0, guides: [],
      });
      if (roots.length && (searching || expanded.has(`glossary:${g.id}`))) {
        walk(`glossary:${g.id}`, 1, []);
      }
    }
    return out;
  }, [graph.glossaries, childrenOf, expanded, visibleTermIds]);

  const toggle = useCallback((key: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  // ── Canvas ────────────────────────────────────────────────────────
  // Los nodos son de DOS clases a propósito: conceptos (color = estado de
  // aprobación) y assets del Warehouse (verde). Ver las dos clases juntas es
  // lo que convierte el dibujo en un "context graph" y no en un diccionario.
  const { nvlNodes, nvlRels } = useMemo(() => {
    const nodes: NvlNode[] = [];
    const rels: NvlRelationship[] = [];
    const shown = visibleTermIds;

    for (const t of graph.terms) {
      if (shown && !shown.has(t.id)) continue;
      nodes.push({
        id: t.id,
        size: t.id === selectedTermId ? 34 : 26,
        color: TERM_STATUS_META[t.status]?.color ?? '#8b949e',
        caption: t.displayName || t.name,
      } as NvlNode);

      // Jerarquía: padre → hijo.
      if (t.parentId && (!shown || shown.has(t.parentId))) {
        rels.push({
          id: `h:${t.id}`, from: t.parentId, to: t.id,
          caption: '', color: 'rgba(160,170,185,0.30)', width: 1,
        } as NvlRelationship);
      }
    }

    for (const r of graph.relations) {
      if (shown && (!shown.has(r.fromTermId) || !shown.has(r.toTermId))) continue;
      rels.push({
        id: `r:${r.id}`, from: r.fromTermId, to: r.toTermId,
        caption: r.kind === 'related' ? '' : r.kind,
        color: `${SEMANTIC_ACCENT}99`, width: 1.6,
      } as NvlRelationship);
    }

    // Un asset se pinta UNA vez aunque lo referencien varios conceptos —
    // si no, el mismo dato aparecería duplicado por cada binding.
    const assetSeen = new Set<string>();
    for (const b of graph.bindings) {
      if (shown && !shown.has(b.termId)) continue;
      const assetKey = `a:${b.datasetId}`;
      if (!assetSeen.has(assetKey)) {
        assetSeen.add(assetKey);
        nodes.push({
          id: assetKey, size: 22, color: ASSET_COLOR,
          caption: b.datasetName ?? 'asset',
        } as NvlNode);
      }
      rels.push({
        id: `b:${b.id}`, from: b.termId, to: assetKey,
        caption: b.columnName ?? '',
        color: `${ASSET_COLOR}AA`, width: 1.4,
      } as NvlRelationship);
    }

    return { nvlNodes: nodes, nvlRels: rels };
  }, [graph, visibleTermIds, selectedTermId]);

  const mouseCallbacks = useMemo<MouseEventCallbacks>(() => ({
    onPan: true,
    onZoom: true,
    onDrag: true,
    onNodeClick: (node: NvlNode) => {
      // Los nodos de asset no tienen panel propio en S1 — pulsarlos no
      // deselecciona el concepto, que es lo que el usuario está editando.
      if (node.id.startsWith('a:')) return;
      setSelectedTermId(node.id);
    },
  }), []);

  // ── Escrituras ────────────────────────────────────────────────────
  const createTerm = useCallback(async () => {
    if (!drafting) return;
    const name = draftName.trim();
    if (!name) { setDrafting(null); setDraftName(''); return; }

    const res = await fetch('/api/semantic/terms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        glossaryId: drafting.glossaryId,
        parentId: drafting.parentId,
        name,
        // OM exige description; se siembra con un marcador honesto en vez de
        // bloquear la creación rápida desde el árbol. El panel obliga a
        // sustituirlo antes de que el término pueda aprobarse.
        description: 'Sin definir',
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(body?.message ?? 'No se pudo crear el término'); return; }

    setDrafting(null);
    setDraftName('');
    if (drafting.parentId) setExpanded(prev => new Set(prev).add(drafting.parentId!));
    else setExpanded(prev => new Set(prev).add(`glossary:${drafting.glossaryId}`));
    setSelectedTermId(body.id);
    await load();
  }, [drafting, draftName, load]);

  const bindAsset = useCallback(async (picks: WarehousePick[]) => {
    const termId = pickerFor;
    setPickerFor(null);
    if (!termId || picks.length === 0) return;

    const results = await Promise.all(picks.map(p =>
      fetch('/api/semantic/bindings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ termId, datasetId: p.datasetId }),
      }).then(async r => ({ ok: r.ok, body: await r.json().catch(() => ({})) })),
    ));

    const failed = results.filter(r => !r.ok);
    if (failed.length) toast.error(failed[0].body?.message ?? 'No se pudo atar el asset');
    if (failed.length < results.length) toast.success(`${results.length - failed.length} asset(s) atados`);
    await load();
  }, [pickerFor, load]);

  const currentGlossary: Glossary | null = useMemo(() => {
    if (selectedTerm) return graph.glossaries.find(g => g.id === selectedTerm.glossaryId) ?? null;
    if (selectedGlossaryId) return graph.glossaries.find(g => g.id === selectedGlossaryId) ?? null;
    return null;
  }, [selectedTerm, selectedGlossaryId, graph.glossaries]);

  // Cuántos conceptos son consumibles por un agente HOY. Es la única cifra que
  // dice si esta capa sirve para algo: un glosario en borrador no alimenta nada.
  const approvedCount = useMemo(
    () => graph.terms.filter(t => t.status === 'approved').length,
    [graph.terms],
  );

  // ── Render ────────────────────────────────────────────────────────
  return (
    <div style={S.root}>
      <AppTopBar
        icon="graph"
        iconColor={SEMANTIC_ACCENT}
        title="Semantic Context Graph"
        strongBorder
        right={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={S.headerStat}>
              <b style={{ color: TERM_STATUS_META.approved.color }}>{approvedCount}</b>
              {' '}de {graph.terms.length} aprobados
            </span>
            <TopBarButton onClick={() => setCreatingGlossary(true)}>
              <Bp name="add" size={14} /> Nuevo glosario
            </TopBarButton>
          </div>
        }
      />

      <div style={S.body}>
        {/* ── Árbol ─────────────────────────────────────────────── */}
        <div style={S.sidebar}>
          <div style={S.searchWrap}>
            <Bp name="search" size={13} color="var(--ws-text-tertiary, #8b949e)" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar concepto o sinónimo…"
              style={S.searchInput}
            />
          </div>

          <div style={S.tree}>
            {loading && <div style={S.hint}>Cargando…</div>}
            {loadError && <div style={{ ...S.hint, color: '#cf222e' }}>{loadError}</div>}
            {!loading && !loadError && graph.glossaries.length === 0 && (
              <div style={S.empty}>
                <Bp name="book" size={22} color="var(--ws-text-tertiary, #8b949e)" />
                <p style={S.emptyTitle}>Todavía no hay glosarios</p>
                <p style={S.emptyText}>
                  Un glosario agrupa los conceptos de negocio que después se atan a
                  tablas y columnas reales del Warehouse.
                </p>
              </div>
            )}

            {rows.map(row => {
              const key = row.kind === 'glossary' ? `glossary:${row.id}` : row.id;
              const isSelected = row.kind === 'term'
                ? selectedTermId === row.id
                : selectedGlossaryId === row.id && !selectedTermId;
              const isOpen = expanded.has(key) || visibleTermIds != null;

              return (
                <div key={key}>
                  <div
                    className="wtree-row"
                    style={{
                      display: 'flex', alignItems: 'center', height: TREE_ROW_H,
                      paddingRight: 8, cursor: 'pointer', userSelect: 'none',
                      ...(isSelected ? selectionStyle(SEMANTIC_ACCENT) : null),
                    }}
                    onClick={() => {
                      if (row.kind === 'glossary') {
                        setSelectedGlossaryId(row.id);
                        setSelectedTermId(null);
                        toggle(key);
                      } else {
                        setSelectedTermId(row.id);
                        if (row.hasChildren) toggle(key);
                      }
                    }}
                  >
                    <TreeGuides guides={row.guides} />
                    {row.hasChildren
                      ? <TreeChevron open={isOpen} color={SEMANTIC_ACCENT} />
                      : <TreeChevronSpacer />}
                    <span style={{ display: 'inline-flex', marginRight: 7, flexShrink: 0 }}>
                      {row.kind === 'glossary'
                        ? <Bp name="book" size={14} color={SEMANTIC_ACCENT} />
                        : <span style={{
                            width: 8, height: 8, borderRadius: 8, display: 'inline-block',
                            background: TERM_STATUS_META[row.status ?? 'draft'].color,
                          }} />}
                    </span>
                    <span style={S.rowLabel}>{row.label}</span>
                    {!!row.bindingCount && (
                      <span style={S.bindingPill} title={`${row.bindingCount} asset(s) del Warehouse`}>
                        <Bp name="th" size={9} color={ASSET_COLOR} /> {row.bindingCount}
                      </span>
                    )}
                    <button
                      type="button"
                      style={S.rowAdd}
                      title={row.kind === 'glossary' ? 'Nuevo concepto' : 'Nuevo subconcepto'}
                      onClick={e => {
                        e.stopPropagation();
                        const glossaryId = row.kind === 'glossary'
                          ? row.id
                          : termsById.get(row.id)!.glossaryId;
                        setDrafting({ glossaryId, parentId: row.kind === 'term' ? row.id : null });
                        setDraftName('');
                        setExpanded(prev => new Set(prev).add(key));
                      }}
                    >
                      <Bp name="add" size={12} color="var(--ws-text-tertiary, #8b949e)" />
                    </button>
                  </div>

                  {/* Fila de borrador in-situ, justo bajo su futuro padre. */}
                  {drafting
                    && ((row.kind === 'glossary' && drafting.parentId === null && drafting.glossaryId === row.id)
                      || (row.kind === 'term' && drafting.parentId === row.id)) && (
                    <div style={{ display: 'flex', alignItems: 'center', height: TREE_ROW_H, paddingLeft: 16 * (row.depth + 1) + 18 }}>
                      <input
                        ref={draftRef}
                        value={draftName}
                        onChange={e => setDraftName(e.target.value)}
                        onBlur={() => void createTerm()}
                        onKeyDown={e => {
                          if (e.key === 'Enter') void createTerm();
                          if (e.key === 'Escape') { setDrafting(null); setDraftName(''); }
                        }}
                        placeholder="Nombre del concepto"
                        style={S.draftInput}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Canvas ────────────────────────────────────────────── */}
        <div style={S.canvas}>
          {nvlNodes.length === 0 ? (
            <div style={S.canvasEmpty}>
              <Bp name="graph" size={30} color="var(--ws-text-tertiary, #8b949e)" />
              <p style={S.emptyTitle}>El grafo está vacío</p>
              <p style={S.emptyText}>
                Crea un concepto y átalo a una tabla del Warehouse. Cada arista verde
                es lo que le permitirá a un agente saber qué significa ese dato.
              </p>
            </div>
          ) : (
            <InteractiveNvlWrapper
              nodes={nvlNodes}
              rels={nvlRels}
              layout="forceDirected"
              nvlOptions={{
                initialZoom: 0.9,
                minZoom: 0.1,
                maxZoom: 4,
                allowDynamicMinZoom: true,
                renderer: nvlNodes.length > 300 ? 'webgl' : 'canvas',
                disableTelemetry: true,
              }}
              mouseEventCallbacks={mouseCallbacks}
            />
          )}

          <div style={S.legend}>
            {(Object.keys(TERM_STATUS_META) as TermStatus[]).map(s => (
              <span key={s} style={S.legendItem}>
                <i style={{ width: 8, height: 8, borderRadius: 8, background: TERM_STATUS_META[s].color }} />
                {TERM_STATUS_META[s].label}
              </span>
            ))}
            <span style={S.legendItem}>
              <i style={{ width: 8, height: 8, borderRadius: 8, background: ASSET_COLOR }} />
              Asset del Warehouse
            </span>
          </div>
        </div>

        {/* ── Panel de detalle ──────────────────────────────────── */}
        <SemanticTermPanel
          term={selectedTerm}
          glossary={currentGlossary}
          graph={graph}
          onChanged={load}
          onBindAsset={() => selectedTerm && setPickerFor(selectedTerm.id)}
          onSelectTerm={setSelectedTermId}
        />
      </div>

      {creatingGlossary && (
        <CreateGlossaryModal
          onClose={() => setCreatingGlossary(false)}
          onCreated={async id => {
            setCreatingGlossary(false);
            setSelectedGlossaryId(id);
            setExpanded(prev => new Set(prev).add(`glossary:${id}`));
            await load();
          }}
        />
      )}

      {pickerFor && (
        <WarehousePickerModal
          mode="multi"
          title="Atar un asset del Warehouse a este concepto"
          confirmLabel="Atar"
          selectableTypes={['dataset']}
          excludeIds={graph.bindings.filter(b => b.termId === pickerFor).map(b => b.datasetId)}
          onConfirm={picks => void bindAsset(picks)}
          onClose={() => setPickerFor(null)}
        />
      )}
    </div>
  );
}

// ── Estilos ─────────────────────────────────────────────────────────
const S: Record<string, React.CSSProperties> = {
  root: { height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', overflow: 'hidden', fontSize: 13 },
  body: { flex: 1, display: 'flex', minHeight: 0 },
  headerStat: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' },

  sidebar: { width: 300, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderRight: LINE, display: 'flex', flexDirection: 'column', minHeight: 0 },
  searchWrap: { margin: '10px 12px 6px', display: 'flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 6, padding: '3px 8px', flexShrink: 0 },
  searchInput: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 12.5, padding: '3px 0' },
  tree: { flex: 1, overflowY: 'auto', paddingBottom: 12 },
  rowLabel: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12.5 },
  rowAdd: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: 0, padding: 0 },
  bindingPill: { display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, color: 'var(--ws-text-tertiary, #8b949e)', marginRight: 4, flexShrink: 0 },
  draftInput: { flex: 1, marginRight: 10, background: 'var(--ws-bg, rgba(0,0,0,0.35))', border: `1px solid ${SEMANTIC_ACCENT}`, color: 'inherit', fontSize: 12.5, padding: '2px 5px', outline: 'none' },

  canvas: { flex: 1, minWidth: 0, position: 'relative', background: 'var(--ws-canvas, #0d1120)' },
  canvasEmpty: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 32, textAlign: 'center' },
  legend: { position: 'absolute', left: 14, bottom: 12, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', pointerEvents: 'none' },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' },

  hint: { padding: '14px 16px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' },
  empty: { padding: '28px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center' },
  emptyTitle: { margin: 0, fontSize: 13, fontWeight: 600 },
  emptyText: { margin: 0, fontSize: 11.5, lineHeight: 1.55, color: 'var(--ws-text-tertiary, #8b949e)', maxWidth: 300 },
};
