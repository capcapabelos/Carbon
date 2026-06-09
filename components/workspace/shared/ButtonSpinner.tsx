// components/workspace/shared/ButtonSpinner.tsx
'use client';

import React from 'react';

/**
 * Inline spinner for primary buttons — drops into the button label slot while
 * an action is in flight (e.g. `{saving ? <ButtonSpinner /> : 'Save'}`).
 * Inherits the button's text color via currentColor so it works on any accent.
 */
export default function ButtonSpinner({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      style={{ display: 'block', animation: 'wsBtnSpin 0.6s linear infinite' }}
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <style>{`@keyframes wsBtnSpin { to { transform: rotate(360deg); } }`}</style>
    </svg>
  );
}
