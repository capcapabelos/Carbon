// app/dashboard/layout.tsx — v2.0 (Workspace paradigm)

'use client';

import WorkspaceShell from '@/components/workspace/WorkspaceShell';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <WorkspaceShell>
      {children}
    </WorkspaceShell>
  );
}