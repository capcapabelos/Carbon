// components/dashboard/canvas/use/useAgentLoader.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Agent Loader — Detects and loads canvas agent configuration for a project.
//
// When a canvas opens, this hook:
// 1. Queries project_files for training runs with tag canvas:orchestrator
// 2. Finds runs where status = 'ready' (fine-tuning completed)
// 3. Extracts modelId, provider, mode, systemPrompt from the run metadata
// 4. Returns the AgentConfig ready for useCanvasAgent
//
// Usage:
//   const { agentConfig, isLoading, hasAgent } = useAgentLoader({
//     projectFolderId: workflow.folderId,
//     userId,
//   });
// ═══════════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import type { AgentConfig } from '@/lib/canvas/agent/agent-protocol.types';

interface UseAgentLoaderOptions {
  /** The project folder ID to scan for agent training runs */
  projectFolderId: string | null;
  /** User ID for API calls */
  userId: string;
  /** Whether to auto-load on mount (default: true) */
  autoLoad?: boolean;
}

interface UseAgentLoaderReturn {
  /** The loaded agent configuration (null if no agent found) */
  agentConfig: AgentConfig | null;
  /** Whether we're currently loading */
  isLoading: boolean;
  /** Whether an agent was found for this project */
  hasAgent: boolean;
  /** Error if loading failed */
  error: string | null;
  /** Manually trigger a reload */
  reload: () => void;
}

/**
 * Parse operating mode from purpose tags.
 * Tags follow the pattern: canvas:mode:collaborative | canvas:mode:supervised | canvas:mode:autonomous
 */
function extractModeFromTags(tags: string[]): AgentConfig['mode'] {
  for (const tag of tags) {
    if (tag === 'canvas:mode:supervised') return 'supervised';
    if (tag === 'canvas:mode:autonomous') return 'autonomous';
    if (tag === 'canvas:mode:collaborative') return 'collaborative';
  }
  return 'collaborative'; // default
}

/**
 * Extract the mission text from a system prompt.
 * The purpose configurator injects it between [Agent Mission] and [Output Format] markers.
 */
function extractMissionFromPrompt(systemPrompt: string): string | undefined {
  const missionMatch = systemPrompt.match(
    /\[Agent Mission\]\s*([\s\S]*?)(?:\[Output Format\]|$)/
  );
  return missionMatch?.[1]?.trim() || undefined;
}

export function useAgentLoader(options: UseAgentLoaderOptions): UseAgentLoaderReturn {
  const { projectFolderId, userId, autoLoad = true } = options;

  const [agentConfig, setAgentConfig] = useState<AgentConfig | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAgent = async () => {
    if (!projectFolderId || !userId) {
      setAgentConfig(null);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      // Query project_files for training runs in this project
      // Training runs are stored as type='training_run' with metadata
      const response = await fetch(
        `/api/projects?` +
        `parentId=${projectFolderId}&` +
        `type=training_run&` +
        `userId=${userId}`,
        {
          headers: { 'X-User-Id': userId },
        }
      );

      if (!response.ok) {
        throw new Error(`Failed to fetch training runs: ${response.status}`);
      }

      const result = await response.json();
      const trainingRuns = result.data || result.files || [];

      // Find a ready training run with canvas:orchestrator tag
      let agentRun = null;

      for (const run of trainingRuns) {
        const metadata = run.metadata || {};
        const status = metadata.status;
        const purposes = metadata.purposes || [];

        // Check if any purpose has canvas:orchestrator tag and the run is ready
        if (status === 'ready') {
          const canvasPurpose = purposes.find((p: any) =>
            (p.tags || []).includes('canvas:orchestrator')
          );

          if (canvasPurpose) {
            agentRun = { run, purpose: canvasPurpose };
            break; // Use the first match
          }
        }
      }

      if (!agentRun) {
        setAgentConfig(null);
        setIsLoading(false);
        return;
      }

      const { run, purpose } = agentRun;
      const trainingJob = run.metadata?.training_job || {};
      const purposeTags: string[] = purpose.tags || [];

      // Build the agent config
      const config: AgentConfig = {
        modelId: trainingJob.fineTunedModelId || run.metadata?.base_model || '',
        provider: (trainingJob.provider || run.metadata?.provider || 'openai') as AgentConfig['provider'],
        trainingRunId: run.source_id || run.id,
        systemPrompt: purpose.systemPrompt || purpose.system_prompt || '',
        mode: extractModeFromTags(purposeTags),
        mission: extractMissionFromPrompt(purpose.systemPrompt || purpose.system_prompt || ''),
        tags: purposeTags,
      };

      // Validate: we need at minimum a model ID and system prompt
      if (!config.modelId) {
        console.warn('[AgentLoader] Training run found but no fineTunedModelId. Run may still be training.');
        setAgentConfig(null);
        setIsLoading(false);
        return;
      }

      console.log('[AgentLoader] Agent loaded:', {
        modelId: config.modelId,
        provider: config.provider,
        mode: config.mode,
        hasMission: !!config.mission,
        tags: config.tags,
      });

      setAgentConfig(config);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[AgentLoader] Error:', msg);
      setError(msg);
      setAgentConfig(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (autoLoad) {
      loadAgent();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectFolderId, userId, autoLoad]);

  return {
    agentConfig,
    isLoading,
    hasAgent: agentConfig !== null,
    error,
    reload: loadAgent,
  };
}