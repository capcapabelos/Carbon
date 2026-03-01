// ═══════════════════════════════════════════════════════════════════
// lensdock/details/types.ts — Detail view types
// ═══════════════════════════════════════════════════════════════════

/** A single step in the proposed workflow */
export interface WorkflowStep {
  id: string;
  index: number;
  actionId: string;
  nodeName: string;
  description: string;
  automatable: boolean;
  domain: string;
  /** Status: pending (not run), running, done, error, skipped */
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
}

/** The full workflow derived from an evaluation */
export interface WorkflowDraft {
  evalId: string;
  title: string;
  steps: WorkflowStep[];
  /** Whether the full workflow can run without human intervention */
  fullyAutomatable: boolean;
}

/** A message in the Ciro chat */
export interface CiroMessage {
  id: string;
  role: 'ciro' | 'user';
  content: string;
  /** If Ciro modified the workflow in this message */
  workflowUpdate?: {
    action: 'add_step' | 'remove_step' | 'modify_step' | 'reorder' | 'replace_tool';
    stepId?: string;
    detail: string;
  };
  /** If Ciro learned something about the user */
  learned?: {
    key: string;
    value: string;
  };
  timestamp: string;
}

/** Conversation state for a single evaluation */
export interface CiroConversation {
  evalId: string;
  messages: CiroMessage[];
  isTyping: boolean;
  workflow: WorkflowDraft;
}