// components/dashboard/canvas/NodePropertiesPanel/components/FxIcon.tsx
// Blueprint JS "function" icon — the fx symbol used in n8n expression fields
// Extracted from @blueprintjs/icons 5.x (16px function icon)
// No library dependency needed

import React from 'react';

interface FxIconProps {
  size?: number;
  color?: string;
  className?: string;
}

export function FxIcon({ size = 16, color = 'currentColor', className }: FxIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill={color}
      className={className}
      aria-hidden="true"
    >
      {/* Blueprint "function" icon — italic f with mathematical styling */}
      <path d="M3.94 11.25h1.2L6.4 6.3h1.26l.24-.96H6.72l.32-1.26c.14-.54.36-.76.84-.76.18 0 .36.04.54.1l.32-1.02A2.71 2.71 0 007.86 2c-1.1 0-1.8.56-2.12 1.82L5.36 5.34H4.28l-.24.96h1.02l-1.12 4.95zm5.08 0h1.2l.6-2.64h.96c1.58 0 2.6-.9 2.6-2.28 0-1-.68-1.64-1.82-1.64h-2.22l-1.32 5.88-.08.4.08.28zm2.08-5.28h.86c.58 0 .88.28.88.78 0 .66-.46 1.08-1.24 1.08h-.96l.46-1.86z" />
    </svg>
  );
}

export default FxIcon;
