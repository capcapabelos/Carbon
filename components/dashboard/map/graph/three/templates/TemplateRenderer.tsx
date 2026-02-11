// components/dashboard/map/graph/three/templates/TemplateRenderer.tsx
// Maps template IDs → React components and renders them in SceneViewport
// Handles dynamic loading, error fallback
// v1.0 — Step 6 Part 1

'use client';

import React, { Suspense, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { Html } from '@react-three/drei';
import type { TemplateProps } from './TemplateRegistry';
import type { SelectorResult } from './AISelector';

// ============================================================================
// DYNAMIC TEMPLATE IMPORTS
// ============================================================================

const TemplateComponents: Record<string, React.ComponentType<TemplateProps>> = {};

// Eagerly register available templates
const ConstellationTemplate = dynamic(() => import('./Constellationtemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;
const NetworkTemplate = dynamic(() => import('./Networktemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;
const OrgChartTemplate = dynamic(() => import('./Orgcharttemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;
const SupplyChainTemplate = dynamic(() => import('./Supplychaintemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;
const DataFlowTemplate = dynamic(() => import('./Dataflowtemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;
const Timeline3DTemplate = dynamic(() => import('./Timeline3dtemplate'), { ssr: false }) as unknown as React.ComponentType<TemplateProps>;

// GlobeEngine is handled separately by ViewportSwitch (different props structure)

// ============================================================================
// TEMPLATE MAP
// ============================================================================

const TEMPLATE_MAP: Record<string, React.ComponentType<TemplateProps>> = {
  constellation: ConstellationTemplate,
  network: NetworkTemplate,
  orgchart: OrgChartTemplate,
  supplychain: SupplyChainTemplate,
  dataflow: DataFlowTemplate,
  timeline3d: Timeline3DTemplate,
};

// ============================================================================
// FALLBACK
// ============================================================================

function TemplateFallback() {
  return (
    <Html center>
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '8px',
        color: '#8b8fa3',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: '11px',
      }}>
        <div style={{
          width: '28px',
          height: '28px',
          border: '2px solid rgba(79, 195, 247, 0.2)',
          borderTopColor: '#4FC3F7',
          borderRadius: '50%',
          animation: 'spin 1s linear infinite',
        }} />
        <span>Loading template…</span>
      </div>
    </Html>
  );
}

function TemplateError({ templateId }: { templateId: string }) {
  return (
    <Html center>
      <div style={{
        padding: '12px 20px',
        background: 'rgba(10, 12, 16, 0.9)',
        border: '1px solid rgba(239, 83, 80, 0.3)',
        borderRadius: '8px',
        color: '#ef5350',
        fontFamily: "'DM Sans', sans-serif",
        fontSize: '12px',
        textAlign: 'center',
      }}>
        <div style={{ fontWeight: 600, marginBottom: '4px' }}>Template Error</div>
        <div style={{ color: '#8b8fa3', fontSize: '10px' }}>
          "{templateId}" is not available. Falling back to constellation view.
        </div>
      </div>
    </Html>
  );
}

// ============================================================================
// MAIN RENDERER
// ============================================================================

interface TemplateRendererProps {
  result: SelectorResult;
  entities: TemplateProps['entities'];
  connections: TemplateProps['connections'];
  darkMode: boolean;
  selectedEntityId: string | null;
  onSelectEntity: (id: string) => void;
  qualityLevel?: 'low' | 'medium' | 'high';
}

export default function TemplateRenderer({
  result,
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  qualityLevel = 'medium',
}: TemplateRendererProps) {
  // Look up the component
  const Component = TEMPLATE_MAP[result.templateId];

  // Fallback to constellation if template not found
  const FinalComponent = Component || TEMPLATE_MAP['constellation'];

  if (!FinalComponent) {
    return <TemplateError templateId={result.templateId} />;
  }

  return (
    <Suspense fallback={<TemplateFallback />}>
      <FinalComponent
        entities={entities}
        connections={connections}
        darkMode={darkMode}
        selectedEntityId={selectedEntityId}
        onSelectEntity={onSelectEntity}
        params={result.params}
        qualityLevel={qualityLevel}
      />
    </Suspense>
  );
}

// ============================================================================
// EXPORTS — for registering new templates from external code
// ============================================================================

export function registerTemplate(id: string, component: React.ComponentType<TemplateProps>) {
  TEMPLATE_MAP[id] = component;
}

export function getRegisteredTemplateIds(): string[] {
  return Object.keys(TEMPLATE_MAP);
}