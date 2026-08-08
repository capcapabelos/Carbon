// components/sources-carbon/MoveSourceToTrashModal.tsx
// Versión Carbon de MoveSourceToTrashModal — mismo contrato de props, mismo
// comportamiento (async-aware: el padre puede rechazar la promesa y el
// modal se mantiene abierto mostrando el error inline), ahora sobre el
// `Modal` real de Carbon en vez de un overlay + portal a mano.
'use client';

import { useState } from 'react';
import { Modal, InlineNotification } from '@carbon/react';

interface Props {
  /** Nombre mostrado en negrita en el título — p. ej. "Google Calendar". */
  sourceName: string;
  /** Async-aware. El padre desmonta el modal al resolver; si rechaza, el modal muestra el error inline y se re-arma. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export default function MoveSourceToTrashModal({ sourceName, onConfirm, onCancel }: Props) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await onConfirm();
      // El padre nos desmonta al tener éxito.
    } catch (err: any) {
      setError(err?.message || 'Failed to move source to trash');
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open
      danger
      modalHeading="Move to trash?"
      primaryButtonText={isSubmitting ? 'Moving…' : 'Move to trash'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={isSubmitting}
      loadingStatus={isSubmitting ? 'active' : 'inactive'}
      loadingDescription="Moving…"
      onRequestClose={() => { if (!isSubmitting) onCancel(); }}
      onRequestSubmit={submit}
      onSecondarySubmit={onCancel}
    >
      <p>
        Move <strong>{sourceName}</strong> to trash? You will be able to restore it from the
        project&apos;s trash later. The connection, its datasets and syncs will keep working
        normally until you choose to delete the source permanently.
      </p>
      {error && (
        <InlineNotification
          kind="error"
          title="Couldn't move to trash"
          subtitle={error}
          hideCloseButton
          lowContrast
          style={{ marginBlockStart: '1rem' }}
        />
      )}
    </Modal>
  );
}
