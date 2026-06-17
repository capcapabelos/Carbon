// components/workspace/tabs/projects/MediaSetConfigView.tsx
// Step 2 of the Pipeline Builder media-set upload flow ("Configure upload…").
// The Schema selector offers at most two choices:
//   · the file as-is — its detected media type (Image/Document/Audio/Video),
//     which carries Format constraints (primary + additional input formats);
//   · Multimodal — no format constraints, so only Write mode is configured.
// Multimodal is FORCED when more than one file is staged, or when a single
// file's type isn't one we recognise (.exe, etc.). UI only for now — the
// selection isn't persisted into the pipeline artifact yet.

'use client';

import React, { useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { MEDIA_SCHEMAS, MULTIMODAL, extOf, detectSchemaByName, type MediaSchema } from '@/lib/media/mediaTypes';

function formatLabel(ext: string): string {
  return `${ext.toUpperCase()} (.${ext})`;
}

type WriteMode = 'transactionless' | 'transactional';

const C = {
  body: { padding: 16, background: 'var(--ws-bg)' } as React.CSSProperties,
  sectionLabel: { fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)', margin: '0 0 7px' } as React.CSSProperties,

  selectCard: { display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '9px 12px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, cursor: 'pointer', textAlign: 'left' } as React.CSSProperties,
  selectIconBox: { width: 38, height: 38, borderRadius: 4, background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } as React.CSSProperties,
  selectTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  selectSub: { fontSize: 11.5, color: 'var(--ws-text-tertiary)', marginTop: 1 } as React.CSSProperties,
  selectSubItalic: { fontSize: 11.5, color: 'var(--ws-text-tertiary)', marginTop: 1, fontStyle: 'italic' } as React.CSSProperties,

  dropdown: { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, overflow: 'hidden', padding: 4 } as React.CSSProperties,
  dropItem: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 9px', cursor: 'pointer', borderRadius: 3 } as React.CSSProperties,

  formatCard: { border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)', marginTop: 18 } as React.CSSProperties,
  formatHeader: { padding: '11px 14px', borderBottom: '1px solid var(--ws-border-subtle)', fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  formatBody: { padding: 14 } as React.CSSProperties,
  fieldLabel: { fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  fieldHint: { fontSize: 12, color: 'var(--ws-text-tertiary)', margin: '2px 0 8px' } as React.CSSProperties,
  optionalTag: { color: '#2d72d2', fontWeight: 500 } as React.CSSProperties,
  disabledField: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 11px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', borderRadius: 4, color: 'var(--ws-text-tertiary)', fontSize: 13 } as React.CSSProperties,

  multiBox: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minHeight: 36, padding: '6px 10px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, cursor: 'pointer' } as React.CSSProperties,
  placeholder: { fontSize: 13, color: 'var(--ws-text-tertiary)' } as React.CSSProperties,
  chip: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 4px 2px 8px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', borderRadius: 3, fontSize: 12, color: 'var(--ws-text)' } as React.CSSProperties,
  chipX: { display: 'inline-flex', border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: 0, fontSize: 12, lineHeight: 1 } as React.CSSProperties,

  writeSub: { fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 2 } as React.CSSProperties,
  writeTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  bullets: { margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5 } as React.CSSProperties,
  badge: { fontSize: 11, fontWeight: 600, color: '#2d72d2', background: 'rgba(45,114,210,.12)', borderRadius: 3, padding: '2px 7px' } as React.CSSProperties,

  footer: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '10px 16px', borderTop: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg-elevated)', borderBottomLeftRadius: 4, borderBottomRightRadius: 4 } as React.CSSProperties,
  backBtn: { padding: '7px 16px', fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, cursor: 'pointer' } as React.CSSProperties,
  uploadBtn: { padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff', background: '#2d72d2', border: 'none', borderRadius: 3, cursor: 'pointer' } as React.CSSProperties,
};

function Radio({ selected }: { selected: boolean }) {
  return (
    <span style={{ width: 16, height: 16, borderRadius: '50%', border: `1.5px solid ${selected ? '#2d72d2' : 'var(--ws-border-strong)'}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginLeft: 10, flexShrink: 0 }}>
      {selected && <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#2d72d2' }} />}
    </span>
  );
}

function SchemaRow({ schema }: { schema: MediaSchema }) {
  const multimodal = schema.id === 'multimodal';
  return (
    <>
      <span style={C.selectIconBox}>{renderIconByName(schema.icon, 22, 'var(--ws-text-secondary)')}</span>
      <span style={{ flex: 1 }}>
        <span style={{ display: 'block', ...C.selectTitle }}>{schema.label}</span>
        <span style={{ display: 'block', ...(multimodal ? C.selectSubItalic : C.selectSub) }}>
          {multimodal ? 'No format constraints' : schema.formats.join(', ')}
        </span>
      </span>
    </>
  );
}

function WriteModeCard({
  selected, onSelect, title, subtitle, bullets, recommended,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  bullets: string[];
  recommended?: boolean;
}) {
  return (
    <div
      onClick={onSelect}
      style={{
        border: `1px solid ${selected ? '#2d72d2' : 'var(--ws-border)'}`,
        background: selected ? 'rgba(45,114,210,.05)' : 'var(--ws-bg-elevated)',
        borderRadius: 4, padding: '13px 14px', cursor: 'pointer', marginTop: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <span style={C.writeTitle}>{title}</span>
        <span style={{ flex: 1 }} />
        {recommended && <span style={C.badge}>Recommended</span>}
        <Radio selected={selected} />
      </div>
      <div style={C.writeSub}>{subtitle}</div>
      <ul style={C.bullets}>
        {bullets.map((b) => <li key={b}>{b}</li>)}
      </ul>
    </div>
  );
}

export default function MediaSetConfigView({
  files, onBack, onUpload,
}: {
  files: File[];
  onBack: () => void;
  onUpload: (cfg: { schemaLabel: string; multimodal: boolean }) => void;
}) {
  // Multimodal is forced for multi-file uploads or a single unrecognised file.
  const single = files.length === 1 ? files[0] : null;
  const detected = single ? detectSchemaByName(single.name) : null;
  const options: MediaSchema[] = single && detected ? [detected, MULTIMODAL] : [MULTIMODAL];

  const [schemaId, setSchemaId] = useState(options[0].id);
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [additional, setAdditional] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [writeMode, setWriteMode] = useState<WriteMode>('transactionless');

  const schema = options.find((o) => o.id === schemaId) ?? options[0];
  const isMultimodal = schema.id === 'multimodal';

  // Primary format is the staged file's own format ("the file as-is").
  const primaryExt = single ? extOf(single.name) : '';
  // Footer summary for the spawned media-set node: "PNG image" / "Multimodal".
  const schemaLabel = isMultimodal
    ? 'Multimodal'
    : `${primaryExt.toUpperCase()} ${schema.label.toLowerCase()}`;
  const addOptions = schema.formats.filter(
    (f) => f.toUpperCase() !== primaryExt.toUpperCase() && !additional.includes(f),
  );

  const selectSchema = (id: string) => {
    setSchemaId(id);
    setAdditional([]);
    setSchemaOpen(false);
  };

  return (
    <>
      <div style={C.body}>
        {/* ── Schema ── */}
        <div style={C.sectionLabel}>Schema</div>
        <div style={{ position: 'relative' }}>
          <button
            style={C.selectCard}
            onClick={() => { if (options.length > 1) { setSchemaOpen((o) => !o); setAddOpen(false); } }}
          >
            <SchemaRow schema={schema} />
            {options.length > 1 && renderIconByName('chevron-down', 16, 'var(--ws-text-tertiary)')}
          </button>
          {schemaOpen && (
            <div style={C.dropdown}>
              {options.map((s) => (
                <div
                  key={s.id}
                  style={{ ...C.dropItem, background: s.id === schemaId ? 'var(--ws-bg)' : 'transparent' }}
                  onClick={() => selectSchema(s.id)}
                >
                  <SchemaRow schema={s} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Format (only when the file is stored as-is, i.e. not Multimodal) ── */}
        {!isMultimodal && (
          <div style={C.formatCard}>
            <div style={C.formatHeader}>Format</div>
            <div style={C.formatBody}>
              <div style={C.fieldLabel}>Primary media format</div>
              <div style={C.fieldHint}>Media items will be stored in this format.</div>
              <div style={C.disabledField}>
                <span>{formatLabel(primaryExt)}</span>
                {renderIconByName('chevron-down', 15, 'var(--ws-text-quaternary)')}
              </div>

              <div style={{ marginTop: 16 }}>
                <div style={C.fieldLabel}>Additional media input formats <span style={C.optionalTag}>(optional)</span></div>
                <div style={C.fieldHint}>Media items of these formats will be converted to the primary format upon upload.</div>
                <div style={{ position: 'relative' }}>
                  <div style={C.multiBox} onClick={() => { setAddOpen((o) => !o); setSchemaOpen(false); }}>
                    {additional.length === 0 ? (
                      <span style={C.placeholder}>Select media formats</span>
                    ) : (
                      additional.map((f) => (
                        <span key={f} style={C.chip}>
                          {f}
                          <button
                            style={C.chipX}
                            aria-label={`Remove ${f}`}
                            onClick={(e) => { e.stopPropagation(); setAdditional((prev) => prev.filter((x) => x !== f)); }}
                          >
                            ✕
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  {addOpen && addOptions.length > 0 && (
                    <div style={C.dropdown}>
                      {addOptions.map((f) => (
                        <div
                          key={f}
                          style={{ ...C.dropItem, fontSize: 13, color: 'var(--ws-text)' }}
                          onClick={() => { setAdditional((prev) => [...prev, f]); setAddOpen(false); }}
                        >
                          {f}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Write mode ── */}
        <div style={{ ...C.sectionLabel, marginTop: 18 }}>Write mode</div>
        <WriteModeCard
          selected={writeMode === 'transactionless'}
          onSelect={() => setWriteMode('transactionless')}
          title="Transactionless"
          subtitle="Updates reflected immediately."
          recommended
          bullets={[
            'Writes are immediately reflected per item',
            'Failures are limited to an item',
            'No snapshot concept: deletion and overwrite must happen on per-item basis',
          ]}
        />
        <WriteModeCard
          selected={writeMode === 'transactional'}
          onSelect={() => setWriteMode('transactional')}
          title="Transactional"
          subtitle="Transaction-based guarantees, similar to datasets."
          bullets={[
            'One open transaction at a time per media set',
            'Maximum of 10,000 files written per transaction',
            'No writes committed upon build failure',
            'Supports snapshot and incremental builds',
          ]}
        />
      </div>

      <div style={C.footer}>
        <button style={C.backBtn} onClick={onBack}>Back</button>
        <button style={C.uploadBtn} onClick={() => onUpload({ schemaLabel, multimodal: isMultimodal })}>Upload</button>
      </div>
    </>
  );
}
