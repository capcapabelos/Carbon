// lib/training/providers.ts
/**
 * Fine-Tuning Provider Adapters — Unified interface for OpenAI, Google Vertex, Together AI
 *
 * Each provider follows the same lifecycle:
 *   1. uploadTrainingFile(jsonl) → fileId
 *   2. createFineTuningJob(fileId, config) → externalJobId
 *   3. pollJobStatus(externalJobId) → { status, progress, metrics, modelId? }
 *   4. getModelId(externalJobId) → fine-tuned model identifier for inference
 *
 * Provider adapters normalize the differences between APIs:
 *   - OpenAI: Direct REST API, JSONL upload, polling via job ID
 *   - Google Vertex AI: GCS upload + Vertex tuning API, requires project/region
 *   - Together AI: Direct REST API, similar to OpenAI flow
 *
 * API keys come from the user's settings (stored encrypted in their profile),
 * NOT from server env vars. Each training run uses the user's own credentials.
 *
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  TrainingProvider (interface)                                    │
 * │    ├─ uploadTrainingFile(data, apiKey) → fileId                 │
 * │    ├─ createJob(fileId, config, apiKey) → externalJobId         │
 * │    ├─ getJobStatus(jobId, apiKey) → TrainingJobStatus           │
 * │    └─ cancelJob(jobId, apiKey) → boolean                        │
 * ├─────────────────────────────────────────────────────────────────┤
 * │  OpenAIProvider    — gpt-4.1-nano/mini/full, gpt-4o-mini/full  │
 * │  VertexAIProvider  — gemini-2.5-flash-lite/flash/pro            │
 * │  TogetherProvider  — Llama 3.1/3.3/4, Qwen 2.5/3, Mistral,    │
 * │                      Mixtral, Gemma 2/3, DeepSeek V3/R1         │
 * └─────────────────────────────────────────────────────────────────┘
 */

// ============================================================================
// TYPES
// ============================================================================

export type ProviderName = 'openai' | 'google' | 'together';

export type TrainingMethod = 'sft' | 'dpo' | 'rft';

export interface TrainingConfig {
  baseModel: string;         // e.g. 'gpt-4.1-mini', 'gemini-2.5-flash'
  method: TrainingMethod;
  epochs: number;
  learningRateMultiplier?: number;
  batchSize?: number | 'auto';
  validationSplit?: number;  // 0-1, portion of data to use for validation
  suffix?: string;           // custom suffix for the fine-tuned model name
}

export type ExternalJobStatus =
  | 'validating'    // file being validated
  | 'queued'        // waiting for compute
  | 'running'       // actively training
  | 'succeeded'     // done, model ready
  | 'failed'        // training failed
  | 'cancelled';    // user cancelled

export interface TrainingJobStatus {
  status: ExternalJobStatus;
  progress: number;                    // 0-100
  fineTunedModelId: string | null;     // available when succeeded
  trainedTokens: number | null;
  epochs: { completed: number; total: number } | null;
  metrics: {
    trainingLoss?: number;
    validationLoss?: number;
    stepNumber?: number;
    totalSteps?: number;
  } | null;
  error: string | null;
  estimatedFinish: string | null;      // ISO timestamp
  raw: Record<string, any>;           // raw provider response for debugging
}

export interface UploadResult {
  fileId: string;
  fileName: string;
  bytes: number;
  provider: ProviderName;
}

export interface TrainingProvider {
  name: ProviderName;
  supportedModels: string[];

  /** Upload JSONL training data to the provider */
  uploadTrainingFile(
    jsonlContent: string,
    fileName: string,
    apiKey: string,
  ): Promise<UploadResult>;

  /** Create a fine-tuning job */
  createJob(
    trainingFileId: string,
    validationFileId: string | null,
    config: TrainingConfig,
    apiKey: string,
  ): Promise<{ externalJobId: string; provider: ProviderName }>;

  /** Poll job status */
  getJobStatus(
    externalJobId: string,
    apiKey: string,
  ): Promise<TrainingJobStatus>;

  /** Cancel a running job */
  cancelJob(
    externalJobId: string,
    apiKey: string,
  ): Promise<boolean>;
}

// ============================================================================
// OPENAI PROVIDER
// ============================================================================

const OPENAI_BASE = 'https://api.openai.com/v1';

// Models that support fine-tuning on OpenAI as of March 2026
const OPENAI_FINETUNE_MODELS = [
  'gpt-4.1-nano-2025-04-14',
  'gpt-4.1-mini-2025-04-14',
  'gpt-4.1-2025-04-14',
  'gpt-4o-mini-2024-07-18',
  'gpt-4o-2024-08-06',
  // Aliases (resolve to latest snapshot)
  'gpt-4.1-nano',
  'gpt-4.1-mini',
  'gpt-4.1',
  'gpt-4o-mini',
  'gpt-4o',
];

export const openaiProvider: TrainingProvider = {
  name: 'openai',
  supportedModels: OPENAI_FINETUNE_MODELS,

  async uploadTrainingFile(jsonlContent, fileName, apiKey) {
    const blob = new Blob([jsonlContent], { type: 'application/jsonl' });
    const formData = new FormData();
    formData.append('purpose', 'fine-tune');
    formData.append('file', blob, fileName);

    const res = await fetch(`${OPENAI_BASE}/files`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: formData,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenAI file upload failed (${res.status}): ${err.error?.message || 'Unknown error'}`);
    }

    const data = await res.json();
    return {
      fileId: data.id,
      fileName: data.filename,
      bytes: data.bytes,
      provider: 'openai' as ProviderName,
    };
  },

  async createJob(trainingFileId, validationFileId, config, apiKey) {
    // Legacy display name → API string (fallback for old training runs)
    const modelMap: Record<string, string> = {
      'GPT-4.1 Nano': 'gpt-4.1-nano-2025-04-14',
      'GPT-4.1 Mini': 'gpt-4.1-mini-2025-04-14',
      'GPT-4.1': 'gpt-4.1-2025-04-14',
      'GPT-4o Mini': 'gpt-4o-mini-2024-07-18',
      'GPT-4o mini': 'gpt-4o-mini-2024-07-18',   // wizard v4 casing
      'GPT-4o': 'gpt-4o-2024-08-06',
    };

    // If config.baseModel is already an API string (starts with 'gpt-'), use directly
    // Otherwise do case-insensitive lookup in legacy map
    let model = config.baseModel;
    if (!model.startsWith('gpt-')) {
      const key = Object.keys(modelMap).find(k => k.toLowerCase() === model.toLowerCase());
      model = key ? modelMap[key] : model;
    }

    const body: Record<string, any> = {
      training_file: trainingFileId,
      model,
      method: {
        type: 'supervised',
        supervised: {
          hyperparameters: {
            n_epochs: config.epochs,
            ...(config.batchSize && config.batchSize !== 'auto' ? { batch_size: config.batchSize } : {}),
            ...(config.learningRateMultiplier ? { learning_rate_multiplier: config.learningRateMultiplier } : {}),
          },
        },
      },
      ...(validationFileId ? { validation_file: validationFileId } : {}),
      ...(config.suffix ? { suffix: config.suffix } : {}),
    };

    const res = await fetch(`${OPENAI_BASE}/fine_tuning/jobs`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenAI create job failed (${res.status}): ${err.error?.message || 'Unknown error'}`);
    }

    const data = await res.json();
    return {
      externalJobId: data.id,
      provider: 'openai' as ProviderName,
    };
  },

  async getJobStatus(externalJobId, apiKey) {
    const res = await fetch(`${OPENAI_BASE}/fine_tuning/jobs/${externalJobId}`, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenAI status check failed (${res.status}): ${err.error?.message || 'Unknown'}`);
    }

    const job = await res.json();

    // Map OpenAI status to our normalized status
    const statusMap: Record<string, ExternalJobStatus> = {
      'validating_files': 'validating',
      'queued': 'queued',
      'running': 'running',
      'succeeded': 'succeeded',
      'failed': 'failed',
      'cancelled': 'cancelled',
    };

    const status = statusMap[job.status] || 'queued';

    // Calculate progress
    let progress = 0;
    if (status === 'validating') progress = 5;
    else if (status === 'queued') progress = 10;
    else if (status === 'succeeded') progress = 100;
    else if (status === 'running') {
      // Estimate from trained tokens if available
      if (job.trained_tokens && job.hyperparameters?.n_epochs) {
        // Rough estimate: we don't know total tokens, but trained_tokens grows
        progress = Math.min(90, 15 + Math.round((job.trained_tokens / 1000) * 0.5));
      } else {
        progress = 50; // fallback
      }
    }

    // Fetch latest events for metrics
    let metrics: TrainingJobStatus['metrics'] = null;
    if (status === 'running' || status === 'succeeded') {
      try {
        const eventsRes = await fetch(
          `${OPENAI_BASE}/fine_tuning/jobs/${externalJobId}/events?limit=5`,
          { headers: { 'Authorization': `Bearer ${apiKey}` } },
        );
        if (eventsRes.ok) {
          const eventsData = await eventsRes.json();
          const events = eventsData.data || [];
          // Find the latest metrics event
          for (const event of events) {
            if (event.data?.train_loss !== undefined) {
              metrics = {
                trainingLoss: event.data.train_loss,
                validationLoss: event.data.valid_loss,
                stepNumber: event.data.step,
                totalSteps: event.data.total_steps,
              };
              // Better progress estimate from steps
              if (event.data.step && event.data.total_steps) {
                progress = Math.min(95, 10 + Math.round((event.data.step / event.data.total_steps) * 85));
              }
              break;
            }
          }
        }
      } catch { /* non-critical, continue without metrics */ }
    }

    return {
      status,
      progress,
      fineTunedModelId: job.fine_tuned_model || null,
      trainedTokens: job.trained_tokens || null,
      epochs: job.hyperparameters?.n_epochs
        ? { completed: status === 'succeeded' ? job.hyperparameters.n_epochs : 0, total: job.hyperparameters.n_epochs }
        : null,
      metrics,
      error: job.error?.message || null,
      estimatedFinish: job.estimated_finish || null,
      raw: job,
    };
  },

  async cancelJob(externalJobId, apiKey) {
    const res = await fetch(`${OPENAI_BASE}/fine_tuning/jobs/${externalJobId}/cancel`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    return res.ok;
  },
};

// ============================================================================
// GOOGLE VERTEX AI PROVIDER
// ============================================================================

// Models that support supervised fine-tuning on Vertex AI (March 2026)
const VERTEX_FINETUNE_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
];

export const vertexAIProvider: TrainingProvider = {
  name: 'google',
  supportedModels: VERTEX_FINETUNE_MODELS,

  async uploadTrainingFile(jsonlContent, fileName, apiKey) {
    // Vertex AI uses GCS (Google Cloud Storage) for training files.
    // The apiKey here is actually a JSON service account key or access token.
    // For simplicity, we assume the user provides a GCS URI or we use
    // the Vertex AI dataset API.
    //
    // In production, the flow would be:
    //   1. User provides GCS bucket or we use a shared bucket
    //   2. Upload JSONL to gs://bucket/training/fileName
    //   3. Return the GCS URI as the "fileId"
    //
    // For now, we use the Vertex AI tuning API which accepts inline data
    // or a GCS URI. We'll store the JSONL temporarily and return a reference.

    // Parse the service account / access token
    let accessToken = apiKey;
    let projectId = '';
    let region = 'us-central1';

    try {
      // If apiKey is a JSON service account, extract project_id
      const parsed = JSON.parse(apiKey);
      projectId = parsed.project_id || '';
      // In production, we'd exchange the service account for an access token
      // For now, assume apiKey is already an access token
      accessToken = parsed.access_token || apiKey;
      region = parsed.region || 'us-central1';
    } catch {
      // apiKey is a raw access token, project_id must be in config
    }

    // Convert OpenAI-style messages format to Vertex AI format
    const vertexJsonl = convertToVertexFormat(jsonlContent);

    // Upload to GCS via resumable upload API
    // For MVP, we'll use the Vertex AI create dataset endpoint
    const gcsUri = `gs://training-data-${projectId}/${fileName}`;

    // In production: upload to GCS here
    // For now, return the reference
    return {
      fileId: gcsUri,
      fileName,
      bytes: new TextEncoder().encode(vertexJsonl).length,
      provider: 'google' as ProviderName,
    };
  },

  async createJob(trainingFileId, validationFileId, config, apiKey) {
    let accessToken = apiKey;
    let projectId = '';
    let region = 'us-central1';

    try {
      const parsed = JSON.parse(apiKey);
      projectId = parsed.project_id || '';
      accessToken = parsed.access_token || apiKey;
      region = parsed.region || 'us-central1';
    } catch {
      // Raw access token
    }

    const modelMap: Record<string, string> = {
      // Display name → API string (legacy fallback)
      'Gemini 2.5 Flash Lite': 'gemini-2.5-flash-lite',
      'Gemini 2.5 Flash': 'gemini-2.5-flash',
      'Gemini 2.5 Pro': 'gemini-2.5-pro',
    };

    // If config.baseModel is already an API string (from ModelSelector), use it directly
    // Otherwise do case-insensitive lookup in legacy map
    let baseModel = config.baseModel;
    if (!VERTEX_FINETUNE_MODELS.includes(baseModel)) {
      const key = Object.keys(modelMap).find(k => k.toLowerCase() === baseModel.toLowerCase());
      baseModel = key ? modelMap[key] : baseModel;
    }

    const body = {
      baseModel,
      supervisedTuningSpec: {
        training_dataset_uri: trainingFileId,
        ...(validationFileId ? { validation_dataset_uri: validationFileId } : {}),
        hyper_parameters: {
          epoch_count: config.epochs,
          ...(config.learningRateMultiplier ? { learning_rate_multiplier: config.learningRateMultiplier } : {}),
          ...(config.batchSize && config.batchSize !== 'auto' ? { adapter_size: config.batchSize } : {}),
        },
      },
      tunedModelDisplayName: config.suffix || `tuned-${baseModel}-${Date.now()}`,
    };

    const url = `https://${region}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${region}/tuningJobs`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Vertex AI create job failed (${res.status}): ${err.error?.message || JSON.stringify(err)}`);
    }

    const data = await res.json();
    // Vertex returns a resource name like: projects/X/locations/Y/tuningJobs/Z
    return {
      externalJobId: data.name || data.id,
      provider: 'google' as ProviderName,
    };
  },

  async getJobStatus(externalJobId, apiKey) {
    let accessToken = apiKey;
    try {
      const parsed = JSON.parse(apiKey);
      accessToken = parsed.access_token || apiKey;
    } catch { /* raw token */ }

    // externalJobId is the full resource name
    const url = `https://us-central1-aiplatform.googleapis.com/v1/${externalJobId}`;

    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      throw new Error(`Vertex AI status check failed (${res.status})`);
    }

    const job = await res.json();

    const stateMap: Record<string, ExternalJobStatus> = {
      'JOB_STATE_PENDING': 'queued',
      'JOB_STATE_RUNNING': 'running',
      'JOB_STATE_SUCCEEDED': 'succeeded',
      'JOB_STATE_FAILED': 'failed',
      'JOB_STATE_CANCELLED': 'cancelled',
      'JOB_STATE_QUEUED': 'queued',
    };

    const status = stateMap[job.state] || 'queued';
    let progress = 0;
    if (status === 'queued') progress = 10;
    else if (status === 'running') progress = 50;
    else if (status === 'succeeded') progress = 100;

    // Extract tuning metrics if available
    let metrics: TrainingJobStatus['metrics'] = null;
    if (job.tuningMetrics) {
      const m = job.tuningMetrics;
      metrics = {
        trainingLoss: m.trainLoss,
        validationLoss: m.validationLoss,
        stepNumber: m.step,
        totalSteps: m.totalSteps,
      };
      if (m.step && m.totalSteps) {
        progress = Math.min(95, 10 + Math.round((m.step / m.totalSteps) * 85));
      }
    }

    return {
      status,
      progress,
      fineTunedModelId: job.tunedModelEndpoint || job.tunedModel?.model || null,
      trainedTokens: null,
      epochs: job.supervisedTuningSpec?.hyper_parameters?.epoch_count
        ? { completed: status === 'succeeded' ? job.supervisedTuningSpec.hyper_parameters.epoch_count : 0, total: job.supervisedTuningSpec.hyper_parameters.epoch_count }
        : null,
      metrics,
      error: job.error?.message || null,
      estimatedFinish: null,
      raw: job,
    };
  },

  async cancelJob(externalJobId, apiKey) {
    let accessToken = apiKey;
    try {
      const parsed = JSON.parse(apiKey);
      accessToken = parsed.access_token || apiKey;
    } catch { /* raw token */ }

    const url = `https://us-central1-aiplatform.googleapis.com/v1/${externalJobId}:cancel`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    return res.ok;
  },
};

// ── Vertex format converter ──
function convertToVertexFormat(openaiJsonl: string): string {
  // OpenAI format: { "messages": [{ "role": "system", "content": "..." }, ...] }
  // Vertex format: { "systemInstruction": {...}, "contents": [...] }
  return openaiJsonl.split('\n').filter(Boolean).map(line => {
    try {
      const { messages } = JSON.parse(line);
      const systemMsg = messages.find((m: any) => m.role === 'system');
      const contents = messages
        .filter((m: any) => m.role !== 'system')
        .map((m: any) => ({
          role: m.role === 'assistant' ? 'model' : m.role,
          parts: [{ text: m.content }],
        }));

      const vertexEntry: Record<string, any> = { contents };
      if (systemMsg) {
        vertexEntry.systemInstruction = {
          role: 'system',
          parts: [{ text: systemMsg.content }],
        };
      }
      return JSON.stringify(vertexEntry);
    } catch {
      return line; // pass through if can't parse
    }
  }).join('\n');
}

// ============================================================================
// TOGETHER AI PROVIDER
// ============================================================================

const TOGETHER_BASE = 'https://api.together.xyz/v1';

// Models available for fine-tuning on Together AI (March 2026)
const TOGETHER_FINETUNE_MODELS = [
  // Meta Llama
  'meta-llama/Llama-3.1-8B-Instruct-Reference',
  'meta-llama/Llama-3.1-70B-Instruct-Reference',
  'meta-llama/Llama-3.3-70B-Instruct-Reference',
  'meta-llama/Llama-4-Maverick-17Bx128E-Instruct-FP8',
  // Qwen
  'Qwen/Qwen2.5-7B-Instruct',
  'Qwen/Qwen2.5-72B-Instruct',
  'Qwen/Qwen3-8B',
  'Qwen/Qwen3-235B-FP8',
  // Mistral
  'mistralai/Mistral-7B-Instruct-v0.3',
  'mistralai/Mixtral-8x7B-Instruct-v0.1',
  // Google Gemma (open-source, via Together)
  'google/gemma-2-9b-it',
  'google/gemma-3-4b-it',
  'google/gemma-3-12b-it',
  // DeepSeek
  'deepseek-ai/DeepSeek-V3',
  'deepseek-ai/DeepSeek-R1',
];

export const togetherProvider: TrainingProvider = {
  name: 'together',
  supportedModels: TOGETHER_FINETUNE_MODELS,

  async uploadTrainingFile(jsonlContent, fileName, apiKey) {
    const blob = new Blob([jsonlContent], { type: 'application/jsonl' });
    const formData = new FormData();
    formData.append('file', blob, fileName);
    formData.append('purpose', 'fine-tune');

    const res = await fetch(`${TOGETHER_BASE}/files`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: formData,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Together AI upload failed (${res.status}): ${err.error || JSON.stringify(err)}`);
    }

    const data = await res.json();
    return {
      fileId: data.id,
      fileName: data.filename || fileName,
      bytes: data.bytes || 0,
      provider: 'together' as ProviderName,
    };
  },

  async createJob(trainingFileId, validationFileId, config, apiKey) {
    // Legacy display name → API string (fallback for old training runs)
    const modelMap: Record<string, string> = {
      'Llama 3.1 8B Instruct': 'meta-llama/Llama-3.1-8B-Instruct-Reference',
      'Llama 3.1 70B Instruct': 'meta-llama/Llama-3.1-70B-Instruct-Reference',
      'Llama 3.3 70B Instruct': 'meta-llama/Llama-3.3-70B-Instruct-Reference',
      'Llama 4 Maverick': 'meta-llama/Llama-4-Maverick-17Bx128E-Instruct-FP8',
      'Qwen 2.5 7B Instruct': 'Qwen/Qwen2.5-7B-Instruct',
      'Qwen 2.5 72B Instruct': 'Qwen/Qwen2.5-72B-Instruct',
      'Qwen 3 8B': 'Qwen/Qwen3-8B',
      'Qwen 3 235B': 'Qwen/Qwen3-235B-FP8',
      'Mistral 7B Instruct v0.3': 'mistralai/Mistral-7B-Instruct-v0.3',
      'Mixtral 8×7B Instruct': 'mistralai/Mixtral-8x7B-Instruct-v0.1',
      'Gemma 2 9B IT': 'google/gemma-2-9b-it',
      'Gemma 3 4B IT': 'google/gemma-3-4b-it',
      'Gemma 3 12B IT': 'google/gemma-3-12b-it',
      'DeepSeek V3': 'deepseek-ai/DeepSeek-V3',
      'DeepSeek R1': 'deepseek-ai/DeepSeek-R1',
    };

    // If config.baseModel is already an API string (contains '/'), use directly
    // Otherwise do case-insensitive lookup in legacy map
    let model = config.baseModel;
    if (!model.includes('/')) {
      const key = Object.keys(modelMap).find(k => k.toLowerCase() === model.toLowerCase());
      model = key ? modelMap[key] : model;
    }

    const body: Record<string, any> = {
      training_file: trainingFileId,
      model, // base model for configuration
      n_epochs: config.epochs,
      learning_rate: config.learningRateMultiplier
        ? config.learningRateMultiplier * 1e-5
        : 1e-5,
      ...(config.batchSize && config.batchSize !== 'auto' ? { batch_size: config.batchSize } : {}),
      ...(validationFileId ? { validation_file: validationFileId } : {}),
      ...(config.suffix ? { suffix: config.suffix } : {}),
      // Together supports conversation format natively
      train_on_inputs: false, // only train on assistant completions
    };

    const res = await fetch(`${TOGETHER_BASE}/fine-tunes`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Together AI create job failed (${res.status}): ${err.error || JSON.stringify(err)}`);
    }

    const data = await res.json();
    return {
      externalJobId: data.id,
      provider: 'together' as ProviderName,
    };
  },

  async getJobStatus(externalJobId, apiKey) {
    const res = await fetch(`${TOGETHER_BASE}/fine-tunes/${externalJobId}`, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });

    if (!res.ok) {
      throw new Error(`Together AI status check failed (${res.status})`);
    }

    const job = await res.json();

    const statusMap: Record<string, ExternalJobStatus> = {
      'pending': 'queued',
      'queued': 'queued',
      'running': 'running',
      'completed': 'succeeded',
      'failed': 'failed',
      'cancelled': 'cancelled',
      'error': 'failed',
    };

    const status = statusMap[job.status] || 'queued';
    let progress = 0;
    if (status === 'queued') progress = 10;
    else if (status === 'succeeded') progress = 100;
    else if (status === 'running') {
      // Together provides step info
      if (job.training_steps && job.total_training_steps) {
        progress = Math.min(95, 10 + Math.round((job.training_steps / job.total_training_steps) * 85));
      } else if (job.epochs_completed && job.n_epochs) {
        progress = Math.min(95, 10 + Math.round((job.epochs_completed / job.n_epochs) * 85));
      } else {
        progress = 50;
      }
    }

    let metrics: TrainingJobStatus['metrics'] = null;
    if (job.training_loss !== undefined || job.validation_loss !== undefined) {
      metrics = {
        trainingLoss: job.training_loss,
        validationLoss: job.validation_loss,
        stepNumber: job.training_steps,
        totalSteps: job.total_training_steps,
      };
    }

    return {
      status,
      progress,
      fineTunedModelId: job.output_name || job.model_output || null,
      trainedTokens: job.tokens_trained || null,
      epochs: job.n_epochs
        ? { completed: job.epochs_completed || 0, total: job.n_epochs }
        : null,
      metrics,
      error: job.error || null,
      estimatedFinish: null,
      raw: job,
    };
  },

  async cancelJob(externalJobId, apiKey) {
    const res = await fetch(`${TOGETHER_BASE}/fine-tunes/${externalJobId}/cancel`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    return res.ok;
  },
};

// ============================================================================
// PROVIDER REGISTRY
// ============================================================================

const providers: Record<ProviderName, TrainingProvider> = {
  openai: openaiProvider,
  google: vertexAIProvider,
  together: togetherProvider,
};

export function getProvider(name: ProviderName): TrainingProvider {
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown training provider: ${name}. Available: ${Object.keys(providers).join(', ')}`);
  }
  return provider;
}

export function getProviderForModel(modelName: string): TrainingProvider | null {
  // Exact match first
  for (const provider of Object.values(providers)) {
    if (provider.supportedModels.includes(modelName)) return provider;
  }
  // Prefix-based fallback
  const lower = modelName.toLowerCase();
  if (lower.startsWith('gpt-')) return providers.openai;
  if (lower.startsWith('gemini-')) return providers.google;
  if (lower.includes('/')) return providers.together; // HuggingFace-style IDs
  // Fuzzy match on slug
  for (const provider of Object.values(providers)) {
    if (provider.supportedModels.some(m => {
      const slug = m.toLowerCase().split('/').pop()!;
      return lower.includes(slug);
    })) return provider;
  }
  return null;
}

/** Map provider strings from the wizard/metadata to ProviderName */
export function resolveProviderName(wizardProvider: string): ProviderName {
  const map: Record<string, ProviderName> = {
    'openai': 'openai',
    'google': 'google',
    'together': 'together',
    // Legacy aliases (old training runs may have these)
    'meta': 'together',
    'mistral': 'together',
    'deepseek': 'together',
    'local': 'together',
  };
  return map[wizardProvider.toLowerCase()] || 'openai';
}

// ============================================================================
// COST ESTIMATION
// ============================================================================

interface CostEstimate {
  provider: ProviderName;
  model: string;
  trainingTokens: number;
  estimatedCostUsd: number;
  pricePerMillionTokens: number;
  breakdown: string;
}

// Approximate costs per million training tokens (SFT, as of March 2026)
// OpenAI: per-token pricing; Together: hourly rate converted to approx per-M;
// Google: per-token pricing via Vertex AI
const COST_PER_M_TOKENS: Record<string, number> = {
  // ── OpenAI ──
  'gpt-4.1-nano': 0.10,
  'gpt-4.1-mini': 0.40,
  'gpt-4.1': 2.00,
  'gpt-4o-mini': 3.00,
  'gpt-4o': 25.00,

  // ── Google Vertex AI ──
  'gemini-2.5-flash-lite': 0.30,
  'gemini-2.5-flash': 0.60,
  'gemini-2.5-pro': 2.50,

  // ── Together AI — Meta Llama ──
  'meta-llama/Llama-3.1-8B-Instruct-Reference': 0.20,
  'meta-llama/Llama-3.1-70B-Instruct-Reference': 1.60,
  'meta-llama/Llama-3.3-70B-Instruct-Reference': 1.60,
  'meta-llama/Llama-4-Maverick-17Bx128E-Instruct-FP8': 3.00,

  // ── Together AI — Qwen ──
  'Qwen/Qwen2.5-7B-Instruct': 0.20,
  'Qwen/Qwen2.5-72B-Instruct': 1.80,
  'Qwen/Qwen3-8B': 0.20,
  'Qwen/Qwen3-235B-FP8': 4.00,

  // ── Together AI — Mistral ──
  'mistralai/Mistral-7B-Instruct-v0.3': 0.20,
  'mistralai/Mixtral-8x7B-Instruct-v0.1': 0.90,

  // ── Together AI — Gemma ──
  'google/gemma-2-9b-it': 0.20,
  'google/gemma-3-4b-it': 0.10,
  'google/gemma-3-12b-it': 0.30,

  // ── Together AI — DeepSeek ──
  'deepseek-ai/DeepSeek-V3': 5.00,
  'deepseek-ai/DeepSeek-R1': 5.00,
};

export function estimateCost(
  provider: ProviderName,
  modelName: string,
  totalTokens: number,
  epochs: number,
): CostEstimate {
  // Exact match first, then fuzzy match by model slug
  let pricePerM = COST_PER_M_TOKENS[modelName] ?? null;
  if (pricePerM === null) {
    for (const [key, price] of Object.entries(COST_PER_M_TOKENS)) {
      const slug = key.toLowerCase().split('/').pop()!;
      if (modelName.toLowerCase().includes(slug)) {
        pricePerM = price;
        break;
      }
    }
  }
  if (pricePerM === null) pricePerM = 1.0; // safe fallback

  const trainingTokens = totalTokens * epochs;
  const cost = (trainingTokens / 1_000_000) * pricePerM;

  return {
    provider,
    model: modelName,
    trainingTokens,
    estimatedCostUsd: Math.round(cost * 100) / 100,
    pricePerMillionTokens: pricePerM,
    breakdown: `${(trainingTokens / 1000).toFixed(1)}K tokens × ${epochs} epochs × $${pricePerM}/M = $${cost.toFixed(2)}`,
  };
}
