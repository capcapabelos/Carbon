'use client';
// ============================================================================
// Panel de detalle de un concepto del Semantic Context Graph.
//
// Es la superficie de AUTORÍA: la definición, los sinónimos, el estado de
// aprobación y —lo que de verdad importa— los BINDINGS al Warehouse.
//
// Todo lo editable se guarda con PATCH al salir del campo (blur), no con un
// botón "Guardar": curar un glosario es trabajo de muchos toques pequeños, y
// un formulario modal por campo lo haría inviable.
// ============================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { toast } from 'sonner';
import {
  TERM_STATUSES, TERM_STATUS_META, isAgentConsumable,
  type Glossary, type GlossaryTerm, type SemanticGraph, type SyncState, type TermStatus,
} from '@/lib/semantic/types';

const ACCENT = '#14b8a6';
const ASSET_COLOR = '#2D8659';
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

const Bp = ({ name, size = 14, color = 'currentColor' }: { name: string; size?: number; color?: string }) =>
  <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;

/** El estado de proyección se LEE de la fila (nunca se infiere del
 *  control-flow). `local` = OM todavía no existe para esta entidad, que es lo
 *  normal en S1 — por eso no se pinta como un problema. */
const SYNC_META: Record<SyncState, { label: string; color: string; hint: string }> = {
  local:   { label: 'Sólo en Carbon', color: '#8b949e', hint: 'Aún no proyectado a OpenMetadata (fase S2)' },
  pending: { label: 'Pendiente',      color: '#d29922', hint: 'Hay cambios locales sin empujar a OpenMetadata' },
  synced:  { label: 'Sincronizado',   color: '#2D8659', hint: 'Proyectado a OpenMetadata' },
  failed:  { label: 'Falló',          color: '#cf222e', hint: 'El último push a OpenMetadata falló' },
};

interface Props {
  term: GlossaryTerm | null;
  glossary: Glossary | null;
  graph: SemanticGraph;
  onChanged: () => Promise<void> | void;
  onBindAsset: () => void;
  onSelectTerm: (id: string) => void;
}

export default function SemanticTermPanel({ term, glossary, graph, onChanged, onBindAsset, onSelectTerm }: Props) {
  const [description, setDescription] = useState('');
  const [synonymDraft, setSynonymDraft] = useState('');
  const [busy, setBusy] = useState(false);

  // El borrador local se reinicia al cambiar de término: sin esto, la
  // definición del término anterior se quedaría pegada en el textarea.
  useEffect(() => { setDescription(term?.description ?? ''); setSynonymDraft(''); }, [term?.id, term?.description]);

  const patch = useCallback(async (body: Record<string, unknown>) => {
    if (!term) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/semantic/terms/${term.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.message ?? 'No se pudo guardar');
        return;
      }
      await onChanged();
    } finally {
      setBusy(false);
    }
  }, [term, onChanged]);

  const unbind = useCallback(async (bindingId: string) => {
    const res = await fetch(`/api/semantic/bindings/${bindingId}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err?.message ?? 'No se pudo desatar');
      return;
    }
    await onChanged();
  }, [onChanged]);

  if (!term) {
    return (
      <div style={S.panel}>
        <div style={S.placeholder}>
          <Bp name="inbox" size={22} color="var(--ws-text-tertiary, #8b949e)" />
          <p style={S.placeholderText}>
            {glossary
              ? `Glosario "${glossary.displayName || glossary.name}" — elige un concepto para editarlo.`
              : 'Elige un concepto del árbol para ver su definición y sus bindings.'}
          </p>
        </div>
      </div>
    );
  }

  const bindings = graph.bindings.filter(b => b.termId === term.id);
  const relations = graph.relations.filter(r => r.fromTermId === term.id || r.toTermId === term.id);
  const sync = SYNC_META[term.projection.syncState];
  const consumable = isAgentConsumable(term);
  const undefinedDefinition = !term.description || term.description === 'Sin definir';

  return (
    <div style={S.panel}>
      {/* ── Cabecera ─────────────────────────────────────────── */}
      <div style={S.head}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 9, height: 9, borderRadius: 9, background: TERM_STATUS_META[term.status].color, flexShrink: 0 }} />
          <h2 style={S.title}>{term.displayName || term.name}</h2>
        </div>
        <code style={S.fqn} title="fullyQualifiedName — así lo conocerá OpenMetadata">{term.fqn}</code>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <select
            value={term.status}
            disabled={busy}
            onChange={e => void patch({ status: e.target.value as TermStatus })}
            style={S.select}
          >
            {TERM_STATUSES.map(s => (
              <option key={s} value={s}>{TERM_STATUS_META[s].label}</option>
            ))}
          </select>
          <span style={{ ...S.syncBadge, color: sync.color, borderColor: `${sync.color}55` }} title={sync.hint}>
            {sync.label}
          </span>
        </div>

        {/* Sólo `approved` es contexto de primera calidad. Decirlo aquí es lo
            que convierte el estado en una decisión consciente y no en un
            desplegable decorativo. */}
        <p style={{ ...S.note, color: consumable ? ASSET_COLOR : 'var(--ws-text-tertiary, #8b949e)' }}>
          {consumable
            ? 'Los agentes pueden consumir este concepto.'
            : 'Los agentes NO consumen este concepto — sólo los aprobados.'}
        </p>
      </div>

      <div style={S.scroll}>
        {/* ── Definición ─────────────────────────────────────── */}
        <section style={S.section}>
          <h3 style={S.h3}>Definición</h3>
          <textarea
            value={description}
            disabled={busy}
            onChange={e => setDescription(e.target.value)}
            onBlur={() => {
              const v = description.trim();
              if (!v || v === term.description) { setDescription(term.description); return; }
              void patch({ description: v });
            }}
            rows={5}
            placeholder="Qué es este concepto, en lenguaje de negocio. Es LO que lee el agente."
            style={S.textarea}
          />
          {undefinedDefinition && (
            <p style={S.warn}>
              Sin una definición real este concepto no aporta contexto — un agente no
              puede desambiguar con «Sin definir».
            </p>
          )}
        </section>

        {/* ── Sinónimos ──────────────────────────────────────── */}
        <section style={S.section}>
          <h3 style={S.h3}>Sinónimos</h3>
          <p style={S.sectionHint}>
            Cómo llama la gente a esto. Es lo que hace que la pregunta de un agente
            resuelva al concepto correcto.
          </p>
          <div style={S.chips}>
            {term.synonyms.map(s => (
              <span key={s} style={S.chip}>
                {s}
                <button
                  type="button"
                  style={S.chipX}
                  disabled={busy}
                  onClick={() => void patch({ synonyms: term.synonyms.filter(x => x !== s) })}
                >
                  <Bp name="cross" size={9} color="var(--ws-text-tertiary, #8b949e)" />
                </button>
              </span>
            ))}
          </div>
          <input
            value={synonymDraft}
            disabled={busy}
            onChange={e => setSynonymDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter') return;
              const v = synonymDraft.trim();
              if (!v) return;
              setSynonymDraft('');
              void patch({ synonyms: [...term.synonyms, v] });
            }}
            placeholder="Añadir sinónimo y pulsar Enter"
            style={S.input}
          />
        </section>

        {/* ── Bindings — la arista que importa ───────────────── */}
        <section style={S.section}>
          <div style={S.sectionHead}>
            <h3 style={S.h3}>Assets del Warehouse</h3>
            <button type="button" style={S.smallBtn} onClick={onBindAsset}>
              <Bp name="add" size={11} color={ASSET_COLOR} /> Atar
            </button>
          </div>

          {bindings.length === 0 ? (
            <p style={S.sectionHint}>
              Sin ataduras. Mientras un concepto no apunte a datos reales, es una
              definición de diccionario, no una capa semántica.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {bindings.map(b => (
                <div key={b.id} style={S.bindingRow}>
                  <Bp name="th" size={13} color={ASSET_COLOR} />
                  <span style={S.bindingName} title={[b.catalogName, b.schemaName, b.datasetName].filter(Boolean).join('.')}>
                    {[b.catalogName, b.schemaName, b.datasetName].filter(Boolean).join('.') || b.datasetId}
                    {b.columnName && <span style={S.bindingCol}>.{b.columnName}</span>}
                  </span>
                  <button type="button" style={S.rowX} title="Desatar" onClick={() => void unbind(b.id)}>
                    <Bp name="cross" size={11} color="var(--ws-text-tertiary, #8b949e)" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── Relaciones ─────────────────────────────────────── */}
        <section style={S.section}>
          <h3 style={S.h3}>Conceptos relacionados</h3>
          {relations.length === 0 ? (
            <p style={S.sectionHint}>Sin relaciones.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {relations.map(r => {
                const otherId = r.fromTermId === term.id ? r.toTermId : r.fromTermId;
                const other = graph.terms.find(t => t.id === otherId);
                return (
                  <button
                    key={r.id}
                    type="button"
                    style={S.relationRow}
                    onClick={() => onSelectTerm(otherId)}
                  >
                    <span style={{ width: 7, height: 7, borderRadius: 7, background: TERM_STATUS_META[other?.status ?? 'draft'].color, flexShrink: 0 }} />
                    <span style={S.bindingName}>{other?.displayName || other?.name || otherId}</span>
                    <span style={S.relKind}>{r.kind}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* ── Procedencia ────────────────────────────────────── */}
        <section style={S.section}>
          <h3 style={S.h3}>Detalles</h3>
          <dl style={S.dl}>
            <dt style={S.dt}>Glosario</dt>
            <dd style={S.dd}>{glossary?.displayName || glossary?.name || '—'}</dd>
            <dt style={S.dt}>Creado por</dt>
            <dd style={S.dd}>{term.createdBy ?? '—'}</dd>
            <dt style={S.dt}>Actualizado</dt>
            <dd style={S.dd}>{new Date(term.updatedAt).toLocaleString()}</dd>
            <dt style={S.dt}>OpenMetadata</dt>
            <dd style={S.dd}>{term.projection.omFqn ?? '—'}</dd>
          </dl>
          {term.projection.syncError && (
            <p style={{ ...S.warn, color: '#cf222e' }}>{term.projection.syncError}</p>
          )}
        </section>
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  panel: { width: 340, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderLeft: LINE, display: 'flex', flexDirection: 'column', minHeight: 0 },
  placeholder: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 28, textAlign: 'center' },
  placeholderText: { margin: 0, fontSize: 11.5, lineHeight: 1.55, color: 'var(--ws-text-tertiary, #8b949e)' },

  head: { padding: '16px 18px 14px', borderBottom: LINE, flexShrink: 0 },
  title: { margin: 0, fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  fqn: { display: 'block', marginTop: 5, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  select: { background: 'var(--ws-bg, rgba(0,0,0,0.3))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', fontSize: 11.5, padding: '3px 6px', outline: 'none' },
  syncBadge: { fontSize: 10, padding: '2px 7px', border: '1px solid', borderRadius: 999 },
  note: { margin: '9px 0 0', fontSize: 10.5, lineHeight: 1.45 },

  scroll: { flex: 1, overflowY: 'auto', padding: '4px 18px 24px' },
  section: { paddingTop: 16 },
  sectionHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  h3: { margin: '0 0 6px', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)' },
  sectionHint: { margin: '0 0 8px', fontSize: 11, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  warn: { margin: '7px 0 0', fontSize: 10.5, lineHeight: 1.5, color: '#d29922' },

  textarea: { width: '100%', background: 'var(--ws-bg, rgba(0,0,0,0.3))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', fontFamily: 'inherit', fontSize: 12.5, lineHeight: 1.55, padding: '7px 9px', outline: 'none', resize: 'vertical' },
  input: { width: '100%', background: 'var(--ws-bg, rgba(0,0,0,0.3))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', fontSize: 12, padding: '5px 8px', outline: 'none' },

  chips: { display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 7 },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, background: `${ACCENT}1f`, border: `1px solid ${ACCENT}44`, borderRadius: 999, padding: '2px 5px 2px 9px' },
  chipX: { display: 'flex', alignItems: 'center', border: 'none', background: 'transparent', cursor: 'pointer', padding: 2 },

  smallBtn: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', padding: '3px 8px', cursor: 'pointer', marginBottom: 6 },
  bindingRow: { display: 'flex', alignItems: 'center', gap: 7, background: 'var(--ws-bg, rgba(0,0,0,0.22))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 4, padding: '5px 7px' },
  bindingName: { flex: 1, minWidth: 0, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  bindingCol: { color: ASSET_COLOR },
  rowX: { display: 'flex', alignItems: 'center', border: 'none', background: 'transparent', cursor: 'pointer', padding: 2, flexShrink: 0 },
  relationRow: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', textAlign: 'left', background: 'var(--ws-bg, rgba(0,0,0,0.22))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 4, padding: '5px 7px', color: 'inherit', cursor: 'pointer' },
  relKind: { fontSize: 10, color: 'var(--ws-text-tertiary, #8b949e)', flexShrink: 0 },

  dl: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', margin: 0 },
  dt: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' },
  dd: { margin: 0, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
};
