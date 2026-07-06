'use client';
// ============================================================================
// components/workspace/tabs/warehouse/CreateSchemaModal.tsx
// ============================================================================
// Modal "Create a new schema" (Unity-Catalog-style) para el Warehouse.
//   Segunda capa del namespace: Catalog › Schema › Table/Volume.
// La sección "Storage location" del original se OMITE a propósito: el schema
// se materializa por defecto en el root del catalog (managed location), así
// que solo pedimos nombre + comment.
//   onSubmit(name, comment) → el padre hace POST /api/dataspace/schemas y recarga.
// Se monta vía portal a document.body para escapar el overflow del shell.
// ============================================================================
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

const ACCENT = '#a0522d';
// Verde del botón "New project" de Project & Files (.newProjectBtn).
const GREEN = '#238551';
const GREEN_HOVER = '#1c6e42';

function Bp({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />;
}

interface Props {
  /** Nombre del catalog contenedor — se muestra en la descripción y el hint de location. */
  catalogName: string;
  /** Nombres de schemas que YA existen en este catalog — para bloquear duplicados en cliente. */
  existingNames?: string[];
  /** Destinatario de los access requests (owner del catalog). Si falta, se oculta la línea. */
  ownerEmail?: string | null;
  /** El padre marca busy mientras corre el POST (deshabilita inputs + spinner en Create). */
  busy?: boolean;
  /** Mensaje de error del servidor (nombre duplicado, etc.). */
  error?: string | null;
  onCancel: () => void;
  onSubmit: (name: string, comment: string) => void;
}

export default function CreateSchemaModal({ catalogName, existingNames = [], ownerEmail, busy = false, error, onCancel, onSubmit }: Props) {
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');

  // Validación en vivo del nombre (case-insensitive, como cualquier identificador de
  // namespace). El servidor tiene el unique index como red final; esto es el guard UX.
  const trimmed = name.trim();
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const isDuplicate = trimmed.length > 0 && taken.has(trimmed.toLowerCase());
  const tooLong = trimmed.length > 128;
  const nameValid = trimmed.length > 0 && !isDuplicate && !tooLong;

  const canCreate = nameValid && !busy;
  const submit = () => { if (canCreate) onSubmit(trimmed, comment.trim()); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
    // Enter en el input de nombre confirma; en el textarea deja escribir saltos de línea.
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') { e.preventDefault(); submit(); }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div data-create-schema-modal style={S.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <style>{MODAL_CSS}</style>
      <div style={S.modal} onKeyDown={onKeyDown}>
        {/* Header */}
        <div style={S.header}>
          <h2 style={S.title}>Create a new schema</h2>
          <button className="csm-close" style={S.closeBtn} onClick={onCancel} disabled={busy} aria-label="Close">
            <Bp name="cross" size={16} color="var(--ws-text-tertiary,#8b949e)" />
          </button>
        </div>
        <p style={S.subtitle}>
          A schema is the second layer of the Warehouse namespace (<span style={S.crumb}>Catalog&nbsp;›&nbsp;Schema&nbsp;›&nbsp;Table</span>)
          and is used to organize tables, volumes and other objects.
        </p>

        {/* Body */}
        <div style={S.body}>
          {/* Schema name */}
          <div style={S.field}>
            <label style={S.label}>Schema name<span style={S.req}>*</span></label>
            <div style={{ ...S.inputWrap, ...(trimmed.length === 0 ? {} : nameValid ? S.inputWrapOk : S.inputWrapError) }}>
              <input
                autoFocus
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. sales_curated"
                style={S.input}
                spellCheck={false}
              />
              {trimmed.length > 0 && (
                <span style={S.statusIcon}>
                  {nameValid
                    ? <Bp name="tick-circle" size={16} color="#3fb950" />
                    : <Bp name="cross-circle" size={16} color="#f85149" />}
                </span>
              )}
            </div>
            {isDuplicate ? (
              <div style={S.invalidMsg}>
                A schema named “{trimmed}” already exists in <b>{catalogName || 'this catalog'}</b>.
              </div>
            ) : tooLong ? (
              <div style={S.invalidMsg}>Name is too long (max 128 characters).</div>
            ) : (
              <div style={S.hint}>
                Managed under the <b style={{ color: 'var(--ws-text-secondary,#c9d1d9)' }}>{catalogName || 'catalog'}</b> root — no storage location required.
              </div>
            )}
          </div>

          {/* Access requests — solo si el owner es un email de verdad (no un UUID de created_by). */}
          {ownerEmail && ownerEmail.includes('@') && (
            <div style={S.field}>
              <label style={S.label}>Access requests</label>
              <div style={S.hint}>
                Requests will be sent to <b style={{ color: 'var(--ws-text-secondary,#c9d1d9)' }}>{ownerEmail}</b>. This can be configured after creation.
              </div>
            </div>
          )}

          {/* Comment */}
          <div style={S.field}>
            <label style={S.label}>Comment</label>
            <textarea
              value={comment}
              disabled={busy}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Add a description for this schema…"
              rows={2}
              style={S.textarea}
            />
          </div>

          {error && (
            <div style={S.error}>
              <Bp name="error" size={13} color="#f85149" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={S.footer}>
          <button className="csm-cancel" style={S.cancelBtn} onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="csm-create" style={{ ...S.createBtn, ...(canCreate ? {} : S.createBtnDisabled) }} onClick={submit} disabled={!canCreate}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const S: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(1.5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 20 },
  modal: { width: 600, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', background: 'var(--ws-chrome, #252d38)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, boxShadow: '0 24px 64px rgba(0,0,0,0.55)', color: 'var(--ws-text, #f5f5f7)', padding: '16px 22px 14px' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  title: { fontSize: 17, fontWeight: 700, margin: 0, letterSpacing: '-0.02em' },
  closeBtn: { background: 'transparent', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 2, display: 'flex', flexShrink: 0, marginTop: -2 },
  subtitle: { fontSize: 12, lineHeight: 1.45, color: 'var(--ws-text-tertiary, #8b949e)', margin: '5px 0 0' },
  crumb: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, color: 'var(--ws-text-secondary, #c9d1d9)' },
  body: { marginTop: 13, display: 'flex', flexDirection: 'column', gap: 11 },
  field: { display: 'flex', flexDirection: 'column', gap: 5 },
  label: { fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #f5f5f7)' },
  req: { color: ACCENT, marginLeft: 2 },
  inputWrap: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, padding: '0 10px' },
  inputWrapOk: { borderColor: '#3fb95088' },
  inputWrapError: { borderColor: '#f8514988' },
  input: { flex: 1, minWidth: 0, background: 'transparent', border: 'none', color: 'inherit', fontSize: 13, padding: '7px 0', outline: 'none' },
  statusIcon: { display: 'flex', flexShrink: 0 },
  textarea: { background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, color: 'inherit', fontSize: 13, padding: '7px 10px', outline: 'none', resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.45 },
  hint: { fontSize: 11.5, lineHeight: 1.45, color: 'var(--ws-text-tertiary, #8b949e)' },
  invalidMsg: { fontSize: 11.5, lineHeight: 1.45, color: '#f85149' },
  error: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: '#f85149', background: '#f8514915', border: '1px solid #f8514933', borderRadius: 3, padding: '7px 10px' },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 15 },
  cancelBtn: { background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.14))', borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '7px 15px', cursor: 'pointer' },
  createBtn: { background: GREEN, color: '#fff', border: `1px solid ${GREEN}`, borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '7px 17px', cursor: 'pointer' },
  createBtnDisabled: { opacity: 0.45, cursor: 'not-allowed' },
};

const MODAL_CSS = `
.csm-close:hover:not(:disabled) { background: rgba(255,255,255,0.08); }
.csm-cancel:hover:not(:disabled) { background: rgba(255,255,255,0.06); }
.csm-create:hover:not(:disabled) { background: ${GREEN_HOVER}; border-color: ${GREEN_HOVER}; }
`;
