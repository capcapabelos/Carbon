// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/IntegrationsTab.tsx — v1.1
// ═══════════════════════════════════════════════════════════════════
// Wraps the existing IntegracionesClient component as a workspace tab.
// Uses regular import — the parent WorkspaceShell already handles
// lazy loading via dynamic(). Nested dynamic() causes resolution errors.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import IntegracionesClient from '@/app/dashboard/integraciones/IntegracionesClient';

export default function IntegrationsTab() {
  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <IntegracionesClient />
    </div>
  );
}