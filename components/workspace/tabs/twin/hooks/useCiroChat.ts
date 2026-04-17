// components/workspace/tabs/twin/hooks/useCiroChat.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro Knowledge Chat Hook v4.0 — Charts + Maps + Persistence
// ═══════════════════════════════════════════════════════════════════
//
// v4.0: Handles `map` SSE events from the backend render_map tool.
//   When the backend emits { type: 'map', spec: {...} }, this hook
//   injects a ```map JSON block into the accumulated content string.
//   CiroChat.tsx's parser then renders it as an interactive MapRenderer.
//   Same bridge pattern as charts — seamless and invisible to the user.
//
// v3.0: Handles `chart` SSE events from the backend tool-use pipeline.
// v2.0: Chats persist to `ciro_chats` table in Supabase.
//
// SSE EVENT TYPES:
//   delta  — text token from Claude → appended to content
//   chart  — render_chart tool result → injected as ```chart block
//   map    — render_map tool result → injected as ```map block
//   done   — stream complete → finalize message + persist
//   error  — stream error → show error state
//
// ═══════════════════════════════════════════════════════════════════

import { useState, useCallback, useRef, useEffect } from 'react';

// ============================================================================
// TYPES
// ============================================================================

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  streaming?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
  error?: string;
}

export interface CiroChatMeta {
  id: string;
  snippetId: string;
  snippetName: string;
  folderName: string;
  category: string;
  title: string;
  messageCount: number;
  updatedAt: string;
}

export interface UseCiroChatReturn {
  messages: ChatMessage[];
  isStreaming: boolean;
  isWaiting: boolean;
  error: string | null;
  totalUsage: { inputTokens: number; outputTokens: number };
  chatId: string | null;
  recentChats: CiroChatMeta[];
  recentChatsLoading: boolean;
  send: (question: string) => void;
  cancel: () => void;
  clear: () => void;
  hasMessages: boolean;
  activeSnippetId: string | null;
  resumeChat: (chatId: string) => void;
  refreshRecent: () => void;
  newChat: () => void;
}

interface UseCiroChatOptions {
  snippetId: string | null;
  projectId: string;
  snippetName?: string;
  folderName?: string;
  category?: string;
  onComplete?: (message: ChatMessage) => void;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const API_URL = '/api/canvas-workflows/ciro/knowledge';
const CHATS_API = '/api/canvas-workflows/ciro/chats';
const MAX_HISTORY_TO_SEND = 10;

// ============================================================================
// HOOK
// ============================================================================

export function useCiroChat({
  snippetId,
  projectId,
  snippetName = '',
  folderName = '',
  category = 'general',
  onComplete,
}: UseCiroChatOptions): UseCiroChatReturn {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [totalUsage, setTotalUsage] = useState({ inputTokens: 0, outputTokens: 0 });
  const [chatId, setChatId] = useState<string | null>(null);
  const [recentChats, setRecentChats] = useState<CiroChatMeta[]>([]);
  const [recentChatsLoading, setRecentChatsLoading] = useState(false);

  const boundSnippetRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const chatIdRef = useRef<string | null>(null);
  chatIdRef.current = chatId;

  // ── Load recent chats ──
  const refreshRecent = useCallback(async () => {
    if (!projectId) return;
    setRecentChatsLoading(true);
    try {
      const res = await fetch(`${CHATS_API}?projectId=${projectId}&limit=20`);
      if (!res.ok) { setRecentChatsLoading(false); return; }
      const data = await res.json();
      setRecentChats(data.chats || []);
    } catch { /* non-fatal */ } finally {
      setRecentChatsLoading(false);
    }
  }, [projectId]);

  useEffect(() => { refreshRecent(); }, [refreshRecent]);

  // ── Reset when snippet changes ──
  useEffect(() => {
    if (snippetId !== boundSnippetRef.current) {
      if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
      setMessages([]);
      setIsStreaming(false);
      setIsWaiting(false);
      setError(null);
      setChatId(null);
      setTotalUsage({ inputTokens: 0, outputTokens: 0 });
      boundSnippetRef.current = snippetId;
    }
  }, [snippetId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => { if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; } };
  }, []);

  // ── Resume a specific chat ──
  const resumeChat = useCallback(async (id: string) => {
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
    setIsStreaming(false);
    setIsWaiting(false);
    setError(null);
    try {
      const res = await fetch(`${CHATS_API}?chatId=${id}`);
      if (!res.ok) return;
      const data = await res.json();
      const chat = data.chat;
      if (chat) {
        setChatId(chat.id);
        setMessages(chat.messages || []);
        setTotalUsage({ inputTokens: chat.totalInputTokens || 0, outputTokens: chat.totalOutputTokens || 0 });
        boundSnippetRef.current = chat.snippetId;
      }
    } catch { /* non-fatal */ }
  }, []);

  // ── Persist to Supabase ──
  async function persistChat(
    msgs: ChatMessage[],
    usage: { inputTokens: number; outputTokens: number },
  ): Promise<string | null> {
    try {
      const cleanMessages = msgs
        .filter(m => !m.streaming && m.content)
        .map(m => ({ id: m.id, role: m.role, content: m.content, timestamp: m.timestamp, ...(m.usage ? { usage: m.usage } : {}) }));

      const firstUserMsg = cleanMessages.find(m => m.role === 'user');

      const res = await fetch(CHATS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: chatIdRef.current,
          projectId,
          snippetId,
          snippetName,
          folderName,
          category,
          title: firstUserMsg?.content?.slice(0, 120) || '',
          messages: cleanMessages,
          messageCount: cleanMessages.length,
          totalInputTokens: usage.inputTokens,
          totalOutputTokens: usage.outputTokens,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        return data.chatId || chatIdRef.current;
      }
    } catch { /* non-fatal */ }
    return chatIdRef.current;
  }

  // ── Send ──
  const send = useCallback(async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || !snippetId || isStreaming) return;

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);

    const userMsg: ChatMessage = { id: `user-${Date.now()}`, role: 'user', content: trimmed, timestamp: Date.now() };
    const assistantId = `assistant-${Date.now()}`;
    const assistantMsg: ChatMessage = { id: assistantId, role: 'assistant', content: '', timestamp: Date.now(), streaming: true };

    const prevMessages = [...messages];

    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setIsStreaming(true);
    setIsWaiting(true);

    try {
      const historyForApi = prevMessages
        .filter(m => !m.streaming && !m.error)
        .slice(-MAX_HISTORY_TO_SEND)
        .map(m => ({ role: m.role, content: m.content }));

      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, snippetId, projectId, history: historyForApi }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errBody.error || `Request failed (${res.status})`);
      }
      if (!res.body) throw new Error('No response body');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullContent = '';
      let usage: { inputTokens: number; outputTokens: number } | undefined;
      let waitingCleared = false;

      // ── Throttled UI update ──
      let pendingFlush = false;
      const flushContent = () => {
        pendingFlush = false;
        setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, content: fullContent } : m));
      };
      const scheduleFlush = () => {
        if (!pendingFlush) {
          pendingFlush = true;
          requestAnimationFrame(flushContent);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const t = line.trim();
          if (!t || !t.startsWith('data: ')) continue;
          try {
            const event = JSON.parse(t.slice(6));

            if (event.type === 'delta' && event.text) {
              // ── Text delta — standard prose streaming ──
              if (!waitingCleared) { setIsWaiting(false); waitingCleared = true; }
              fullContent += event.text;
              scheduleFlush();

            } else if (event.type === 'chart' && event.spec) {
              // ── Chart event — inject as ```chart block ──
              if (!waitingCleared) { setIsWaiting(false); waitingCleared = true; }
              const chartBlock = '\n\n```chart\n' + JSON.stringify(event.spec, null, 2) + '\n```\n\n';
              fullContent += chartBlock;
              scheduleFlush();

            } else if (event.type === 'map' && event.spec) {
              // ── v4.0: Map event — inject as ```map block ──
              // The backend's tool-use pipeline emits this when Claude calls
              // render_map. We bridge it into the content string as a fenced
              // code block that CiroChat.tsx's parser knows how to render
              // via <MapRenderer>. Same pattern as charts.
              if (!waitingCleared) { setIsWaiting(false); waitingCleared = true; }
              const mapBlock = '\n\n```map\n' + JSON.stringify(event.spec, null, 2) + '\n```\n\n';
              fullContent += mapBlock;
              scheduleFlush();

            } else if (event.type === 'done') {
              usage = event.usage;

            } else if (event.type === 'error') {
              throw new Error(event.error || 'Stream error');
            }
          } catch (e: any) {
            if (e.message?.includes('Stream')) throw e;
          }
        }
      }

      // Final flush
      if (pendingFlush) flushContent();

      const completedMsg: ChatMessage = { id: assistantId, role: 'assistant', content: fullContent, timestamp: Date.now(), streaming: false, usage };
      const allMessages = [...prevMessages, userMsg, completedMsg];

      setMessages(prev => prev.map(m => (m.id === assistantId ? completedMsg : m)));

      const newUsage = {
        inputTokens: totalUsage.inputTokens + (usage?.inputTokens ?? 0),
        outputTokens: totalUsage.outputTokens + (usage?.outputTokens ?? 0),
      };
      setTotalUsage(newUsage);

      const savedId = await persistChat(allMessages, newUsage);
      if (savedId && savedId !== chatIdRef.current) setChatId(savedId);
      refreshRecent();
      onCompleteRef.current?.(completedMsg);
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, streaming: false, content: m.content || '*(Cancelled)*' } : m));
      } else {
        setError(err.message || 'Something went wrong');
        setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, streaming: false, error: err.message, content: '' } : m));
      }
    } finally {
      setIsStreaming(false);
      setIsWaiting(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [snippetId, projectId, messages, isStreaming, totalUsage, refreshRecent]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = useCallback(() => { if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; } }, []);
  const clear = useCallback(() => { cancel(); setMessages([]); setError(null); setChatId(null); setTotalUsage({ inputTokens: 0, outputTokens: 0 }); }, [cancel]);
  const newChat = useCallback(() => { clear(); }, [clear]);

  return {
    messages, isStreaming, isWaiting, error, totalUsage, chatId,
    recentChats, recentChatsLoading,
    send, cancel, clear, hasMessages: messages.length > 0,
    activeSnippetId: snippetId, resumeChat, refreshRecent, newChat,
  };
}
