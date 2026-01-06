'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';

interface WorkflowModalContextType {
  openEditModal: (workflow: any, onSave: (steps: any[]) => Promise<void>) => void;
  closeEditModal: () => void;
  editingWorkflow: any | null;
  saveCallback: ((steps: any[]) => Promise<void>) | null;
}

const WorkflowModalContext = createContext<WorkflowModalContextType | undefined>(undefined);

export function WorkflowModalProvider({ children }: { children: ReactNode }) {
  const [editingWorkflow, setEditingWorkflow] = useState<any | null>(null);
  const [saveCallback, setSaveCallback] = useState<((steps: any[]) => Promise<void>) | null>(null);

  const openEditModal = (workflow: any, onSave: (steps: any[]) => Promise<void>) => {
    setEditingWorkflow(workflow);
    setSaveCallback(() => onSave); // Guardamos la función que ejecutará el guardado
  };

  const closeEditModal = () => {
    setEditingWorkflow(null);
    setSaveCallback(null);
  };

  return (
    <WorkflowModalContext.Provider value={{ openEditModal, closeEditModal, editingWorkflow, saveCallback }}>
      {children}
    </WorkflowModalContext.Provider>
  );
}

export function useWorkflowModal() {
  const context = useContext(WorkflowModalContext);
  if (context === undefined) {
    throw new Error('useWorkflowModal must be used within a WorkflowModalProvider');
  }
  return context;
}