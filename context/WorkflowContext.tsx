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

// 1. Definimos los datos, incluyendo el nuevo estado de ejecución global
interface WorkflowContextType {
  droppedWorkflow: any | null;
  executingIds: string[]; // IDs que están en proceso de ejecución
  setAsExecuting: (id: string) => void; // Función para bloquear un ID
  removeFromExecuting: (id: string) => void; // Función para desbloquear si es necesario
  clearDroppedWorkflow: () => void;
  executeWorkflow: () => void;
}

const WorkflowContext = createContext<WorkflowContextType | undefined>(undefined);

const dropAnimation: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: { opacity: '0.4' },
    },
  }),
};

export function WorkflowProvider({ children }: { children: ReactNode }) {
  const [droppedWorkflow, setDroppedWorkflow] = useState<any | null>(null);
  const [activeWorkflow, setActiveWorkflow] = useState<any | null>(null);
  
  // 🟢 MEJORA: Estado para rastrear qué workflows están ejecutándose actualmente
  const [executingIds, setExecutingIds] = useState<string[]>([]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  // Helpers para la gestión de estados
  const setAsExecuting = (id: string) => {
    setExecutingIds(prev => [...prev, id]);
  };

  const removeFromExecuting = (id: string) => {
    setExecutingIds(prev => prev.filter(eid => eid !== id));
  };

  const clearDroppedWorkflow = () => setDroppedWorkflow(null);
  
  const executeWorkflow = () => {
     console.log("Ejecutando:", droppedWorkflow);
  };

  const handleDragStart = (event: DragStartEvent) => {
    if (event.active.data.current) {
      setActiveWorkflow(event.active.data.current);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { over, active } = event;

    if (over && over.id === 'ciro-drop-zone') {
      console.log("✅ Workflow soltado exitosamente en CiroBar");
      setDroppedWorkflow(active.data.current);
    }
    
    setActiveWorkflow(null);
  };

  return (
    <WorkflowContext.Provider value={{ 
      droppedWorkflow, 
      executingIds, 
      setAsExecuting, 
      removeFromExecuting,
      clearDroppedWorkflow, 
      executeWorkflow 
    }}>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {children}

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

export function useWorkflow() {
  const context = useContext(WorkflowContext);
  if (context === undefined) {
    throw new Error("useWorkflow must be used within a WorkflowProvider");
  }
  return context;
}