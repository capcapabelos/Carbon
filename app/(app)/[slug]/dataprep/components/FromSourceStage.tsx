// app/(app)/[slug]/dataprep/components/FromSourceStage.tsx
// The "From source" artifact's dedicated Stage content. Two views, both
// embedded in this same 460px panel — nothing here ever pops out to a
// separate overlay or route:
//   1. The full connector list (real registry, real logos — see below).
//   2. Picking a connector swaps in its connection-details fields inline,
//      with a plain back row to return to the list. That's the whole
//      "deep state": local component state, not a navigation.
//
// Field rendering reuses the real credential registry (getCredentialFields
// — the same data ConnectionDetailsStep in the full source wizard reads)
// but keeps its own lightweight layout matching this panel's aesthetic
// (label + info-icon rows) rather than that wizard's Tile-card layout,
// which needs far more width than this column has.
//
// Save is real, not decorative — same contract as SourceSetupWizard's
// step 3 "Continue" + the final connect action, collapsed into one button
// since this view has no steps 1/2/4 to walk through:
//   1. Missing required fields -> "Continue without valid credentials?"
//      modal, same copy/behaviour as the full wizard.
//   2. Otherwise test the connection (/api/integrations/<id>/test); on
//      success, connect for real (/api/integrations/<id>/connect) and
//      hand the connector name + brand logo up via onCreateSourceArtifact
//      so DataPrepClient drops the new artifact on the canvas, stamped
//      with the real connector logo instead of the generic Source glyph.
//   3. Choosing "Continue without adding" in the modal connects anyway,
//      flagged unverified (allowUnverified) — mirrors the wizard exactly.

'use client';

import { useState } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { Tag, TextInput, PasswordInput, Dropdown, Checkbox, NumberInput, Button, Modal } from '@carbon/react';
import { ArrowLeft, Information } from '@carbon/icons-react';
import { IntegrationRegistry, type IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';
import styles from '../dataprep.module.css';

interface FromSourceStageProps {
  onCreateSourceArtifact?: (connectorName: string, logoSrc: string, credentialId: string, service: string) => void;
}

function isFieldVisible(field: CredentialField, values: Record<string, unknown>, allFields: CredentialField[]): boolean {
  if (field.type === 'notice' || field.type === 'stringList') return false;
  if (!field.displayOptions?.show) return true;
  for (const [parent, allowed] of Object.entries(field.displayOptions.show)) {
    const current = values[parent] ?? allFields.find((f) => f.name === parent)?.default;
    if (Array.isArray(allowed) && !allowed.includes(current as never)) return false;
  }
  return true;
}

function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

function ConnectionField({ field, value, onChange }: { field: CredentialField; value: unknown; onChange: (v: unknown) => void }) {
  const label = (
    <span className={styles.fieldLabelRow}>
      <span className={styles.fieldLabel}>{field.displayName}</span>
      {field.description && (
        <span className={styles.fieldHelp} title={field.description}>
          <Information size={14} />
        </span>
      )}
    </span>
  );

  if (field.type === 'boolean') {
    return (
      <Checkbox
        id={`src-field-${field.name}`}
        labelText={field.displayName}
        checked={value === true || value === 'true'}
        onChange={(_e, { checked }) => onChange(checked)}
      />
    );
  }

  if (field.type === 'options' && field.options) {
    const items = field.options as { name: string; value: string }[];
    return (
      <div className={styles.fieldRow}>
        {label}
        <Dropdown
          id={`src-field-${field.name}`}
          size="md"
          titleText=""
          hideLabel
          label={field.displayName}
          items={items}
          itemToString={(item: { name: string } | null) => item?.name ?? ''}
          selectedItem={items.find((i) => i.value === value) ?? null}
          onChange={(d: { selectedItem: { name: string; value: string } | null }) => onChange(d.selectedItem?.value ?? '')}
        />
      </div>
    );
  }

  if (field.type === 'number') {
    return (
      <div className={styles.fieldRow}>
        {label}
        <NumberInput
          id={`src-field-${field.name}`}
          size="md"
          hideLabel
          label={field.displayName}
          value={value === '' || value == null ? 0 : Number(value)}
          onChange={(_e, state) => onChange(state?.value ?? 0)}
        />
      </div>
    );
  }

  const isPassword = field.typeOptions?.password || field.type === 'password';
  const commonProps = {
    id: `src-field-${field.name}`,
    size: 'md' as const,
    hideLabel: true,
    labelText: field.displayName,
    placeholder: field.placeholder,
    value: (value as string) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
  };
  return (
    <div className={styles.fieldRow}>
      {label}
      {isPassword ? <PasswordInput {...commonProps} /> : <TextInput {...commonProps} />}
    </div>
  );
}

function ConnectionDetailsView({
  selected,
  onBack,
  onCreateSourceArtifact,
}: {
  selected: IntegrationDefinition;
  onBack: () => void;
  onCreateSourceArtifact?: (connectorName: string, logoSrc: string, credentialId: string, service: string) => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showCredWarn, setShowCredWarn] = useState(false);

  const allFields = IntegrationRegistry.getCredentialFields(selected.id);
  const visibleFields = allFields.filter((f) => isFieldVisible(f, values, allFields));
  const setField = (name: string, v: unknown) => setValues((prev) => ({ ...prev, [name]: v }));

  const missingRequired = () =>
    visibleFields.filter((f) => f.required && isEmptyValue(values[f.name] ?? f.default));

  const handleTest = async () => {
    setTesting(true);
    try {
      const resp = await fetch(`/api/integrations/${selected.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = await resp.json().catch(() => ({ success: false }));
      if (resp.ok && data?.success) toast.success('Connection verified');
      else toast.error('Could not verify connection', { description: data?.error });
    } catch {
      toast.error('Could not verify connection');
    } finally {
      setTesting(false);
    }
  };

  const doConnect = async (allowUnverified: boolean) => {
    setSaving(true);
    try {
      const connectPath = selected.connectPath || `/api/integrations/${selected.id}/connect`;
      const resp = await fetch(connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentials: values, sourceName: selected.name, allowUnverified }),
      });
      const data = await resp.json().catch(() => ({ success: false }));
      if (!resp.ok || !data.success) {
        toast.error(`Could not connect ${selected.name}`, { description: data.error });
        return;
      }
      toast.success(data.unverified ? `${selected.name} source created` : `${selected.name} connected`, {
        description: data.unverified ? 'Saved without valid credentials — add them later to preview data.' : undefined,
      });
      onCreateSourceArtifact?.(selected.name, selected.logo, data.credentialId, selected.id);
      onBack();
    } catch {
      toast.error(`Could not connect ${selected.name}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (missingRequired().length > 0) {
      setShowCredWarn(true);
      return;
    }
    setSaving(true);
    try {
      const resp = await fetch(`/api/integrations/${selected.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = await resp.json().catch(() => ({ success: false }));
      setSaving(false);
      if (resp.ok && data?.success) await doConnect(false);
      else setShowCredWarn(true);
    } catch {
      setSaving(false);
      setShowCredWarn(true);
    }
  };

  return (
    <div className={styles.sourceStage}>
      <button type="button" className={styles.backRow} onClick={onBack}>
        <ArrowLeft size={16} />
        All sources
      </button>

      <div className={styles.sourceIdentity}>
        <span className={styles.sourceLogo}>
          <Image src={selected.logo} alt="" width={28} height={28} />
        </span>
        <span className={styles.sourceRowText}>{selected.name}</span>
      </div>

      <div className={styles.connectionDetailsHeader}>
        <span className={styles.configSectionTitle}>Connection details</span>
        <div className={styles.connectionDetailsActions}>
          <button type="button" className={styles.linkAction}>Browse connection</button>
          <button type="button" className={styles.linkAction} onClick={handleTest} disabled={testing}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
        </div>
      </div>

      <div className={styles.configSection}>
        {visibleFields.length === 0 ? (
          <p className={styles.stageHint}>No additional credentials are required for {selected.name}.</p>
        ) : (
          visibleFields.map((field) => (
            <ConnectionField
              key={field.name}
              field={field}
              value={values[field.name] ?? field.default}
              onChange={(v) => setField(field.name, v)}
            />
          ))
        )}
      </div>

      <div className={styles.inspectorFooter}>
        <Button kind="secondary" size="lg" className={styles.inspectorCancel} onClick={onBack}>
          Cancel
        </Button>
        <Button kind="primary" size="lg" className={styles.inspectorSave} onClick={handleSave} disabled={saving}>
          {saving ? 'Connecting…' : 'Save'}
        </Button>
      </div>

      <Modal
        open={showCredWarn}
        modalHeading="Continue without valid credentials?"
        primaryButtonText="Continue without adding"
        secondaryButtonText="Cancel"
        onRequestClose={() => setShowCredWarn(false)}
        onSecondarySubmit={() => setShowCredWarn(false)}
        onRequestSubmit={() => {
          setShowCredWarn(false);
          doConnect(true);
        }}
      >
        <p>
          You need valid credentials to connect to {selected.name}. Continuing without them will create the
          source <strong>unverified</strong> — you won&apos;t be able to preview its data until you add them.
        </p>
      </Modal>
    </div>
  );
}

export default function FromSourceStage({ onCreateSourceArtifact }: FromSourceStageProps) {
  const sources = IntegrationRegistry.getOfferable();
  const [selected, setSelected] = useState<IntegrationDefinition | null>(null);

  if (selected) {
    return (
      <ConnectionDetailsView
        selected={selected}
        onBack={() => setSelected(null)}
        onCreateSourceArtifact={onCreateSourceArtifact}
      />
    );
  }

  return (
    <div className={styles.sourceStage}>
      <p className={styles.stageHint}>Connect any source Carbon can federate into the catalog.</p>
      <ul className={styles.sourceList}>
        {sources.map((src) => (
          <li key={src.id}>
            <button
              type="button"
              className={styles.sourceRow}
              disabled={src.isComingSoon}
              onClick={() => setSelected(src)}
            >
              <span className={styles.sourceLogo}>
                <Image src={src.logo} alt="" width={24} height={24} />
              </span>
              <span className={styles.sourceRowText}>{src.name}</span>
              {src.isComingSoon && (
                <Tag type="gray" size="sm">Coming soon</Tag>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
