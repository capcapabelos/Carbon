// app/(app)/[slug]/catalog/governance/access-control-policies/SecurablePicker.tsx
// Thin ComboBox wrapper over SECURABLE_OPTIONS — the "attach to" object
// picker shared by every policy type's form. `kinds` narrows the list (e.g.
// masking/projection need column names, so they only offer datasets).
'use client';

import { ComboBox } from '@carbon/react';
import { SECURABLE_OPTIONS } from './seedData';
import type { SecurableKind, SecurableOption } from './types';

interface Props {
  id: string;
  titleText: string;
  helperText?: string;
  kinds?: SecurableKind[];
  selectedId: string | null;
  onChange: (id: string | null) => void;
  invalid?: boolean;
  invalidText?: string;
}

export default function SecurablePicker({ id, titleText, helperText, kinds, selectedId, onChange, invalid, invalidText }: Props) {
  const items = kinds ? SECURABLE_OPTIONS.filter((o) => kinds.includes(o.securable.kind)) : SECURABLE_OPTIONS;
  const selected = items.find((o) => o.securable.id === selectedId) ?? null;

  return (
    <ComboBox<SecurableOption>
      id={id}
      titleText={titleText}
      helperText={helperText}
      placeholder="Search catalogs, schemas, tables…"
      items={items}
      itemToString={(item) => item?.path ?? ''}
      selectedItem={selected}
      onChange={(d) => onChange(d.selectedItem?.securable.id ?? null)}
      invalid={invalid}
      invalidText={invalidText}
    />
  );
}
