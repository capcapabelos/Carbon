'use client';

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import styles from './PlaygroundTab.module.css';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  source?: 'fine-tuned' | 'base';
}

interface TrainingRunMetadata {
  base_model?: string;
  base_model_name?: string;
  provider?: 'openai' | 'google' | 'together';
  provider_label?: string;
  status?: 'queued' | 'training' | 'ready' | 'failed';
  progress?: number;
  purposes?: Array<{
    title?: string;
    system_prompt?: string;
    description?: string;
  }>;
  training_job?: {
    fineTunedModelId?: string;
    status?: string;
  };
  metrics?: {
    fine_tuned_model_id?: string;
    training_loss?: number;
  };
}

interface PlaygroundTabProps {
  /** The training run's metadata from project_files JSONB */
  metadata: TrainingRunMetadata;
  /** The training run ID (for retrieving cached API key) */
  trainingRunId: string;
  /** The user ID */
  userId: string;
  /** Callback to switch tabs (e.g., to Training tab index 3) */
  onSwitchTab?: (tabIndex: number) => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function generateId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getFineTunedModelId(meta: TrainingRunMetadata): string | null {
  return (
    meta.training_job?.fineTunedModelId ||
    meta.metrics?.fine_tuned_model_id ||
    null
  );
}

function getSystemPrompt(meta: TrainingRunMetadata): string {
  if (meta.purposes?.length) {
    // Use the first selected purpose's system_prompt, or description as fallback
    for (const p of meta.purposes) {
      if (p.system_prompt) return p.system_prompt;
    }
    for (const p of meta.purposes) {
      if (p.description) return p.description;
    }
  }
  return '';
}

function getProviderKeyPlaceholder(provider?: string): string {
  switch (provider) {
    case 'openai':
      return 'sk-...';
    case 'google':
      return 'AIza... or access token';
    case 'together':
      return 'tok_...';
    default:
      return 'API key';
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PlaygroundTab({
  metadata,
  trainingRunId,
  userId,
  onSwitchTab,
}: PlaygroundTabProps) {
  // ── Derived state from metadata ───────────────────────────────────────────
  const fineTunedModelId = getFineTunedModelId(metadata);
  const baseModelId = metadata.base_model || null;
  const provider = metadata.provider || 'openai';
  const providerLabel = metadata.provider_label || provider;
  const systemPrompt = getSystemPrompt(metadata);
  const status = metadata.status;
  const isReady = !!fineTunedModelId && status === 'ready';
  const isTraining = status === 'training' || status === 'queued';

  // ── Local state ───────────────────────────────────────────────────────────
  const [apiKey, setApiKey] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeySaved, setApiKeySaved] = useState(false);
  const [apiKeySource, setApiKeySource] = useState<'cached' | 'manual' | null>(null);
  const [apiKeyLoading, setApiKeyLoading] = useState(true);
  const [showManualKey, setShowManualKey] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [baseMessages, setBaseMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);

  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(2048);
  const [compareMode, setCompareMode] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const baseMessagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // ── Auto-scroll ───────────────────────────────────────────────────────────
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    baseMessagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [baseMessages]);

  // ── Auto-resize textarea ──────────────────────────────────────────────────
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [inputValue]);

  // ── Auto-fetch cached API key from Redis ──────────────────────────────────
  useEffect(() => {
    if (!trainingRunId || !userId) {
      setApiKeyLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/studio/playground/key-status?trainingRunId=${trainingRunId}&userId=${userId}`
        );
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (cancelled) return;
        if (data.hasKey) {
          // Key exists in Redis — we don't need the actual key,
          // the POST route will read it from Redis server-side
          setApiKey('__cached__');
          setApiKeySaved(true);
          setApiKeySource('cached');
        }
      } catch {
        // No cached key — user will need to enter manually
      } finally {
        if (!cancelled) setApiKeyLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [trainingRunId, userId]);

  // ── API key save ──────────────────────────────────────────────────────────
  const handleSaveApiKey = useCallback(async () => {
    if (!apiKeyInput.trim()) return;
    const key = apiKeyInput.trim();
    // Cache the key to Redis so the POST route can read it server-side
    try {
      await fetch('/api/studio/playground/key-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trainingRunId, userId, apiKey: key }),
      });
    } catch {
      // Fallback: key will be sent per-request in body
    }
    setApiKey(key);
    setApiKeySaved(true);
    setApiKeySource('manual');
    setShowManualKey(false);
  }, [apiKeyInput, trainingRunId, userId]);

  const handleChangeApiKey = useCallback(() => {
    setApiKeySaved(false);
    setApiKeySource(null);
    setApiKeyInput('');
    setShowManualKey(true);
  }, []);

  // ── Build messages payload for API ────────────────────────────────────────
  const buildApiMessages = useCallback(
    (chatHistory: ChatMessage[], userContent: string) => {
      const apiMessages: Array<{
        role: 'system' | 'user' | 'assistant';
        content: string;
      }> = [];

      if (systemPrompt) {
        apiMessages.push({ role: 'system', content: systemPrompt });
      }

      for (const msg of chatHistory) {
        apiMessages.push({ role: msg.role, content: msg.content });
      }

      apiMessages.push({ role: 'user', content: userContent });
      return apiMessages;
    },
    [systemPrompt]
  );

  // ── Stream response from a model ──────────────────────────────────────────
  const streamResponse = useCallback(
    async (
      modelId: string,
      apiMessages: Array<{ role: string; content: string }>,
      signal: AbortSignal,
      onToken: (token: string) => void,
      onDone: () => void,
      onError: (err: string) => void
    ) => {
      try {
        const res = await fetch('/api/studio/playground', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: apiMessages,
            modelId,
            provider,
            trainingRunId,
            userId,
            apiKey: apiKey === '__cached__' ? undefined : apiKey,
            temperature,
            maxTokens,
            stream: provider !== 'google', // Vertex doesn't stream easily
          }),
          signal,
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          onError(errBody.error || `API error (${res.status})`);
          return;
        }

        // Non-streaming (Vertex)
        if (provider === 'google') {
          const data = await res.json();
          onToken(data.content || '');
          onDone();
          return;
        }

        // SSE streaming
        const reader = res.body?.getReader();
        if (!reader) {
          onError('No response stream');
          return;
        }

        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;

            try {
              const parsed = JSON.parse(data);
              if (parsed.token) onToken(parsed.token);
              if (parsed.error) onError(parsed.error);
            } catch {
              // skip
            }
          }
        }

        onDone();
      } catch (err: unknown) {
        if ((err as Error).name === 'AbortError') return;
        onError((err as Error).message || 'Unknown streaming error');
      }
    },
    [provider, apiKey, temperature, maxTokens, trainingRunId, userId]
  );

  // ── Send message ──────────────────────────────────────────────────────────
  const handleSend = useCallback(async () => {
    const text = inputValue.trim();
    if (!text || isGenerating || !apiKey) return;

    setError(null);
    setInputValue('');

    const userMsg: ChatMessage = {
      id: generateId(),
      role: 'user',
      content: text,
    };

    // Add user message to both columns
    setMessages((prev) => [...prev, userMsg]);
    if (compareMode) {
      setBaseMessages((prev) => [...prev, { ...userMsg, source: 'base' }]);
    }

    setIsGenerating(true);

    // Fine-tuned response placeholder
    const ftAssistantId = generateId();
    setMessages((prev) => [
      ...prev,
      { id: ftAssistantId, role: 'assistant', content: '', isStreaming: true, source: 'fine-tuned' },
    ]);

    // Base model response placeholder (if compare mode)
    const baseAssistantId = generateId();
    if (compareMode && baseModelId) {
      setBaseMessages((prev) => [
        ...prev,
        { id: baseAssistantId, role: 'assistant', content: '', isStreaming: true, source: 'base' },
      ]);
    }

    const abort = new AbortController();
    abortRef.current = abort;

    const ftMessages = buildApiMessages(messages, text);
    const baseApiMessages = compareMode ? buildApiMessages(baseMessages, text) : [];

    // Stream fine-tuned model
    const ftPromise = streamResponse(
      fineTunedModelId!,
      ftMessages,
      abort.signal,
      (token) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ftAssistantId ? { ...m, content: m.content + token } : m
          )
        );
      },
      () => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ftAssistantId ? { ...m, isStreaming: false } : m
          )
        );
      },
      (err) => {
        setError(err);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ftAssistantId
              ? { ...m, content: m.content || '⚠️ Error generating response', isStreaming: false }
              : m
          )
        );
      }
    );

    // Stream base model (if compare mode)
    let basePromise = Promise.resolve();
    if (compareMode && baseModelId) {
      basePromise = streamResponse(
        baseModelId,
        baseApiMessages,
        abort.signal,
        (token) => {
          setBaseMessages((prev) =>
            prev.map((m) =>
              m.id === baseAssistantId ? { ...m, content: m.content + token } : m
            )
          );
        },
        () => {
          setBaseMessages((prev) =>
            prev.map((m) =>
              m.id === baseAssistantId ? { ...m, isStreaming: false } : m
            )
          );
        },
        (err) => {
          setBaseMessages((prev) =>
            prev.map((m) =>
              m.id === baseAssistantId
                ? { ...m, content: m.content || '⚠️ Error generating response', isStreaming: false }
                : m
            )
          );
        }
      );
    }

    await Promise.all([ftPromise, basePromise]);
    setIsGenerating(false);
    abortRef.current = null;
  }, [
    inputValue,
    isGenerating,
    apiKey,
    messages,
    baseMessages,
    compareMode,
    baseModelId,
    fineTunedModelId,
    buildApiMessages,
    streamResponse,
  ]);

  // ── Stop generation ───────────────────────────────────────────────────────
  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setIsGenerating(false);
    setMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
    setBaseMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
  }, []);

  // ── Clear conversation ────────────────────────────────────────────────────
  const handleClear = useCallback(() => {
    setMessages([]);
    setBaseMessages([]);
    setError(null);
  }, []);

  // ── Keyboard ──────────────────────────────────────────────────────────────
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  // ── Truncated model ID for display ────────────────────────────────────────
  const displayModelId = useMemo(() => {
    if (!fineTunedModelId) return null;
    if (fineTunedModelId.length > 45) {
      return fineTunedModelId.slice(0, 20) + '…' + fineTunedModelId.slice(-20);
    }
    return fineTunedModelId;
  }, [fineTunedModelId]);

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Empty state: no model trained ─────────────────────────────────────────
  if (!fineTunedModelId) {
    return (
      <div className={styles.playground}>
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>
            {isTraining ? '⏳' : '🧪'}
          </div>
          <h3 className={styles.emptyTitle}>
            {isTraining
              ? 'Tu modelo se está entrenando...'
              : 'Entrena tu modelo primero'}
          </h3>
          <p className={styles.emptyDescription}>
            {isTraining
              ? `El entrenamiento está en progreso${
                  metadata.progress ? ` (${metadata.progress}%)` : ''
                }. El playground estará disponible cuando el modelo esté listo.`
              : 'El playground te permite probar tu modelo fine-tuneado en conversaciones reales. Primero necesitas completar el entrenamiento.'}
          </p>
          {isTraining && metadata.progress !== undefined && (
            <div className={styles.statusTraining}>
              <span className={styles.statusTrainingDot} />
              Entrenando — {metadata.progress}%
            </div>
          )}
          {!isTraining && onSwitchTab && (
            <button
              className={styles.emptyAction}
              onClick={() => onSwitchTab(3)}
            >
              Ir a Training →
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Message renderer ──────────────────────────────────────────────────────
  const renderMessages = (
    msgs: ChatMessage[],
    endRef: React.RefObject<HTMLDivElement | null>,
    isBase = false
  ) => (
    <div className={styles.messages}>
      {msgs.length === 0 && (
        <div className={styles.welcome}>
          <div className={styles.welcomeIcon}>{isBase ? '📦' : '💬'}</div>
          <h4 className={styles.welcomeTitle}>{isBase ? 'Modelo base' : 'Prueba tu modelo'}</h4>
          <p className={styles.welcomeHint}>
            {isBase
              ? 'Envía un mensaje para probar el modelo base'
              : 'Envía un mensaje para probar el modelo fine-tuneado'}
          </p>
        </div>
      )}
      {msgs.map((msg) => (
        <div
          key={msg.id}
          className={`${styles.message} ${
            msg.role === 'user' ? styles.messageUser : styles.messageAssistant
          }`}
        >
          <div
            className={`${styles.messageAvatar} ${
              msg.role === 'user'
                ? styles.messageAvatarUser
                : styles.messageAvatarAssistant
            }`}
          >
            {msg.role === 'user' ? 'U' : '⚡'}
          </div>
          <div
            className={`${styles.messageBubble} ${
              msg.role === 'user'
                ? styles.messageBubbleUser
                : styles.messageBubbleAssistant
            } ${msg.isStreaming && msg.content ? styles.streamingCursor : ''}`}
          >
            {msg.isStreaming && !msg.content ? (
              <div className={styles.typingDots}>
                <span />
                <span />
                <span />
              </div>
            ) : (
              msg.content
            )}
          </div>
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );

  // ── Main layout ───────────────────────────────────────────────────────────
  return (
    <div className={styles.playground}>
      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <div className={styles.toolbar}>
        <div className={styles.modelBadge}>
          <span className={styles.modelBadgeDot} />
          {displayModelId}
        </div>

        <div className={styles.toolbarSeparator} />

        <div className={styles.toolbarGroup}>
          <span className={styles.toolbarLabel}>Temp</span>
          <input
            type="range"
            className={styles.toolbarSlider}
            min={0}
            max={2}
            step={0.1}
            value={temperature}
            onChange={(e) => setTemperature(parseFloat(e.target.value))}
          />
          <span className={styles.toolbarValue}>{temperature.toFixed(1)}</span>
        </div>

        <div className={styles.toolbarGroup}>
          <span className={styles.toolbarLabel}>Max tok</span>
          <input
            type="range"
            className={styles.toolbarSlider}
            min={256}
            max={8192}
            step={256}
            value={maxTokens}
            onChange={(e) => setMaxTokens(parseInt(e.target.value))}
          />
          <span className={styles.toolbarValue}>{maxTokens}</span>
        </div>

        <div className={styles.toolbarRight}>
          {baseModelId && (
            <label className={styles.compareToggle}>
              <input
                type="checkbox"
                checked={compareMode}
                onChange={(e) => {
                  setCompareMode(e.target.checked);
                  if (!e.target.checked) setBaseMessages([]);
                }}
              />
              Comparar con base
            </label>
          )}
          {messages.length > 0 && (
            <button className={styles.clearBtn} onClick={handleClear}>
              Limpiar
            </button>
          )}
        </div>
      </div>

      {/* ── System prompt banner ─────────────────────────────────────────── */}
      {systemPrompt && (
        <div className={styles.systemPromptBanner}>
          <span className={styles.systemPromptLabel}>System</span>
          <div className={styles.systemPromptText}>{systemPrompt}</div>
        </div>
      )}

      {/* ── API Key banner ───────────────────────────────────────────────── */}
      {apiKeyLoading ? (
        <div className={styles.apiKeyBanner}>
          <span className={styles.apiKeyBannerIcon}>🔑</span>
          <span className={styles.apiKeyBannerText}>Verificando API key...</span>
        </div>
      ) : apiKeySaved && !showManualKey ? (
        <div className={styles.apiKeyBanner}>
          <span className={styles.apiKeyBannerIcon}>🔑</span>
          <div className={styles.apiKeySet}>
            ✓ {apiKeySource === 'cached'
              ? `Usando tu API key de ${providerLabel} (guardada del entrenamiento)`
              : `API key de ${providerLabel} configurada`}
          </div>
          <button className={styles.apiKeyChange} onClick={handleChangeApiKey}>
            Cambiar
          </button>
        </div>
      ) : (
        <div className={styles.apiKeyBanner}>
          <span className={styles.apiKeyBannerIcon}>🔑</span>
          <span className={styles.apiKeyBannerText}>
            API key de {providerLabel} para inferencia:
          </span>
          <input
            type="password"
            className={styles.apiKeyInput}
            placeholder={getProviderKeyPlaceholder(provider)}
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSaveApiKey()}
          />
          <button className={styles.apiKeySave} onClick={handleSaveApiKey}>
            Guardar
          </button>
        </div>
      )}

      {/* ── Chat area ────────────────────────────────────────────────────── */}
      <div className={styles.chatArea}>
        <div className={styles.chatColumn}>
          {compareMode && (
            <div
              className={`${styles.chatColumnHeader} ${styles.chatColumnHeaderFt}`}
            >
              ⚡ Fine-tuned — {metadata.base_model_name || fineTunedModelId}
            </div>
          )}
          {renderMessages(messages, messagesEndRef)}
        </div>

        {compareMode && baseModelId && (
          <>
            <div className={styles.chatColumnDivider} />
            <div className={styles.chatColumn}>
              <div
                className={`${styles.chatColumnHeader} ${styles.chatColumnHeaderBase}`}
              >
                📦 Base — {metadata.base_model_name || baseModelId}
              </div>
              {renderMessages(baseMessages, baseMessagesEndRef, true)}
            </div>
          </>
        )}
      </div>

      {/* ── Error toast ──────────────────────────────────────────────────── */}
      {error && (
        <div className={styles.errorToast}>
          ⚠️ {error}
          <button
            className={styles.errorDismiss}
            onClick={() => setError(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* ── Input bar ────────────────────────────────────────────────────── */}
      <div className={styles.inputBar}>
        <div className={styles.inputWrapper}>
          <textarea
            ref={textareaRef}
            className={styles.input}
            placeholder={
              apiKeyLoading
                ? 'Cargando...'
                : !apiKeySaved
                ? 'Configura tu API key primero...'
                : 'Escribe un mensaje para probar tu modelo...'
            }
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!apiKeySaved || isGenerating}
            rows={1}
          />
        </div>
        {isGenerating ? (
          <button
            className={`${styles.sendBtn} ${styles.stopBtn}`}
            onClick={handleStop}
          >
            ■
          </button>
        ) : (
          <button
            className={styles.sendBtn}
            onClick={handleSend}
            disabled={!inputValue.trim() || !apiKeySaved}
          >
            ↑
          </button>
        )}
      </div>
    </div>
  );
}