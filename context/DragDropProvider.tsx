'use client';

import React, { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  useSensor,
  useSensors,
  PointerSensor,
  DragStartEvent,
  DragEndEvent,
  defaultDropAnimationSideEffects,
  DropAnimation,
  pointerWithin // Algoritmo de colisión
} from '@dnd-kit/core';
import { createPortal } from 'react-dom';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard'; 

interface DragDropProviderProps {
  children: React.ReactNode;
  onDropOnCiroBar: (workflowData: any) => void;
}

const dropAnimation: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: { opacity: '0.4' },
    },
  }),
};

export function DragDropProvider({ children, onDropOnCiroBar }: DragDropProviderProps) {
  const [activeWorkflow, setActiveWorkflow] = useState<any | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8, 
      },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    if (event.active.data.current) {
      setActiveWorkflow(event.active.data.current);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { over, active } = event;
    
    // Debug: Verifica en la consola qué ID se está detectando
    console.log("📍 Drag End - Soltado sobre:", over?.id);

    if (over && over.id === 'ciro-drop-zone') {
      onDropOnCiroBar(active.data.current);
    }
    setActiveWorkflow(null);
  };

  return (
    <DndContext 
      sensors={sensors} 
      collisionDetection={pointerWithin} 
      onDragStart={handleDragStart} 
      onDragEnd={handleDragEnd}
    >
      {children}

      {/* Renderizamos el portal solo en el cliente para evitar errores de hidratación */}
      {typeof document !== 'undefined' && createPortal(
        <DragOverlay 
            dropAnimation={dropAnimation} 
            zIndex={99999}
            // 🛑 CORRECCIÓN CRUCIAL: pointerEvents: 'none'
            // Esto permite que el ratón "atraviese" el overlay y detecte lo que hay debajo (la barra Ciro)
            style={{ pointerEvents: 'none' }}
        >
          {activeWorkflow ? (
            // También aseguramos pointerEvents: 'none' aquí
            <div style={{ width: '340px', cursor: 'grabbing', pointerEvents: 'none' }}> 
               <WorkflowCard
                  workflow={activeWorkflow}
                  isExpanded={false}
                  isExiting={false}
                  processingId={null}
                  onToggleExpand={() => {}}
                  onOpenDetails={() => {}}
                  onDiscard={() => {}}
                  onConfigure={() => {}}
                  onExecute={() => {}}
                  isDragOverlay={true}
               />
            </div>
          ) : null}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
}