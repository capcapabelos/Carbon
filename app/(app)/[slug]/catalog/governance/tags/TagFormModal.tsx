// app/(app)/[slug]/catalog/governance/tags/TagFormModal.tsx
// Create/edit a tag definition. Same shape as the Warehouse create modals
// (CreateCatalogModal.tsx, CreateSchemaModal.tsx) — duplicate/length guard
// on the name — but two fields, not one: Tag ID (the stable identifier an
// asset's `tags: string[]` would actually reference) and Tag Name (the
// display label). The id auto-slugs from the name until someone edits it
// directly, same "slug field" UX as e.g. Notion/WordPress permalinks —
// after that it stops following the name.
'use client';

import { useState } from 'react';
import { Modal, TextInput, TextArea, FilterableMultiSelect } from '@carbon/react';
import type { CatalogTagDef, TagAssignee } from '../../types';
import { ASSIGNABLE_ROLES } from '../../components/tagTypes';
import { SEED_GROUPS } from '../../seedData';

const MAX_LEN = 40;

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const ASSIGNEE_OPTIONS: TagAssignee[] = [...ASSIGNABLE_ROLES, ...SEED_GROUPS];

interface TagFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initial?: CatalogTagDef | null;
  existingIds: string[];
  onCancel: () => void;
  onSubmit: (data: { id: string; name: string; description: string; assignees: TagAssignee[] }) => void;
}

export default function TagFormModal({ open, mode, initial, existingIds, onCancel, onSubmit }: TagFormModalProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [id, setId] = useState(initial?.id ?? '');
  const [idTouched, setIdTouched] = useState(mode === 'edit');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [assignees, setAssignees] = useState<TagAssignee[]>(initial?.assignees ?? []);

  const trimmedName = name.trim();
  const trimmedId = id.trim().toLowerCase();

  const takenIds = new Set(existingIds.map((v) => v.trim().toLowerCase()));
  const isDuplicateId = trimmedId.length > 0 && trimmedId !== initial?.id.toLowerCase() && takenIds.has(trimmedId);
  const idTooLong = trimmedId.length > MAX_LEN;
  const idValid = trimmedId.length > 0 && !isDuplicateId && !idTooLong;
  const nameValid = trimmedName.length > 0 && trimmedName.length <= MAX_LEN;

  const idInvalidText = isDuplicateId
    ? `A tag with id "${trimmedId}" already exists.`
    : idTooLong
      ? `Id is too long (max ${MAX_LEN} characters).`
      : undefined;

  const canSubmit = nameValid && idValid;

  const handleNameChange = (value: string) => {
    setName(value);
    if (!idTouched) setId(slugify(value));
  };

  const handleIdChange = (value: string) => {
    setIdTouched(true);
    setId(value);
  };

  const submit = () => {
    if (!canSubmit) return;
    onSubmit({ id: trimmedId, name: trimmedName, description: description.trim(), assignees });
  };

  const handleClose = () => {
    setName('');
    setId('');
    setIdTouched(false);
    setDescription('');
    setAssignees([]);
    onCancel();
  };

  return (
    <Modal
      open={open}
      modalHeading={mode === 'create' ? 'Create a new tag' : `Edit "${initial?.name}"`}
      primaryButtonText={mode === 'create' ? 'Create' : 'Save'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canSubmit}
      onRequestClose={handleClose}
      onRequestSubmit={submit}
      onSecondarySubmit={handleClose}
    >
      <p>Tags help people find and classify data assets — apply them from any table, view or volume.</p>

      <TextInput
        id="tag-name"
        labelText="Tag name"
        placeholder="e.g. Personally Identifiable Information"
        value={name}
        invalid={trimmedName.length > MAX_LEN}
        invalidText={`Name is too long (max ${MAX_LEN} characters).`}
        onChange={(e) => handleNameChange(e.target.value)}
      />

      <TextInput
        id="tag-id"
        labelText="Tag ID"
        placeholder="e.g. pii"
        helperText={!idInvalidText ? 'The stable identifier assets reference — auto-filled from the name, editable.' : undefined}
        value={id}
        invalid={id.trim().length > 0 && !idValid}
        invalidText={idInvalidText}
        onChange={(e) => handleIdChange(e.target.value)}
      />

      <TextArea
        id="tag-description"
        labelText="Description (optional)"
        placeholder="What does this tag mean, and when should someone apply it?"
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />

      <FilterableMultiSelect
        id="tag-assignees"
        titleText="Roles or groups that can apply this tag"
        helperText="Leave empty for no restriction — anyone can apply the tag."
        placeholder="Search roles or groups…"
        items={ASSIGNEE_OPTIONS}
        itemToString={(item) => (item ? `${item.label} (${item.kind === 'role' ? 'Role' : 'Group'})` : '')}
        selectedItems={assignees}
        onChange={({ selectedItems }) => setAssignees(selectedItems ?? [])}
      />
    </Modal>
  );
}
