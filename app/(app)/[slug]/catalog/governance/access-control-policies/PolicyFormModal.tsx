// app/(app)/[slug]/catalog/governance/access-control-policies/PolicyFormModal.tsx
// Create/edit an access control policy. One modal, four shapes — the Type
// selector switches which fields render below the shared name/description/
// target block. Same "except roles" vocabulary as everywhere else
// (lib/hooks/useWorkspaceRole.ts's WorkspaceRole), not a parallel enum.
'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  TextInput,
  TextArea,
  Select,
  SelectItem,
  RadioButtonGroup,
  RadioButton,
  Toggle,
  ComboBox,
  FilterableMultiSelect,
  Checkbox,
  InlineNotification,
} from '@carbon/react';
import type { WorkspaceRole } from '@/lib/hooks/useWorkspaceRole';
import { findSecurable } from './seedData';
import SecurablePicker from './SecurablePicker';
import {
  POLICY_TYPE_LABEL,
  POLICY_TYPE_DESCRIPTION,
  type AccessPolicyType,
  type AccessControlPolicy,
  type NewAccessControlPolicy,
  type MaskingMode,
  type JoinMode,
} from './types';
import styles from './accessControlPolicies.module.css';

const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner', admin: 'Admin', editor: 'Editor', viewer: 'Viewer', guest: 'Guest',
};
const ROLE_OPTIONS = (Object.keys(ROLE_LABEL) as WorkspaceRole[]).map((r) => ({ id: r, label: ROLE_LABEL[r] }));

const MAX_NAME_LEN = 128;

interface Props {
  open: boolean;
  mode: 'create' | 'edit';
  initial?: AccessControlPolicy | null;
  existingNames: string[];
  onCancel: () => void;
  onSubmit: (data: NewAccessControlPolicy) => void;
}

export default function PolicyFormModal({ open, mode, initial, existingNames, onCancel, onSubmit }: Props) {
  const [type, setType] = useState<AccessPolicyType>(initial?.type ?? 'row');
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [securableId, setSecurableId] = useState<string | null>(initial?.securable.id ?? null);
  const [targetRoles, setTargetRoles] = useState<WorkspaceRole[]>((initial?.targetRoles as WorkspaceRole[]) ?? []);
  const [exceptRoles, setExceptRoles] = useState<WorkspaceRole[]>((initial?.content.exceptRoles as WorkspaceRole[]) ?? []);

  const [predicate, setPredicate] = useState(initial?.type === 'row' ? initial.content.predicate : '');

  const [column, setColumn] = useState(initial?.type === 'masking' ? initial.content.column : '');
  const [masking, setMasking] = useState<MaskingMode>(initial?.type === 'masking' ? initial.content.masking : 'redact');
  const [maskExpr, setMaskExpr] = useState(initial?.type === 'masking' ? initial.content.expression : '');

  const [projMode, setProjMode] = useState<'allow' | 'deny'>(initial?.type === 'projection' ? initial.content.mode : 'deny');
  const [projColumns, setProjColumns] = useState<string[]>(initial?.type === 'projection' ? initial.content.columns : []);

  const [joinMode, setJoinMode] = useState<JoinMode>(initial?.type === 'join' ? initial.content.mode : 'deny');
  const [withAny, setWithAny] = useState(initial?.type === 'join' && initial.content.withDataset === '*');
  const [withDatasetId, setWithDatasetId] = useState<string | null>(
    initial?.type === 'join' && initial.content.withDataset !== '*' ? initial.content.withDataset : null,
  );
  const [joinColumns, setJoinColumns] = useState<string[]>(initial?.type === 'join' ? initial.content.onColumns : []);
  const [reason, setReason] = useState(initial?.type === 'join' ? initial.content.reason : '');

  const target = securableId ? findSecurable(securableId) : undefined;
  const targetColumns = target?.columns ?? [];

  // Column-scoped selections don't survive a target change to a different table.
  useEffect(() => {
    setColumn('');
    setProjColumns([]);
    setJoinColumns([]);
  }, [securableId]);

  const trimmedName = name.trim();
  const takenNames = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const isDuplicateName = trimmedName.length > 0 && trimmedName.toLowerCase() !== initial?.name.toLowerCase() && takenNames.has(trimmedName.toLowerCase());
  const nameValid = trimmedName.length > 0 && trimmedName.length <= MAX_NAME_LEN && !isDuplicateName;

  const targetKinds = type === 'row' ? (['catalog', 'schema', 'dataset'] as const) : (['dataset'] as const);

  const typeValid =
    type === 'row' ? predicate.trim().length > 0
    : type === 'masking' ? column.trim().length > 0 && (masking !== 'expression' || maskExpr.trim().length > 0)
    : type === 'projection' ? projColumns.length > 0
    : /* join */ (withAny || Boolean(withDatasetId));

  const canSubmit = nameValid && Boolean(securableId) && typeValid;

  const handleSubmit = () => {
    if (!canSubmit || !target) return;
    const base = { name: trimmedName, description: description.trim(), enabled, securable: target.securable, targetRoles };

    if (type === 'row') {
      onSubmit({ ...base, type: 'row', content: { predicate: predicate.trim(), exceptRoles } });
    } else if (type === 'masking') {
      onSubmit({ ...base, type: 'masking', content: { column, masking, expression: masking === 'expression' ? maskExpr.trim() : '', exceptRoles } });
    } else if (type === 'projection') {
      onSubmit({ ...base, type: 'projection', content: { mode: projMode, columns: projColumns, exceptRoles } });
    } else {
      onSubmit({
        ...base, type: 'join',
        content: { mode: joinMode, withDataset: withAny ? '*' : (withDatasetId as string), onColumns: joinColumns, reason: reason.trim(), exceptRoles },
      });
    }
  };

  const exceptRolesField = (
    <FilterableMultiSelect
      id="policy-except-roles"
      titleText="Roles exempt from this policy (optional)"
      helperText="Leave empty to apply to everyone, including admins."
      placeholder="Search roles…"
      items={ROLE_OPTIONS}
      itemToString={(item) => item?.label ?? ''}
      selectedItems={ROLE_OPTIONS.filter((o) => exceptRoles.includes(o.id))}
      onChange={({ selectedItems }) => setExceptRoles((selectedItems ?? []).map((i) => i.id))}
    />
  );

  return (
    <Modal
      open={open}
      modalHeading={mode === 'create' ? 'Create policy' : `Edit "${initial?.name}"`}
      primaryButtonText={mode === 'create' ? 'Create policy' : 'Save changes'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canSubmit}
      onRequestClose={onCancel}
      onRequestSubmit={handleSubmit}
      onSecondarySubmit={onCancel}
      size="md"
    >
      <div className={styles.form}>
        <RadioButtonGroup
          name="policy-type"
          orientation="horizontal"
          className={styles.typeGroup}
          valueSelected={type}
          onChange={(selection) => setType(selection as AccessPolicyType)}
          legendText="Policy type"
          disabled={mode === 'edit'}
        >
          <RadioButton labelText={POLICY_TYPE_LABEL.row} value="row" />
          <RadioButton labelText={POLICY_TYPE_LABEL.masking} value="masking" />
          <RadioButton labelText={POLICY_TYPE_LABEL.projection} value="projection" />
          <RadioButton labelText={POLICY_TYPE_LABEL.join} value="join" />
        </RadioButtonGroup>
        <p className={styles.typeHint}>{POLICY_TYPE_DESCRIPTION[type]}</p>

        <TextInput
          id="policy-name"
          labelText="Name"
          placeholder="e.g. US customers only"
          value={name}
          maxLength={MAX_NAME_LEN}
          invalid={name.trim().length > 0 && !nameValid}
          invalidText={isDuplicateName ? `A policy named "${trimmedName}" already exists.` : 'Name is required.'}
          onChange={(e) => setName(e.target.value)}
        />

        <TextArea
          id="policy-description"
          labelText="Description (optional)"
          placeholder="What does this policy do, and why?"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <SecurablePicker
          id="policy-target"
          titleText="Applies to"
          helperText={type === 'row' ? 'A catalog, schema, or table.' : 'A table or view — this policy type needs its columns.'}
          kinds={[...targetKinds]}
          selectedId={securableId}
          onChange={setSecurableId}
        />

        <FilterableMultiSelect
          id="policy-target-roles"
          titleText="Dedicated roles (optional)"
          helperText="Leave empty to scope every role — pick specific roles to narrow who this policy governs at all."
          placeholder="Search roles…"
          items={ROLE_OPTIONS}
          itemToString={(item) => item?.label ?? ''}
          selectedItems={ROLE_OPTIONS.filter((o) => targetRoles.includes(o.id))}
          onChange={({ selectedItems }) => setTargetRoles((selectedItems ?? []).map((i) => i.id))}
        />

        <hr className={styles.divider} />
        <p className={styles.sectionLabel}>{POLICY_TYPE_LABEL[type]} settings</p>

        {type === 'row' && (
          <>
            <TextInput
              id="policy-row-predicate"
              labelText="Predicate"
              placeholder="e.g. country = 'US'"
              value={predicate}
              onChange={(e) => setPredicate(e.target.value)}
            />
            <p className={styles.codeHint}>
              A boolean SQL expression. Rows where it evaluates to <span className={styles.code}>false</span> are
              excluded from every query against this object.
            </p>
            {exceptRolesField}
          </>
        )}

        {type === 'masking' && (
          <>
            <ComboBox
              id="policy-mask-column"
              titleText="Column"
              placeholder={target ? 'Select a column…' : 'Pick a target table first'}
              disabled={!target}
              items={targetColumns}
              selectedItem={column || null}
              onChange={(d) => setColumn(d.selectedItem ?? '')}
            />
            <Select
              id="policy-mask-mode"
              labelText="Masking"
              value={masking}
              onChange={(e) => setMasking(e.target.value as MaskingMode)}
            >
              <SelectItem value="null" text="Null out the value" />
              <SelectItem value="redact" text="Redact (e.g. ****1234)" />
              <SelectItem value="hash" text="Hash (stable, non-reversible)" />
              <SelectItem value="expression" text="Custom SQL expression" />
            </Select>
            {masking === 'expression' && (
              <TextInput
                id="policy-mask-expression"
                labelText="Expression"
                placeholder="e.g. concat(left(column, 2), '***')"
                value={maskExpr}
                onChange={(e) => setMaskExpr(e.target.value)}
              />
            )}
            {exceptRolesField}
          </>
        )}

        {type === 'projection' && (
          <>
            <RadioButtonGroup
              name="policy-proj-mode"
              orientation="horizontal"
              valueSelected={projMode}
              onChange={(selection) => setProjMode(selection as 'allow' | 'deny')}
              legendText="Mode"
            >
              <RadioButton labelText="Allow only these columns" value="allow" />
              <RadioButton labelText="Deny these columns" value="deny" />
            </RadioButtonGroup>
            <FilterableMultiSelect
              id="policy-proj-columns"
              titleText="Columns"
              helperText={target ? undefined : 'Pick a target table first.'}
              placeholder="Search columns…"
              disabled={!target}
              items={targetColumns}
              itemToString={(item) => item ?? ''}
              selectedItems={projColumns}
              onChange={({ selectedItems }) => setProjColumns(selectedItems ?? [])}
            />
            {exceptRolesField}
          </>
        )}

        {type === 'join' && (
          <>
            <RadioButtonGroup
              name="policy-join-mode"
              orientation="horizontal"
              valueSelected={joinMode}
              onChange={(selection) => setJoinMode(selection as JoinMode)}
              legendText="Mode"
            >
              <RadioButton labelText="Deny the join" value="deny" />
              <RadioButton labelText="Require approval" value="require_approval" />
            </RadioButtonGroup>

            <Checkbox
              id="policy-join-any"
              labelText="Applies to joins with ANY other table"
              checked={withAny}
              onChange={(_e, { checked }) => { setWithAny(checked); if (checked) setWithDatasetId(null); }}
            />
            {!withAny && (
              <SecurablePicker
                id="policy-join-with"
                titleText="Other table"
                kinds={['dataset']}
                selectedId={withDatasetId}
                onChange={setWithDatasetId}
              />
            )}

            <FilterableMultiSelect
              id="policy-join-columns"
              titleText="Join columns (optional)"
              helperText="Leave empty to flag any join with the other table, regardless of key."
              placeholder="Search columns…"
              disabled={!target}
              items={targetColumns}
              itemToString={(item) => item ?? ''}
              selectedItems={joinColumns}
              onChange={({ selectedItems }) => setJoinColumns(selectedItems ?? [])}
            />

            <TextInput
              id="policy-join-reason"
              labelText="Reason (optional)"
              placeholder="Why is this join restricted?"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {exceptRolesField}
          </>
        )}

        <hr className={styles.divider} />
        <Toggle id="policy-enabled" labelText="Enabled" toggled={enabled} onToggle={setEnabled} />
        {!enabled && (
          <InlineNotification kind="warning" lowContrast hideCloseButton title="This policy will be created disabled" subtitle="It won't apply anywhere until you enable it." />
        )}
      </div>
    </Modal>
  );
}
