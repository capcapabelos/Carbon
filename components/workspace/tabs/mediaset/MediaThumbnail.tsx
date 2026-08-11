'use client';

// components/workspace/tabs/mediaset/MediaThumbnail.tsx
// Type-aware thumbnail for one media-set item. Renderable-in-browser kinds
// (image / pdf first page / video first frame) show their real content; every
// other kind (audio, text, office docs, archives, …) falls back to its family
// glyph + a format chip. `src` points at the RLS-gated bytes endpoint, which
// redirects to a short-lived signed URL — so img/embed/video can load it
// directly. Non-image kinds that the browser can't decode degrade to the glyph
// via onError.

import React, { useEffect, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { PreviewKind } from '@/lib/media/mediaTypes';

interface Props {
  src: string;
  kind: PreviewKind;
  icon: string;
  color: string;
  /** Uppercased extension, e.g. "PDF". Shown as a chip on the glyph fallback. */
  format: string;
  /** Family label, e.g. "Image" — the caption when there is no format. */
  label: string;
  name: string;
  size?: number;
}

function FamilyGlyph({ icon, color, format, label, size }: { icon: string; color: string; format: string; label: string; size: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      {renderIconByName(icon, Math.round(size * 0.26), color)}
      {format ? (
        <span style={{
          fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color,
          background: 'color-mix(in srgb, currentColor 12%, transparent)',
          borderRadius: 3, padding: '2px 6px',
        }}>
          {format}
        </span>
      ) : (
        <span style={{ fontSize: 11.5, color: 'var(--cds-text-secondary)' }}>
          {label || 'File'}
        </span>
      )}
    </div>
  );
}

export default function MediaThumbnail({ src, kind, icon, color, format, label, name, size = 150 }: Props) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);

  const renderable = !!src && !failed && (kind === 'image' || kind === 'pdf' || kind === 'video');
  if (!renderable) {
    return <FamilyGlyph icon={icon} color={color} format={format} label={label} size={size} />;
  }

  if (kind === 'image') {
    return (
      <img
        src={src}
        alt={name}
        onError={() => setFailed(true)}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
      />
    );
  }

  if (kind === 'pdf') {
    // First page, chrome stripped, non-interactive (the card itself is the
    // click target — interaction belongs to the detail view).
    return (
      <embed
        src={`${src}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
        type="application/pdf"
        onError={() => setFailed(true)}
        style={{ width: '100%', height: '100%', pointerEvents: 'none', border: 'none' }}
      />
    );
  }

  // video — first frame as a static poster.
  return (
    <video
      src={`${src}#t=0.1`}
      muted
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', pointerEvents: 'none' }}
    />
  );
}
