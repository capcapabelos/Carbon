// components/workspace/tabs/twin/chat/CiroChat.tsx
// ═══════════════════════════════════════════════════════════════════
// Ciro Knowledge Chat — UI Component v4.0
// ═══════════════════════════════════════════════════════════════════
//
// v4.0: Map visualization blocks via MapRenderer. New block types:
//       'map' and 'map_pending'. Same pattern as charts — the hook
//       injects ```map JSON blocks from SSE events, both parsers
//       detect them, and the renderer dispatches to <MapRenderer>.
//
// v3.1: Streaming chart fix — completed ```chart blocks render
//       immediately during streaming.
//
// v3.0: Chart visualization blocks via Recharts.
// v2.1: Fix mermaid streaming — incomplete code blocks show placeholder.
// v2.0: Enhanced MarkdownRenderer with headings, input bar centered.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import type { ChatMessage, UseCiroChatReturn } from '../hooks/useCiroChat';
import MermaidDiagram from '../folders/MermaidDiagram';
import ChartRenderer, { parseChartSpec } from '../folders/utils/ChartRenderer';
import type { ChartSpec } from '../folders/utils/ChartRenderer';
import MapRenderer, { parseMapSpec } from '../folders/utils/MapRenderer';
import type { MapSpec } from '../folders/utils/MapRenderer';
import c from './ciroChat.module.css';

// ════════════════════════════════════════════════════════════════
// COMPONENT
// ════════════════════════════════════════════════════════════════

interface CiroChatProps {
  chat: UseCiroChatReturn;
  snippetName: string;
  onBack: () => void;
}

export default function CiroChat({ chat, snippetName, onBack }: CiroChatProps) {
  const { messages, isStreaming, isWaiting, totalUsage, send, cancel, clear } = chat;
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isWaiting]);

  useEffect(() => {
    if (!isStreaming) inputRef.current?.focus();
  }, [isStreaming]);

  const handleSend = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    send(trimmed);
    setInput('');
  }, [input, isStreaming, send]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  }, [handleSend]);

  const handleRetry = useCallback(() => {
    const lastUser = [...messages].reverse().find(m => m.role === 'user');
    if (lastUser) send(lastUser.content);
  }, [messages, send]);

  const hasInput = input.trim().length > 0;

  return (
    <div className={c.chatRoot}>
      {/* HEADER */}
      <div className={c.chatHeader}>
        <button className={c.backLink} onClick={onBack}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 3L5 8l5 5" /></svg>
          {snippetName}
        </button>
        <span style={{ flex: 1 }} />
        {messages.length > 0 && (
          <button className={c.clearBtn} onClick={clear} disabled={isStreaming}>Clear chat</button>
        )}
      </div>

      {/* MESSAGES */}
      <div className={c.messagesArea}>
        {messages.map(msg => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className={c.userRow}>
                <div className={c.userBubble}>{msg.content}</div>
              </div>
            );
          }

          if (msg.error) {
            return (
              <div key={msg.id} className={c.errorRow}>
                <div className={c.assistantLabel}>
                  <span className={c.ciroAvatar}>C</span>Ciro
                </div>
                <div className={c.errorBubble}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ flexShrink: 0, marginTop: 1 }}>
                    <circle cx="8" cy="8" r="6.5" /><path d="M8 5v3.5M8 10.5v.5" />
                  </svg>
                  {msg.error}
                </div>
                <button className={c.retryBtn} onClick={handleRetry}>Retry</button>
              </div>
            );
          }

          return (
            <div key={msg.id} className={c.assistantRow}>
              <div className={c.assistantLabel}>
                <span className={c.ciroAvatar}>C</span>Ciro
              </div>
              <div className={c.assistantContent}>
                <MarkdownRenderer content={msg.content} isStreaming={!!msg.streaming} />
                {msg.streaming && <span className={c.cursor} />}
              </div>
            </div>
          );
        })}

        {isWaiting && messages.length > 0 && messages[messages.length - 1]?.content === '' && (
          <div className={c.typingIndicator}>
            <span className={c.ciroAvatar} style={{ width: 14, height: 14, fontSize: 8 }}>C</span>
            <div className={c.typingDots}>
              <span className={c.typingDot} /><span className={c.typingDot} /><span className={c.typingDot} />
            </div>
            <span className={c.typingLabel}>Ciro is thinking…</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* INPUT BAR */}
      <div className={c.inputBar}>
        <div className={c.inputInner}>
          <input ref={inputRef} className={c.inputField} type="text"
            placeholder={`Ask Ciro about ${snippetName}…`}
            value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown} disabled={isStreaming}
          />
          {isStreaming ? (
            <button className={c.cancelBtn} onClick={cancel} title="Stop generating">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><rect x="3" y="3" width="10" height="10" rx="2" /></svg>
            </button>
          ) : (
            <button className={`${c.sendBtn} ${hasInput ? c.sendBtnActive : ''}`}
              onClick={handleSend} disabled={!hasInput} title="Send">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M14 8L2 14V9l7-1-7-1V2l12 6z" fill="currentColor" /></svg>
            </button>
          )}
        </div>
      </div>

      {totalUsage.outputTokens > 0 && !isStreaming && (
        <div className={c.usageFooter}>{totalUsage.inputTokens + totalUsage.outputTokens} tokens this session</div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// MARKDOWN RENDERER — Dual mode: light (streaming) / full (complete)
// ════════════════════════════════════════════════════════════════

type MarkdownBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: 2 | 3 | 4; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'mermaid'; code: string }
  | { type: 'mermaid_pending' }
  | { type: 'code_pending'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'chart'; spec: ChartSpec }
  | { type: 'chart_pending' }
  | { type: 'map'; spec: MapSpec }
  | { type: 'map_pending' };

function MarkdownRenderer({ content, isStreaming }: { content: string; isStreaming: boolean }) {
  const blocks = useMemo(() => {
    if (!content) return [];
    return isStreaming ? parseBlocksLight(content) : parseBlocksFull(content);
  }, [content, isStreaming]);

  if (!content) return null;

  return (
    <>
      {blocks.map((block, i) => {
        switch (block.type) {
          case 'heading':
            if (block.level === 2) return <h3 key={i} style={{ fontSize: '16px', marginTop: 20 }}><InlineMarkdown text={block.text} /></h3>;
            if (block.level === 3) return <h3 key={i}><InlineMarkdown text={block.text} /></h3>;
            return <h4 key={i}><InlineMarkdown text={block.text} /></h4>;

          case 'mermaid':
            return <div key={i} className={c.chatDiagram}><MermaidDiagram chart={block.code} /></div>;

          case 'mermaid_pending':
            return (
              <div key={i} className={c.chatDiagramPending}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" style={{ opacity: 0.5 }}>
                  <rect x="1" y="1" width="14" height="14" rx="3" /><path d="M4 8h8M8 4v8" />
                </svg>
                <span>Generating diagram…</span>
              </div>
            );

          case 'chart':
            return (
              <ChartRenderer
                key={i}
                spec={block.spec}
                showTable={true}
                styles={c}
              />
            );

          case 'chart_pending':
            return (
              <div key={i} className={c.chartPending}>
                <div className={c.chartPendingIcon}>
                  <span className={c.chartPendingBar} />
                  <span className={c.chartPendingBar} />
                  <span className={c.chartPendingBar} />
                </div>
                <span>Generating visualization…</span>
              </div>
            );

          case 'map':
            return (
              <MapRenderer
                key={i}
                spec={block.spec}
                showTable={true}
                styles={c}
              />
            );

          case 'map_pending':
            return (
              <div key={i} className={c.mapPending || c.chartPending}>
                <div className={c.mapPendingIcon || c.chartPendingIcon}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.5 }}>
                    <circle cx="12" cy="10" r="3" />
                    <path d="M12 2a8 8 0 018 8c0 5.4-8 12-8 12S4 15.4 4 10a8 8 0 018-8z" />
                  </svg>
                </div>
                <span className={c.mapPendingBar || c.chartPendingBar} />
                <span>Generating map…</span>
              </div>
            );

          case 'code':
            return <pre key={i}><code>{block.code}</code></pre>;

          case 'code_pending':
            return <pre key={i} style={{ opacity: 0.7 }}><code>{block.code}</code></pre>;

          case 'table':
            return (
              <div key={i} className={c.chatTableWrap}>
                <table className={c.chatTable}>
                  <thead><tr>{block.headers.map((h, hi) => <th key={hi}>{h}</th>)}</tr></thead>
                  <tbody>{block.rows.map((row, ri) => (
                    <tr key={ri}>{row.map((cell, ci) => <td key={ci}><InlineMarkdown text={cell} /></td>)}</tr>
                  ))}</tbody>
                </table>
              </div>
            );

          case 'list':
            return block.ordered
              ? <ol key={i}>{block.items.map((item, li) => <li key={li}><InlineMarkdown text={item} /></li>)}</ol>
              : <ul key={i}>{block.items.map((item, li) => <li key={li}><InlineMarkdown text={item} /></li>)}</ul>;

          case 'paragraph':
          default:
            return <p key={i}><InlineMarkdown text={block.text} /></p>;
        }
      })}
    </>
  );
}

// ════════════════════════════════════════════════════════════════
// LIGHT PARSER — For streaming. Fast. Prose + headings + lists +
// completed charts/maps/mermaid. Incomplete blocks show placeholders.
// ════════════════════════════════════════════════════════════════

function parseBlocksLight(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = text.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Headings
    const hMatch = line.match(/^(#{2,4})\s+(.+)/);
    if (hMatch) {
      const level = Math.min(hMatch[1].length, 4) as 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: hMatch[2] });
      i++; continue;
    }

    // Code fence — detect language, collect content, check if fence is closed
    if (line.match(/^```/)) {
      const lang = line.replace(/^```/, '').trim().toLowerCase();
      i++;
      const codeLines: string[] = [];
      let closed = false;
      while (i < lines.length) {
        if (lines[i].match(/^```\s*$/)) {
          closed = true;
          i++; // skip closing fence
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }

      const code = codeLines.join('\n');

      if (lang === 'mermaid') {
        if (closed) {
          blocks.push({ type: 'mermaid', code });
        } else {
          blocks.push({ type: 'mermaid_pending' });
        }
      } else if (lang === 'chart') {
        if (closed) {
          const spec = parseChartSpec(code);
          if (spec) {
            blocks.push({ type: 'chart', spec });
          } else {
            blocks.push({ type: 'code', lang: 'json', code });
          }
        } else {
          blocks.push({ type: 'chart_pending' });
        }
      } else if (lang === 'map') {
        // v4.0: Map blocks — same pattern as chart blocks
        if (closed) {
          const spec = parseMapSpec(code);
          if (spec) {
            blocks.push({ type: 'map', spec });
          } else {
            blocks.push({ type: 'code', lang: 'json', code });
          }
        } else {
          blocks.push({ type: 'map_pending' });
        }
      } else {
        if (closed) {
          blocks.push({ type: 'code', lang, code });
        } else {
          blocks.push({ type: 'code_pending', lang, code });
        }
      }
      continue;
    }

    // Lists
    const ulMatch = line.match(/^\s*[-*]\s+(.+)/);
    const olMatch = line.match(/^\s*\d+\.\s+(.+)/);
    if (ulMatch || olMatch) {
      const ordered = !!olMatch;
      const pattern = ordered ? /^\s*\d+\.\s+(.+)/ : /^\s*[-*]\s+(.+)/;
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(pattern);
        if (!m) break;
        items.push(m[1]); i++;
      }
      if (items.length > 0) { blocks.push({ type: 'list', ordered, items }); continue; }
    }

    // Empty
    if (!line.trim()) { i++; continue; }

    // Paragraph — collect until break
    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) break;
      if (l.match(/^```/)) break;
      if (l.match(/^#{2,4}\s+/)) break;
      if (l.match(/^\s*[-*]\s+/) || l.match(/^\s*\d+\.\s+/)) break;
      paraLines.push(l); i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

// ════════════════════════════════════════════════════════════════
// FULL PARSER — For completed messages. Handles everything.
// ════════════════════════════════════════════════════════════════

function parseBlocksFull(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = text.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Code fence
    const fenceMatch = line.match(/^```(\w*)\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || '').toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) { codeLines.push(lines[i]); i++; }
      if (i < lines.length) i++; // skip closing ```
      const code = codeLines.join('\n');

      if (lang === 'mermaid') {
        blocks.push({ type: 'mermaid', code });
      } else if (lang === 'chart') {
        const spec = parseChartSpec(code);
        if (spec) {
          blocks.push({ type: 'chart', spec });
        } else {
          blocks.push({ type: 'code', lang: 'json', code });
        }
      } else if (lang === 'map') {
        // v4.0: Map blocks
        const spec = parseMapSpec(code);
        if (spec) {
          blocks.push({ type: 'map', spec });
        } else {
          blocks.push({ type: 'code', lang: 'json', code });
        }
      } else {
        blocks.push({ type: 'code', lang, code });
      }
      continue;
    }

    // Headings (##, ###, ####)
    const hMatch = line.match(/^(#{2,4})\s+(.+)/);
    if (hMatch) {
      const level = Math.min(hMatch[1].length, 4) as 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: hMatch[2] });
      i++; continue;
    }

    // Table
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const tableLines: string[] = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('|') && lines[j].trim().endsWith('|')) {
        tableLines.push(lines[j]); j++;
      }
      if (tableLines.length >= 2) {
        const sepIdx = tableLines.findIndex(l => /^\|\s*[-:]+/.test(l));
        if (sepIdx >= 0) {
          const headers = parseCells(tableLines.slice(0, sepIdx).join(' '));
          const rows = tableLines.slice(sepIdx + 1).map(parseCells);
          if (headers.length > 0 && rows.length > 0) {
            blocks.push({ type: 'table', headers, rows }); i = j; continue;
          }
        }
      }
    }

    // List
    const ulMatch = line.match(/^\s*[-*]\s+(.+)/);
    const olMatch = line.match(/^\s*\d+\.\s+(.+)/);
    if (ulMatch || olMatch) {
      const ordered = !!olMatch;
      const pattern = ordered ? /^\s*\d+\.\s+(.+)/ : /^\s*[-*]\s+(.+)/;
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(pattern);
        if (!m) break;
        items.push(m[1]); i++;
      }
      if (items.length > 0) { blocks.push({ type: 'list', ordered, items }); continue; }
    }

    // Empty
    if (!line.trim()) { i++; continue; }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) break;
      if (l.match(/^```/)) break;
      if (l.match(/^#{2,4}\s+/)) break;
      if (l.trim().startsWith('|') && l.trim().endsWith('|')) break;
      if (l.match(/^\s*[-*]\s+/) || l.match(/^\s*\d+\.\s+/)) break;
      paraLines.push(l); i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

function parseCells(line: string): string[] {
  return line.split('|').map(s => s.trim()).filter(s => s.length > 0 && !/^[-:]+$/.test(s));
}

// ════════════════════════════════════════════════════════════════
// INLINE MARKDOWN
// ════════════════════════════════════════════════════════════════

function InlineMarkdown({ text }: { text: string }) {
  const parts = useMemo(() => parseInline(text), [text]);
  return (
    <>
      {parts.map((part, i) => {
        switch (part.type) {
          case 'bold': return <strong key={i}>{part.text}</strong>;
          case 'italic': return <em key={i}>{part.text}</em>;
          case 'code': return <code key={i}>{part.text}</code>;
          default: return <React.Fragment key={i}>{part.text}</React.Fragment>;
        }
      })}
    </>
  );
}

interface InlinePart { type: 'text' | 'bold' | 'italic' | 'code'; text: string; }

function parseInline(text: string): InlinePart[] {
  if (!text) return [];
  const parts: InlinePart[] = [];
  const regex = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    if (match[1]) parts.push({ type: 'code', text: match[1].slice(1, -1) });
    else if (match[2]) parts.push({ type: 'bold', text: match[2].slice(2, -2) });
    else if (match[3]) parts.push({ type: 'italic', text: match[3].slice(1, -1) });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) parts.push({ type: 'text', text: text.slice(lastIndex) });
  return parts.length > 0 ? parts : [{ type: 'text', text }];
}