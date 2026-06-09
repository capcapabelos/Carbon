// components/workspace/tabs/graphs/GraphTab.tsx
// ═══════════════════════════════════════════════════════════════════
// Graphs — entry point router
// ═══════════════════════════════════════════════════════════════════
//
// Three-state shell:
//   home     → GraphHome (grid of instances + explore + import jobs)
//   graph    → GraphEmptyState (canvas for a single instance)
//   explorer → GraphExplorer (unified schema-level visualization)
// for testing//

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import GraphHome from './home/GraphHome';
import GraphEmptyState from './home/GraphEmptyState';
import GraphExplorer from './explorer/GraphExplorer';

type GraphView = 'home' | 'graph' | 'explorer';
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
  const { userId } = useAuth();
  const { currentView, navigateTo } = useWorkspace();
  const navToken = currentView.id;

  // Breadcrumb deep-link → open Project & Files at the graph's project
  // (root) or a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = (projectId: string, folderId?: string | null) => {
    navigateTo({
      id: 'files',
      type: 'files',
      label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  };

  const [view, setView] = useState<GraphView>(() => {
    if (typeof window !== 'undefined') {
      return (sessionStorage.getItem(`graph_view_${navToken}`) as GraphView) || 'home';
    }
    return 'home';
  });

  useEffect(() => {
    sessionStorage.setItem(`graph_view_${navToken}`, view);
  }, [view, navToken]);

  const [activeGraph, setActiveGraph] = useState<ActiveGraph | null>(null);
  const [homeInitialTab, setHomeInitialTab] = useState<HomeInitialTab | null>(null);
  /** One-shot: File ▸ New graph routes back to the home grid and asks it
   *  to pop the create modal on arrival. Cleared once the home consumes it. */
  const [homeCreateIntent, setHomeCreateIntent] = useState(false);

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

  // File ▸ New graph from inside a graph canvas or the explorer: drop back
  // to the home grid (instances tab) and signal it to open CreateGraphModal.
  const goHomeAndCreate = () => {
    setHomeInitialTab('instances');
    setActiveGraph(null);
    lastDeepKeyRef.current = null;
    setHomeCreateIntent(true);
    setView('home');
  };

  if (view === 'explorer' && userId) {
    return (
      <GraphExplorer
        userId={userId}
        onBack={() => setView('home')}
        onNewGraph={goHomeAndCreate}
      />
    );
  }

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
        onNewGraph={goHomeAndCreate}
        onRenamed={(name) => setActiveGraph((g) => (g ? { ...g, name } : g))}
        onOpenInFiles={openInFiles}
      />
    );
  }

  return (
    <GraphHome
      initialTab={homeInitialTab}
      autoCreate={homeCreateIntent}
      onAutoCreateConsumed={() => setHomeCreateIntent(false)}
      onOpenGraph={(graphId, graphName) => {
        setHomeInitialTab(null);
        setActiveGraph({
          id: graphId ?? '',
          name: graphName || 'Untitled graph',
        });
        setView('graph');
      }}
      onOpenExplorer={() => setView('explorer')}
    />
  );
}
