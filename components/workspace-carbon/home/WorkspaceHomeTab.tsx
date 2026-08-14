// components/workspace-carbon/home/WorkspaceHomeTab.tsx
//
// El CONTENEDOR del Home de Workspaces: lo único que hace es traducir el
// catálogo de aplicaciones a acciones reales del shell. Existe aparte de
// `WorkspaceHomeView` a propósito — la vista es pura (props dentro, callbacks
// fuera) y así se puede montar en la ruta de QA o en un test sin arrastrar
// WorkspaceContext ni Clerk detrás.
//
// Se monta desde WorkspaceShell cuando la vista activa es 'workspace-home', que
// es lo que abre Projects › Workspaces en el sidebar de plataforma.
'use client';

import type { ReactElement } from 'react';
import { useRouter } from 'next/navigation';
import { useOrganization } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import WorkspaceHomeView from './WorkspaceHomeView';
import { WORKSPACE_APPS, type WorkspaceAppId } from './appCatalog';

export default function WorkspaceHomeTab(): ReactElement {
  const ws = useWorkspace();
  const router = useRouter();
  const slug = useWorkspaceSlug();
  // `useWorkspace()` no trae el nombre de la organización (ver el `value` de
  // WorkspaceContext en WorkspaceShell.tsx) — se pide directo a Clerk, igual
  // que hace el propio WorkspaceShell para el mismo dato.
  const { organization } = useOrganization();

  // `Record<WorkspaceAppId, …>` es exhaustivo y `WorkspaceAppId` se deriva del
  // catálogo: añadir una app a `WORKSPACE_APPS` ROMPE LA COMPILACIÓN aquí hasta
  // que se le da destino. Ninguna aplicación puede aterrizar en el Home siendo
  // un botón muerto.
  //
  // 'notebooks', 'carbon-flows' y 'streamlit' salen del shell por completo
  // hacia rutas standalone — ninguna pasa ya por vistas legacy del shell
  // (`ws.openJupyter`, `ws.openPipelines`).
  //
  // 'streamlit' apunta al MISMO /notebooks que 'notebooks': no es una app
  // aparte con su propio backend — streamlit_app.py vive como archivo
  // hermano del notebook dentro del mismo árbol de proyecto (ver
  // app/(app)/[slug]/notebooks/seedData.ts). La tarjeta del Home es sólo
  // una segunda puerta de entrada al mismo entorno.
  const LAUNCHERS: Record<WorkspaceAppId, () => void> = {
    notebooks: () => router.push(buildWorkspacePath(slug, '/notebooks')),
    'carbon-flows': () => router.push(buildWorkspacePath(slug, '/dataprep')),
    // `?tab=streamlit` lands the shell on the project's streamlit_app.py
    // tab instead of the notebook — see NotebooksClient.tsx's read of this
    // param. Same route, same environment, different starting tab.
    streamlit: () => router.push(buildWorkspacePath(slug, '/notebooks?tab=streamlit')),
  };

  return (
    <WorkspaceHomeView
      apps={WORKSPACE_APPS}
      onLaunchApp={(id) => LAUNCHERS[id as WorkspaceAppId]?.()}
      onOpenCatalog={() => router.push(buildWorkspacePath(slug, '/warehouse'))}
      onConnectSource={ws.openIntegrations}
      organizationName={organization?.name}
      // `facts` y `catalogIsEmpty` se dejan SIN pasar a propósito: no hay
      // todavía un endpoint que los responda, y la vista está diseñada para que
      // su ausencia no deje hueco. Inventar contadores sería peor que no
      // enseñarlos.
    />
  );
}
