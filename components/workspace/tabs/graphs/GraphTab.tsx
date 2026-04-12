// components/workspace/tabs/graphs/GraphTab.tsx
// ═══════════════════════════════════════════════════════════════════
// Graphs — entry point router
// ═══════════════════════════════════════════════════════════════════
//
// The "twin" concept is gone. This file owns the Graphs section: a
// two-state shell that flips between the home grid (GraphHome) and
// an opened graph (GraphEmptyState → mounts the Sigma canvas).
//
// Deep linking:
//   When another part of the app (Project & Files, search, …)
//   navigates to type='twin' (legacy route key) with
//   deepState={ graphId, graphName },
//   we jump straight into the graph view for that id, skipping the
//   home grid. The home is still rendered when no deep state is
//   provided, or after the user clicks "← Graphs".
//

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import GraphHome from './home/GraphHome';
import GraphEmptyState from './home/GraphEmptyState';

type GraphView = 'home' | 'graph';
type HomeInitialTab = 'instances' | 'explore' | 'jobs';

interface ActiveGraph {
  id: string;
  name: string;
}

interface GraphDeepState {
  graphId?: string;
  graphName?: string;
}

interface Props {
  deepState?: GraphDeepState;
}

export default function GraphTab({ deepState }: Props = {}) {
  // Pull currentView.id from the workspace ctx so we can re-fire the
  // deep-link effect every time the user re-navigates here, even when
  // the target graphId is identical to the current one. The previous
  // dep array `[deepState?.graphId, deepState?.graphName]` was made
  // of primitives, so re-clicking the same recent didn't change the
  // deps and the effect silently no-op'd — that's the "lineage doesn't
  // redirect" symptom users hit when re-opening the same graph.
  const { currentView } = useWorkspace();
  const navToken = currentView.id;

  const [view, setView] = useState<GraphView>('home');
  const [activeGraph, setActiveGraph] = useState<ActiveGraph | null>(null);
  const [homeInitialTab, setHomeInitialTab] = useState<HomeInitialTab | null>(null);

  // ── React to incoming deep links ──
  // The guard ref now tracks `${graphId}@${navToken}` so the same
  // graphId opened via two different navigation events (= two
  // different `currentView.id`s) is treated as two distinct opens.
  // It still dedupes within a single nav (StrictMode double-render,
  // re-renders that don't change navToken).
  const lastDeepKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const id = deepState?.graphId;
    if (!id) return;
    const key = `${id}@${navToken}`;
    if (lastDeepKeyRef.current === key) return;
    lastDeepKeyRef.current = key;
    setActiveGraph({ id, name: deepState?.graphName || 'Untitled graph' });
    setView('graph');
  }, [deepState?.graphId, deepState?.graphName, navToken]);

  if (view === 'graph' && activeGraph) {
    return (
      <GraphEmptyState
        graphId={activeGraph.id}
        graphName={activeGraph.name}
        onBack={() => {
          setView('home');
          setActiveGraph(null);
          lastDeepKeyRef.current = null;
        }}
        onImportDone={() => {
          setHomeInitialTab('jobs');
          setView('home');
          setActiveGraph(null);
          lastDeepKeyRef.current = null;
        }}
      />
    );
  }

  return (
    <GraphHome
      initialTab={homeInitialTab}
      onOpenGraph={(graphId, graphName) => {
        setHomeInitialTab(null);
        setActiveGraph({
          id: graphId ?? '',
          name: graphName || 'Untitled graph',
        });
        setView('graph');
      }}
    />
  );
}
