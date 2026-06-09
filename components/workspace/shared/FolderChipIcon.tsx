// components/workspace/shared/FolderChipIcon.tsx
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

/**
 * The official Project & Files folder icon — single source of truth so every
 * dialog, chip and browse button matches the Files table and
 * ProjectLocationPicker. `folder-open` for a folder (and as the generic folder
 * affordance when no folderId is given); `projects` only when folderId is
 * explicitly `null` (project root). Always the canonical gold `#E8A838`
 * (see FILE_TYPE_ICONS).
 */
export default function FolderChipIcon({
  folderId,
  size = 16,
  className,
}: { folderId?: string | null; size?: number; className?: string }) {
  return (
    <span className={className} style={{ display: 'inline-flex', flexShrink: 0 }}>
      {renderIconByName(folderId === null ? 'projects' : 'folder-open', size, '#E8A838')}
    </span>
  );
}
