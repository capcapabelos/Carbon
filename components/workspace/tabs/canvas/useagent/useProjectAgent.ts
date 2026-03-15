// components/workspace/tabs/canvas/useagent/useProjectAgent.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Project Agent Hook — Manages the selected canvas agent for a project.
//
// Responsibilities:
// 1. Fetch available canvas-agent models (training runs with canvas:orchestrator tag + status ready)
// 2. Persist the selected model per project (localStorage key + optional meta update)
// 3. Provide the AgentConfig ready for useCanvasAgent
// 4. Track whether chat sidebar should be visible
//
// The selection lives at the PROJECT level (folder), not the sheet level.
// ═══════════════════════════════════════════════════════════════════════════════

import { useState, useCallback, useEffect } from 'react';
import type { AgentConfig } from '@/lib/canvas/agent/agent-protocol.types';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CanvasAgentModel {
  /** Training run ID (used for key resolution) */
  trainingRunId: string;
  /** Fine-tuned model ID from the provider */
  modelId: string;
  /** Provider: openai | google | together */
  provider: 'openai' | 'google' | 'together';
  /** Human-readable name (purpose title) */
  name: string;
  /** The mission text */
  mission?: string;
  /** Operating mode */
  mode: 'supervised' | 'collaborative' | 'autonomous';
  /** Full system prompt */
  systemPrompt: string;
  /** All purpose tags */
  tags: string[];
  /** Base model name (for display) */
  baseModel?: string;
  /** When the training completed */
  completedAt?: string;
}

interface UseProjectAgentOptions {
  /** The project folder ID */
  projectFolderId: string | null;
  /** User ID */
  userId: string;
}

interface UseProjectAgentReturn {
  /** Available canvas-agent models for this user */
  availableModels: CanvasAgentModel[];
  /** Whether we're loading available models */
  isLoadingModels: boolean;
  /** The currently selected model for this project (null = none) */
  selectedModel: CanvasAgentModel | null;
  /** The AgentConfig derived from the selected model (ready for useCanvasAgent) */
  agentConfig: AgentConfig | null;
  /** Whether an agent is active for this project */
  hasAgent: boolean;
  /** Select a model for this project */
  selectModel: (model: CanvasAgentModel) => void;
  /** Clear the selected model */
  clearModel: () => void;
  /** Refresh available models list */
  refreshModels: () => Promise<void>;
  /** Whether the chat sidebar is open */
  isChatOpen: boolean;
  /** Toggle chat sidebar */
  setChatOpen: (open: boolean) => void;
}

// ─── Persistence ────────────────────────────────────────────────────────────

const STORAGE_PREFIX = 'canvas-agent-selection:';

function getStorageKey(folderId: string): string {
  return `${STORAGE_PREFIX}${folderId}`;
}

function saveSelection(folderId: string, trainingRunId: string): void {
  try {
    localStorage.setItem(getStorageKey(folderId), trainingRunId);
  } catch { /* localStorage may be unavailable */ }
}

function loadSelection(folderId: string): string | null {
  try {
    return localStorage.getItem(getStorageKey(folderId));
  } catch { return null; }
}

function clearSelection(folderId: string): void {
  try {
    localStorage.removeItem(getStorageKey(folderId));
  } catch { /* ignore */ }
}

// ─── Parse helpers ──────────────────────────────────────────────────────────

function extractModeFromTags(tags: string[], taskType?: string): AgentConfig['mode'] {
  for (const tag of tags) {
    if (tag === 'canvas:mode:supervised') return 'supervised';
    if (tag === 'canvas:mode:autonomous') return 'autonomous';
    if (tag === 'canvas:mode:collaborative') return 'collaborative';
  }
  // Fallback: extract from taskType (canvas-agent:collaborative → collaborative)
  if (taskType) {
    const modePart = taskType.split(':')[1];
    if (modePart === 'supervised' || modePart === 'autonomous' || modePart === 'collaborative') {
      return modePart;
    }
  }
  return 'collaborative';
}

function extractMissionFromPrompt(systemPrompt: string): string | undefined {
  const match = systemPrompt.match(
    /\[Agent Mission\]\s*([\s\S]*?)(?:\[Output Format\]|$)/
  );
  return match?.[1]?.trim() || undefined;
}

// ─── Hook ───────────────────────────────────────────────────────────────────

export function useProjectAgent(options: UseProjectAgentOptions): UseProjectAgentReturn {
  const { projectFolderId, userId } = options;

  const [availableModels, setAvailableModels] = useState<CanvasAgentModel[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [selectedModel, setSelectedModel] = useState<CanvasAgentModel | null>(null);
  const [isChatOpen, setChatOpen] = useState(false);

  // ── Fetch available canvas-agent models ──────────────────────────────────
  const refreshModels = useCallback(async () => {
    if (!userId) return;
    setIsLoadingModels(true);

    try {
      // Fetch all training runs for this user
      // API uses scope=training_runs, returns { runs: [...] }
      const res = await fetch(
        `/api/projects?userId=${userId}&scope=training_runs`,
        { headers: { 'X-User-Id': userId } }
      );

      if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

      const result = await res.json();
      const runs = result.runs || [];

      console.log('[useProjectAgent] API response:', { 
        runCount: runs.length, 
        keys: Object.keys(result),
        firstRunMeta: runs[0]?.metadata ? {
          status: runs[0].metadata.status,
          purposeCount: runs[0].metadata.purposes?.length,
          firstPurpose: runs[0].metadata.purposes?.[0] ? {
            title: runs[0].metadata.purposes[0].title,
            taskType: runs[0].metadata.purposes[0].taskType || runs[0].metadata.purposes[0].task_type,
            hasTags: !!(runs[0].metadata.purposes[0].tags?.length),
            tags: runs[0].metadata.purposes[0].tags,
          } : 'no purposes',
          trainingJob: runs[0].metadata.training_job ? {
            fineTunedModelId: runs[0].metadata.training_job.fineTunedModelId || runs[0].metadata.training_job.fine_tuned_model_id,
            provider: runs[0].metadata.training_job.provider,
          } : 'no training_job',
        } : 'no metadata',
      });

      const models: CanvasAgentModel[] = [];

      for (const run of runs) {
        const metadata = run.metadata || {};
        // Status could be at top level or nested
        const status = metadata.status;
        if (status !== 'ready') continue;

        // Purposes: could be camelCase or snake_case from different save paths
        const purposes = metadata.purposes || [];
        const trainingJob = metadata.training_job || metadata.trainingJob || {};

        // The fine-tuned model ID: check multiple possible paths
        const fineTunedModelId = trainingJob.fineTunedModelId 
          || trainingJob.fine_tuned_model_id 
          || trainingJob.finetuned_model_id
          || metadata.fine_tuned_model_id
          || '';

        if (!fineTunedModelId) continue;

        for (const purpose of purposes) {
          const tags: string[] = purpose.tags || [];
          // Primary: check canvas:orchestrator tag
          // Fallback: check taskType prefix (for runs created before tags were persisted)
          const taskType = purpose.taskType || purpose.task_type || '';
          const isCanvasAgent = tags.includes('canvas:orchestrator')
            || taskType.startsWith('canvas-agent')
            || taskType.startsWith('canvas-orchestrator');

          if (!isCanvasAgent) continue;

          const systemPrompt = purpose.systemPrompt || purpose.system_prompt || '';

          models.push({
            trainingRunId: run.source_id || run.id,
            modelId: fineTunedModelId,
            provider: (trainingJob.provider || metadata.provider || 'openai') as CanvasAgentModel['provider'],
            name: purpose.title || 'Canvas Agent',
            mission: extractMissionFromPrompt(systemPrompt),
            mode: extractModeFromTags(tags, taskType),
            systemPrompt,
            tags,
            baseModel: metadata.base_model || metadata.baseModel,
            completedAt: trainingJob.completedAt || trainingJob.completed_at || run.updated_at,
          });
        }
      }

      setAvailableModels(models);

      // Restore previous selection for this project
      if (projectFolderId) {
        const savedRunId = loadSelection(projectFolderId);
        if (savedRunId) {
          const restored = models.find(m => m.trainingRunId === savedRunId);
          if (restored) {
            setSelectedModel(restored);
          }
        }
      }
    } catch (err) {
      console.error('[useProjectAgent] Failed to load models:', err);
    } finally {
      setIsLoadingModels(false);
    }
  }, [userId, projectFolderId]);

  // Auto-fetch on mount / when project changes
  useEffect(() => {
    if (userId) refreshModels();
  }, [refreshModels, userId]);

  // Reset when project changes
  useEffect(() => {
    setSelectedModel(null);
    setChatOpen(false);

    if (projectFolderId) {
      const savedRunId = loadSelection(projectFolderId);
      if (savedRunId && availableModels.length > 0) {
        const restored = availableModels.find(m => m.trainingRunId === savedRunId);
        if (restored) setSelectedModel(restored);
      }
    }
  }, [projectFolderId, availableModels]);

  // ── Select a model ──────────────────────────────────────────────────────
  const selectModel = useCallback((model: CanvasAgentModel) => {
    setSelectedModel(model);
    if (projectFolderId) {
      saveSelection(projectFolderId, model.trainingRunId);
    }
  }, [projectFolderId]);

  // ── Clear selection ─────────────────────────────────────────────────────
  const clearModelSelection = useCallback(() => {
    setSelectedModel(null);
    setChatOpen(false);
    if (projectFolderId) {
      clearSelection(projectFolderId);
    }
  }, [projectFolderId]);

  // ── Derive AgentConfig ──────────────────────────────────────────────────
  const agentConfig: AgentConfig | null = selectedModel ? {
    modelId: selectedModel.modelId,
    provider: selectedModel.provider,
    trainingRunId: selectedModel.trainingRunId,
    systemPrompt: selectedModel.systemPrompt,
    mode: selectedModel.mode,
    mission: selectedModel.mission,
    tags: selectedModel.tags,
  } : null;

  return {
    availableModels,
    isLoadingModels,
    selectedModel,
    agentConfig,
    hasAgent: selectedModel !== null,
    selectModel,
    clearModel: clearModelSelection,
    refreshModels,
    isChatOpen,
    setChatOpen,
  };
}