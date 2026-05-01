// ═══════════════════════════════════════════════════════════════════
// editor/BindingSourceEditor.tsx — Fase 5.4
//
// Editor recursivo del `BindingSource` discriminated union (6 kinds).
// Es la pieza central nueva del UI handshake — habilita OutboundEditor
// (Fase 5.6) para expresar cualquier shape que el backend acepta.
//
// Naturaleza recursiva
// ────────────────────
//   transform.input  → otro <BindingSourceEditor>
//   computed.inputs  → map<string, <BindingSourceEditor>>
//
// Lookup excluido del kind picker (UI v1 — backend tampoco lo
// implementa). Si llega un value con kind='lookup' (legacy/manual),
// muestra placeholder y permite cambiar a otro kind.
//
// Profundidad
// ───────────
// La recursión es teóricamente ilimitada. Por defensa contra UX
// difícil de leer, cap visual a 5 niveles — más profundo se renderiza
// con indentación constante. Nunca lanzamos error por profundidad;
// el backend acepta tan profundo como la canonicalización del hash
// permita (~MB). Para tamaños sanos del usuario eso nunca aplica.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo, lazy, Suspense } from 'react';
import { Plus, X } from 'lucide-react';
import s from './BindingSourceEditor.module.css';
import KindPicker from './widgets/KindPicker';
import OtPropertyPicker from './widgets/OtPropertyPicker';
import CanonicalTypePicker from './widgets/CanonicalTypePicker';
import ContextualTokenPicker from './widgets/ContextualTokenPicker';
import TransformFnPicker from './widgets/TransformFnPicker';
import {
  changeKind,
  defaultBindingSourceFor,
  inputKindFor,
  parseStaticValue,
  renameComputedInput,
  serializeStaticValue,
  setComputedInput,
  updateComputedSource,
  updateContextualSource,
  updatePropertySource,
  updateStaticSource,
  updateTransformSource,
} from './BindingSourceEditor.helpers';
import type {
  BindingSource,
  CanonicalDataType,
} from '@/lib/handshake/types';
import type { OtPropertyView } from '../HandshakePanel';

// Monaco editor cargado on-demand para no inflar el bundle.
const MonacoEditor = lazy(() => import('@monaco-editor/react').then((m) => ({ default: m.default })));

// Cap visual de profundidad — más allá se renderiza sin más indent.
const MAX_VISUAL_DEPTH = 5;

export interface BindingSourceEditorProps {
  /** Valor actual. Si undefined, el editor inicializa con default property. */
  value:    BindingSource | undefined;
  onChange: (next: BindingSource) => void;
  /** OT properties disponibles (para property picker + lookups). */
  otProperties: OtPropertyView[];
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  /** Profundidad actual en la recursión (auto-incrementa al pasar a nested). */
  depth?:    number;
  disabled?: boolean;
}

export default function BindingSourceEditor({
  value, onChange, otProperties,
  primaryKeyColumn, titleColumn,
  depth = 0,
  disabled = false,
}: BindingSourceEditorProps) {
  // Si el caller pasa undefined, inicializamos con property kind.
  const effective = value ?? defaultBindingSourceFor('property');

  const handleKindChange = useCallback((kind: BindingSource['kind']) => {
    onChange(changeKind(effective, kind));
  }, [effective, onChange]);

  const visualDepth = Math.min(depth, MAX_VISUAL_DEPTH);
  const indentStyle = { marginLeft: visualDepth > 0 ? 12 : 0 };

  return (
    <div className={s.bindingEditor} style={indentStyle}>
      <div className={s.bindingHeader}>
        <KindPicker value={effective.kind} onChange={handleKindChange} disabled={disabled} />
      </div>

      <div className={s.bindingBody}>
        {effective.kind === 'property' && (
          <PropertyEditor
            value={effective}
            onChange={onChange}
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            disabled={disabled}
          />
        )}

        {effective.kind === 'static' && (
          <StaticEditor
            value={effective}
            onChange={onChange}
            disabled={disabled}
          />
        )}

        {effective.kind === 'contextual' && (
          <ContextualEditor
            value={effective}
            onChange={onChange}
            disabled={disabled}
          />
        )}

        {effective.kind === 'transform' && (
          <TransformEditor
            value={effective}
            onChange={onChange}
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            depth={depth}
            disabled={disabled}
          />
        )}

        {effective.kind === 'computed' && (
          <ComputedEditor
            value={effective}
            onChange={onChange}
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            depth={depth}
            disabled={disabled}
          />
        )}

        {effective.kind === 'lookup' && (
          <div className={s.lookupPlaceholder}>
            Lookup BindingSource is declared in the schema but not supported in this UI.
            Pick another kind from the dropdown above.
          </div>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Per-kind editors — internal
// ──────────────────────────────────────────────────────────────────

function PropertyEditor({
  value, onChange, otProperties, primaryKeyColumn, titleColumn, disabled,
}: {
  value:    Extract<BindingSource, { kind: 'property' }>;
  onChange: (next: BindingSource) => void;
  otProperties: OtPropertyView[];
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  disabled?: boolean;
}) {
  return (
    <OtPropertyPicker
      value={value.otProperty}
      onChange={(otProperty) => onChange(updatePropertySource(value, { otProperty }))}
      otProperties={otProperties}
      primaryKeyColumn={primaryKeyColumn}
      titleColumn={titleColumn}
      disabled={disabled}
    />
  );
}

function StaticEditor({
  value, onChange, disabled,
}: {
  value:    Extract<BindingSource, { kind: 'static' }>;
  onChange: (next: BindingSource) => void;
  disabled?: boolean;
}) {
  const inputKind = inputKindFor(value.literalType);
  const serialized = serializeStaticValue(value.value, value.literalType);

  const handleValueChange = useCallback((raw: string) => {
    const r = parseStaticValue(raw, value.literalType);
    if (r.ok) {
      onChange(updateStaticSource(value, { value: r.value }));
    }
    // Si parse falla, no actualizamos value — el input mantiene la string
    // y el user ve el error en localValidationError (futuro: error inline).
  }, [value, onChange]);

  const handleTypeChange = useCallback((literalType: CanonicalDataType) => {
    // Al cambiar tipo, mejor reset value a '' que arrastrar coercion ambigua.
    onChange(updateStaticSource(value, { literalType, value: '' }));
  }, [value, onChange]);

  return (
    <div className={s.staticRow}>
      <CanonicalTypePicker
        value={value.literalType}
        onChange={handleTypeChange}
        disabled={disabled}
      />
      <StaticValueInput
        inputKind={inputKind}
        value={serialized}
        onChange={handleValueChange}
        disabled={disabled}
      />
    </div>
  );
}

function StaticValueInput({
  inputKind, value, onChange, disabled,
}: {
  inputKind: ReturnType<typeof inputKindFor>;
  value:    string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  // Local state para JSON textarea — solo persistimos al blur/submit
  // si la string parsea correctamente, para no romper el UX al editar.
  const [localValue, setLocalValue] = React.useState<string>(value);
  React.useEffect(() => { setLocalValue(value); }, [value]);

  if (inputKind === 'boolean') {
    return (
      <select
        className={s.input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      >
        <option value="">— null —</option>
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }

  if (inputKind === 'json') {
    return (
      <textarea
        className={s.textarea}
        rows={3}
        placeholder='{"key": "value"}'
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onBlur={() => onChange(localValue)}
        disabled={disabled}
      />
    );
  }

  const htmlInputType =
    inputKind === 'number'   ? 'number'
    : inputKind === 'date'     ? 'date'
    : inputKind === 'datetime' ? 'datetime-local'
    :                            'text';

  return (
    <input
      type={htmlInputType}
      className={s.input}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    />
  );
}

function ContextualEditor({
  value, onChange, disabled,
}: {
  value:    Extract<BindingSource, { kind: 'contextual' }>;
  onChange: (next: BindingSource) => void;
  disabled?: boolean;
}) {
  return (
    <ContextualTokenPicker
      value={value.token}
      onChange={(token) => onChange(updateContextualSource(value, { token }))}
      disabled={disabled}
    />
  );
}

function TransformEditor({
  value, onChange, otProperties, primaryKeyColumn, titleColumn, depth, disabled,
}: {
  value:    Extract<BindingSource, { kind: 'transform' }>;
  onChange: (next: BindingSource) => void;
  otProperties: OtPropertyView[];
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  depth: number;
  disabled?: boolean;
}) {
  return (
    <div className={s.transformBlock}>
      <TransformFnPicker
        value={value.fn}
        onChange={(fn) => onChange(updateTransformSource(value, { fn }))}
        disabled={disabled}
      />
      <div className={s.nestedLabel}>Input:</div>
      <BindingSourceEditor
        value={value.input}
        onChange={(input) => onChange(updateTransformSource(value, { input }))}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        titleColumn={titleColumn}
        depth={depth + 1}
        disabled={disabled}
      />
    </div>
  );
}

function ComputedEditor({
  value, onChange, otProperties, primaryKeyColumn, titleColumn, depth, disabled,
}: {
  value:    Extract<BindingSource, { kind: 'computed' }>;
  onChange: (next: BindingSource) => void;
  otProperties: OtPropertyView[];
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  depth: number;
  disabled?: boolean;
}) {
  const inputEntries = useMemo(() => Object.entries(value.inputs), [value.inputs]);

  const handleAddInput = useCallback(() => {
    // Genera un nombre único: x, x2, x3, ...
    let i = 1;
    let name = 'x';
    while (name in value.inputs) {
      i += 1;
      name = `x${i}`;
    }
    onChange(setComputedInput(value, name, defaultBindingSourceFor('property')));
  }, [value, onChange]);

  return (
    <div className={s.computedBlock}>
      <div className={s.nestedLabel}>JSONata expression:</div>
      <Suspense fallback={<div className={s.monacoFallback}>Loading editor…</div>}>
        <MonacoEditor
          height="120px"
          defaultLanguage="javascript"
          theme="vs-dark"
          value={value.expression}
          onChange={(v) =>
            onChange(updateComputedSource(value, { expression: v ?? '' }))
          }
          options={{
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontSize: 12,
            lineNumbers: 'off',
            folding: false,
            readOnly: disabled,
          }}
        />
      </Suspense>

      <div className={s.computedInputs}>
        <div className={s.nestedLabel}>
          Inputs ({inputEntries.length})
          <button
            type="button"
            className={s.addInputBtn}
            onClick={handleAddInput}
            disabled={disabled}
            aria-label="Add input"
          >
            <Plus size={12} />
          </button>
        </div>

        {inputEntries.length === 0 && (
          <div className={s.help}>
            Add inputs to reference in your expression as $name.
          </div>
        )}

        {inputEntries.map(([name, source]) => (
          <ComputedInputRow
            key={name}
            name={name}
            source={source}
            onRename={(nextName) =>
              onChange(renameComputedInput(value, name, nextName))
            }
            onChangeSource={(nextSource) =>
              onChange(setComputedInput(value, name, nextSource))
            }
            onRemove={() =>
              onChange(setComputedInput(value, name, null))
            }
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            depth={depth + 1}
            disabled={disabled}
          />
        ))}
      </div>
    </div>
  );
}

function ComputedInputRow({
  name, source, onRename, onChangeSource, onRemove,
  otProperties, primaryKeyColumn, titleColumn, depth, disabled,
}: {
  name:           string;
  source:         BindingSource;
  onRename:       (next: string) => void;
  onChangeSource: (next: BindingSource) => void;
  onRemove:       () => void;
  otProperties:   OtPropertyView[];
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  depth:    number;
  disabled?: boolean;
}) {
  const [localName, setLocalName] = React.useState(name);
  React.useEffect(() => { setLocalName(name); }, [name]);

  const commitRename = useCallback(() => {
    const trimmed = localName.trim();
    if (trimmed && trimmed !== name) onRename(trimmed);
    else setLocalName(name);  // revert
  }, [localName, name, onRename]);

  return (
    <div className={s.computedInputRow}>
      <div className={s.computedInputNameRow}>
        <span className={s.dollarPrefix}>$</span>
        <input
          type="text"
          className={s.inputName}
          value={localName}
          onChange={(e) => setLocalName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          disabled={disabled}
        />
        <button
          type="button"
          className={s.removeBtn}
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove input ${name}`}
        >
          <X size={12} />
        </button>
      </div>
      <BindingSourceEditor
        value={source}
        onChange={onChangeSource}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        titleColumn={titleColumn}
        depth={depth}
        disabled={disabled}
      />
    </div>
  );
}
