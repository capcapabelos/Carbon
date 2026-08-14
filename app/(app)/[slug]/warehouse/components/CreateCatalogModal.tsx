// app/(app)/[slug]/warehouse/components/CreateCatalogModal.tsx
// "Create a new database" — same shape as CreateSchemaModal.tsx (name +
// optional comment, client-side duplicate/length guard mirroring the
// server's own limits). Additionally shows the creator's workspace role,
// read-only, via useWorkspaceRole() — a database is the top-level
// container everything else nests under, so who's allowed to create one
// is worth surfacing at the point of creation rather than only enforcing
// silently.
'use client';

import { useState } from 'react';
import { Modal, TextInput, TextArea, InlineNotification, Tag } from '@carbon/react';
import { useWorkspaceRole, type WorkspaceRole } from '@/lib/hooks/useWorkspaceRole';

const MAX_NAME_LEN = 128;

const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
  guest: 'Guest',
};

interface CreateCatalogModalProps {
  open: boolean;
  existingNames: string[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (name: string, comment: string) => void;
}

export default function CreateCatalogModal({
  open,
  existingNames,
  busy,
  error,
  onCancel,
  onSubmit,
}: CreateCatalogModalProps) {
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const { role, isLoaded: roleLoaded } = useWorkspaceRole();

  const trimmed = name.trim();
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const isDuplicate = trimmed.length > 0 && taken.has(trimmed.toLowerCase());
  const tooLong = trimmed.length > MAX_NAME_LEN;
  const nameValid = trimmed.length > 0 && !isDuplicate && !tooLong;
  const canCreate = nameValid && !busy;

  const invalidText = isDuplicate
    ? `A database named "${trimmed}" already exists.`
    : tooLong
      ? `Name is too long (max ${MAX_NAME_LEN} characters).`
      : undefined;

  const submit = () => {
    if (canCreate) onSubmit(trimmed, comment.trim());
  };

  const handleClose = () => {
    setName('');
    setComment('');
    onCancel();
  };

  return (
    <Modal
      open={open}
      modalHeading="Create a new database"
      primaryButtonText={busy ? 'Creating…' : 'Create'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canCreate}
      onRequestClose={handleClose}
      onRequestSubmit={submit}
      onSecondarySubmit={handleClose}
    >
      <p>A database is the top-level container for the schemas inside it.</p>

      <TextInput
        id="create-catalog-name"
        labelText="Database name"
        placeholder="e.g. sales"
        value={name}
        disabled={busy}
        invalid={trimmed.length > 0 && !nameValid}
        invalidText={invalidText}
        onChange={(e) => setName(e.target.value)}
      />

      <TextArea
        id="create-catalog-comment"
        labelText="Description (optional)"
        placeholder="Add a description for this database…"
        rows={2}
        value={comment}
        disabled={busy}
        onChange={(e) => setComment(e.target.value)}
      />

      {roleLoaded && (
        <p>
          Creating as <Tag type="blue" size="sm">{ROLE_LABEL[role]}</Tag>
        </p>
      )}

      {error && <InlineNotification kind="error" title={error} hideCloseButton lowContrast />}
    </Modal>
  );
}
