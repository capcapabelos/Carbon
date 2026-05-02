// ═══════════════════════════════════════════════════════════════════
// parts/JupyterMenuBar.tsx — File / Edit / View / Run / Kernel / Tabs
// / Settings / Help — top menu strip in MS Fluent style.
// Items render as buttons with hover background; dropdowns land later.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import Image from 'next/image';
import styles from './jupyterMenuBar.module.css';

interface Props {
  onBack?: () => void;
}

const MENU_ITEMS = ['File', 'Edit', 'View', 'Run', 'Kernel', 'Tabs', 'Settings', 'Help'];

export default function JupyterMenuBar({ onBack }: Props) {
  return (
    <div className={styles.bar}>
      <button
        className={styles.brand}
        onClick={onBack}
        title="Back to Jupyter"
        aria-label="Back to Jupyter"
      >
        <Image src="/logos/notebook1.png" alt="" width={18} height={18} quality={100} />
      </button>
      <div className={styles.items}>
        {MENU_ITEMS.map(item => (
          <button key={item} className={styles.item} type="button">
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}
