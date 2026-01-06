"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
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
  pointerWithin
} from '@dnd-kit/core';
import { createPortal } from 'react-dom';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard';

// 1. Definimos qué datos y funciones compartiremos con toda la app
interface WorkflowContextType {
  droppedWorkflow: any | null;
  clearDroppedWorkflow: () => void;
  executeWorkflow: () => void;
}

const WorkflowContext = createContext<WorkflowContextType | undefined>(undefined);

// Animación de caída (la que ya tenías)
const dropAnimation: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: { opacity: '0.4' },
    },
  }),
};

export function WorkflowProvider({ children }: { children: ReactNode }) {
  // 2. Estado GLOBAL del workflow droppeado
  const [droppedWorkflow, setDroppedWorkflow] = useState<any | null>(null);
  
  // Estado local para el elemento que se está arrastrando visualmente
  const [activeWorkflow, setActiveWorkflow] = useState<any | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  // Lógica interna para limpiar
  const clearDroppedWorkflow = () => setDroppedWorkflow(null);
  
  // Lógica interna para ejecutar (puedes expandirla luego)
  const executeWorkflow = () => {
     console.log("Ejecutando:", droppedWorkflow);
     // Aquí podrías llamar a una API global si fuera necesario
  };

  // 3. Handlers de DndKit
  const handleDragStart = (event: DragStartEvent) => {
    if (event.active.data.current) {
      setActiveWorkflow(event.active.data.current);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { over, active } = event;

    // Si soltamos sobre la zona de CiroBar...
    if (over && over.id === 'ciro-drop-zone') {
      console.log("✅ Workflow soltado exitosamente en CiroBar");
      // ACTUALIZAMOS EL ESTADO DEL CONTEXTO
      setDroppedWorkflow(active.data.current);
    }
    
    setActiveWorkflow(null);
  };

  return (
    <WorkflowContext.Provider value={{ droppedWorkflow, clearDroppedWorkflow, executeWorkflow }}>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {children}

        {/* Overlay Visual */}
        {typeof document !== 'undefined' && createPortal(
          <DragOverlay
            dropAnimation={dropAnimation}
            zIndex={99999}
            style={{ pointerEvents: 'none' }}
          >
            {activeWorkflow ? (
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
                  // isDragOverlay={true} // Si tu carta soporta esta prop, úsala
                />
              </div>
            ) : null}
          </DragOverlay>,
          document.body
        )}
      </DndContext>
    </WorkflowContext.Provider>
  );
}

// 4. Hook para consumir los datos en CiroPage/CiroBar
export function useWorkflow() {
  const context = useContext(WorkflowContext);
  if (context === undefined) {
    throw new Error("useWorkflow must be used within a WorkflowProvider");
  }
  return context;
}