'use client';
// ============================================================================
// Crear un Glossary (= OM Glossary). Modal mínimo a propósito: los campos que
// OM exige y nada más.
//
// `description` es obligatoria porque OpenMetadata la exige: aceptarla vacía
// aquí sólo aplazaría el fallo hasta la proyección (S2), con el dato ya
// guardado y el usuario en otra pantalla.
// ============================================================================
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { validateEntityName } from '@/lib/semantic/types';

const ACCENT = '#14b8a6';
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

export default function CreateGlossaryModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { nameRef.current?.focus(); }, [mounted]);

  const submit = async () => {
    const nameError = validateEntityName(name.trim());
    if (nameError) { setError(nameError); return; }
    if (!description.trim()) { setError('La descripción es obligatoria — OpenMetadata la exige'); return; }

    setBusy(true);
    try {
      const res = await fetch('/api/semantic/glossaries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body?.message ?? 'No se pudo crear el glosario'); return; }
      onCreated(body.id);
    } finally {
      setBusy(false);
    }
  };

  if (!mounted) return null;

  return createPortal(
    <div style={S.backdrop} onClick={onClose}>
      <div style={S.modal} onClick={e => e.stopPropagation()}>
        <div style={S.head}>
          {renderIconByName('book', 16, ACCENT)}
          <h2 style={S.title}>Nuevo glosario</h2>
        </div>

        <div style={S.body}>
          <label style={S.label}>Nombre</label>
          <input
            ref={nameRef}
            value={name}
            onChange={e => { setName(e.target.value); setError(null); }}
            onKeyDown={e => { if (e.key === 'Enter') void submit(); }}
            placeholder="Negocio"
            style={S.input}
          />
          <p style={S.hint}>Sin puntos: el punto separa niveles del FQN en OpenMetadata.</p>

          <label style={{ ...S.label, marginTop: 14 }}>Descripción</label>
          <textarea
            value={description}
            onChange={e => { setDescription(e.target.value); setError(null); }}
            rows={3}
            placeholder="Qué conceptos agrupa este glosario y para quién."
            style={S.textarea}
          />

          {error && <p style={S.error}>{error}</p>}
        </div>

        <div style={S.footer}>
          <button type="button" style={S.btn} onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="button" style={{ ...S.btn, ...S.btnPrimary }} onClick={() => void submit()} disabled={busy}>
            {busy ? 'Creando…' : 'Crear'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const S: Record<string, React.CSSProperties> = {
  backdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  modal: { width: 460, maxWidth: '94vw', background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', border: LINE, borderRadius: 4, boxShadow: '0 16px 48px rgba(0,0,0,0.5)' },
  head: { display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', borderBottom: LINE },
  title: { margin: 0, fontSize: 14, fontWeight: 600 },
  body: { padding: '16px 18px' },
  label: { display: 'block', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 5 },
  input: { width: '100%', background: 'var(--ws-bg, rgba(0,0,0,0.3))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', fontSize: 13, padding: '6px 9px', outline: 'none' },
  textarea: { width: '100%', background: 'var(--ws-bg, rgba(0,0,0,0.3))', border: '1px solid var(--ws-border, rgba(255,255,255,0.10))', borderRadius: 4, color: 'inherit', fontFamily: 'inherit', fontSize: 12.5, lineHeight: 1.55, padding: '7px 9px', outline: 'none', resize: 'vertical' },
  hint: { margin: '5px 0 0', fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  error: { margin: '12px 0 0', fontSize: 11.5, color: '#cf222e' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: LINE },
  btn: { fontSize: 12, padding: '5px 14px', borderRadius: 4, border: '1px solid var(--ws-border, rgba(255,255,255,0.12))', background: 'var(--ws-bg, rgba(0,0,0,0.25))', color: 'inherit', cursor: 'pointer' },
  btnPrimary: { background: ACCENT, borderColor: ACCENT, color: '#04201d', fontWeight: 600 },
};
