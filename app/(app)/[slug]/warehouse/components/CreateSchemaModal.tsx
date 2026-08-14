// app/(app)/[slug]/warehouse/components/CreateSchemaModal.tsx
// "Create a new schema" — Carbon Modal replacing the hand-styled legacy
// one (components/workspace/tabs/warehouse/CreateSchemaModal.tsx). Same
// validation: client-side duplicate check (case-insensitive) and a
// 128-char cap, mirroring the server's own limits — the server call is
// still the final word, this is only the UX guard.
'use client';

import { useState } from 'react';
import { Modal, TextInput, TextArea, InlineNotification } from '@carbon/react';

const MAX_NAME_LEN = 128;

interface CreateSchemaModalProps {
  open: boolean;
  catalogName: string;
  existingNames: string[];
  ownerEmail?: string | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (name: string, comment: string) => void;
}

export default function CreateSchemaModal({
  open,
  catalogName,
  existingNames,
  ownerEmail,
  busy,
  error,
  onCancel,
  onSubmit,
}: CreateSchemaModalProps) {
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');

  const trimmed = name.trim();
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const isDuplicate = trimmed.length > 0 && taken.has(trimmed.toLowerCase());
  const tooLong = trimmed.length > MAX_NAME_LEN;
  const nameValid = trimmed.length > 0 && !isDuplicate && !tooLong;
  const canCreate = nameValid && !busy;

  const invalidText = isDuplicate
    ? `A schema named "${trimmed}" already exists in ${catalogName || 'this database'}.`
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
      modalHeading="Create a new schema"
      modalLabel={catalogName ? `Database › ${catalogName}` : undefined}
      primaryButtonText={busy ? 'Creating…' : 'Create'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={!canCreate}
      onRequestClose={handleClose}
      onRequestSubmit={submit}
      onSecondarySubmit={handleClose}
    >
      <p>
        A schema is the second layer of the Warehouse namespace (Database › Schema › Table) and is used to organize
        tables, volumes and other objects.
      </p>

      <TextInput
        id="create-schema-name"
        labelText="Schema name"
        placeholder="e.g. sales_curated"
        value={name}
        disabled={busy}
        invalid={trimmed.length > 0 && !nameValid}
        invalidText={invalidText}
        helperText={
          !invalidText ? `Managed under the ${catalogName || 'database'} root — no storage location required.` : undefined
        }
        onChange={(e) => setName(e.target.value)}
      />

      {ownerEmail?.includes('@') && (
        <p>
          Access requests will be sent to <strong>{ownerEmail}</strong>. This can be configured after creation.
        </p>
      )}

      <TextArea
        id="create-schema-comment"
        labelText="Comment"
        placeholder="Add a description for this schema…"
        rows={2}
        value={comment}
        disabled={busy}
        onChange={(e) => setComment(e.target.value)}
      />

      {error && <InlineNotification kind="error" title={error} hideCloseButton lowContrast />}
    </Modal>
  );
}
