// app/api/chat/lib/history.ts
// ============================================================
// 📜 MÓDULO DE HISTORIAL - Gestión y compresión de mensajes.
// ============================================================

import type { ChatMessage, ContentPart } from './types';

// ------------------------------------------------------------
// Límites de Tokens (aproximados para Gemini)
// ------------------------------------------------------------
const LIMITS = {
  system: 4000,      // System prompt
  history: 16000,    // Historial de chat
  prompt: 8000,      // Prompt del usuario
  context: 32000,    // RAG context
  response: 8000,    // Respuesta esperada
  total: 128000,     // Context window total de Gemini 2.0/2.5
};

// ------------------------------------------------------------
// Utilidades de Tokens
// ------------------------------------------------------------

/**
 * Estimación simple de tokens (4 chars ≈ 1 token)
 */
function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Extraer texto de un mensaje (puede ser string o ContentPart[])
 */
function extractText(content: string | ContentPart[]): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  
  const textPart = content.find(p => p.type === 'text');
  return textPart?.text || '';
}

// ------------------------------------------------------------
// Compresión de Texto
// ------------------------------------------------------------

/**
 * 🗜️ Comprimir texto largo preservando inicio y final
 * Técnica "cannonball" de AnythingLLM
 */
function cannonball(text: string, targetTokens: number): string {
  const currentTokens = estimateTokens(text);
  
  if (currentTokens <= targetTokens) return text;
  
  // Calcular cuántos caracteres mantener
  const targetChars = targetTokens * 4;
  const keepEach = Math.floor(targetChars / 2) - 20; // -20 para el separador
  
  if (keepEach <= 0) return text.substring(0, targetChars);
  
  const start = text.substring(0, keepEach);
  const end = text.substring(text.length - keepEach);
  
  return `${start}\n\n[... contenido comprimido (${currentTokens - targetTokens} tokens omitidos) ...]\n\n${end}`;
}

// ------------------------------------------------------------
// Conversión de Historial
// ------------------------------------------------------------

/**
 * 📜 Convertir historial a formato de prompt para Gemini
 */
export function convertToPromptHistory(history: ChatMessage[]): Array<{
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}> {
  return history
    .filter(msg => {
      // Solo mensajes de user o assistant/model
      return msg.role === 'user' || msg.role === 'assistant' || msg.role === 'model';
    })
    .map(msg => {
      const text = extractText(msg.content);
      return {
        role: (msg.role === 'assistant' ? 'model' : msg.role) as 'user' | 'model',
        parts: [{ text: text || ' ' }], // Gemini no acepta texto vacío
      };
    })
    .filter(msg => msg.parts[0].text.trim().length > 0);
}

// ------------------------------------------------------------
// Compresión de Historial
// ------------------------------------------------------------

/**
 * 🔄 Comprimir historial para caber en el context window
 * Prioriza los mensajes más recientes
 */
export function compressHistory(
  history: ChatMessage[],
  maxTokens: number = LIMITS.history
): ChatMessage[] {
  if (history.length === 0) return [];
  
  // Invertir para procesar desde el más reciente
  const reversed = [...history].reverse();
  const compressed: ChatMessage[] = [];
  let totalTokens = 0;
  
  for (let i = 0; i < reversed.length; i++) {
    const msg = reversed[i];
    const text = extractText(msg.content);
    const msgTokens = estimateTokens(text);
    
    // Los primeros 6 mensajes (3 pares user/assistant) son prioritarios
    const isRecent = i < 6;
    
    if (totalTokens + msgTokens <= maxTokens) {
      // Cabe completo
      compressed.unshift(msg);
      totalTokens += msgTokens;
    } else if (isRecent) {
      // Es reciente pero no cabe, intentar comprimir
      const availableTokens = maxTokens - totalTokens;
      const maxMsgTokens = Math.floor(availableTokens * 0.8); // Dejar margen
      
      if (maxMsgTokens > 100) { // Solo si vale la pena
        const compressedText = cannonball(text, maxMsgTokens);
        compressed.unshift({
          ...msg,
          content: compressedText,
        });
        totalTokens += estimateTokens(compressedText);
      }
    } else {
      // No es reciente y no cabe, lo descartamos
      console.log(`📜 [HISTORY] Descartando mensaje antiguo (${msgTokens} tokens)`);
      break;
    }
  }
  
  console.log(`📜 [HISTORY] ${history.length} → ${compressed.length} mensajes (${totalTokens} tokens aprox)`);
  
  return compressed;
}

// ------------------------------------------------------------
// Filtrado de Mensajes
// ------------------------------------------------------------

/**
 * 🎯 Filtrar mensajes de sistema internos del historial
 */
export function filterInternalMessages(history: ChatMessage[]): ChatMessage[] {
  return history.filter(msg => {
    const text = extractText(msg.content);
    
    // Filtrar mensajes de resumen interno
    if (text.startsWith('**Resumen interno:**')) return false;
    if (text.startsWith('[SYSTEM]')) return false;
    if (text.startsWith('[INTERNAL]')) return false;
    
    // Filtrar mensajes vacíos
    if (text.trim().length === 0) return false;
    
    return true;
  });
}

// ------------------------------------------------------------
// Cálculo de Presupuesto de Tokens
// ------------------------------------------------------------

interface TokenBudget {
  available: number;
  breakdown: {
    system: number;
    history: number;
    context: number;
    prompt: number;
    reserved_response: number;
    total_used: number;
    total_available: number;
  };
  warnings: string[];
}

/**
 * 🧮 Calcular presupuesto de tokens disponibles
 */
export function calculateTokenBudget(
  systemPrompt: string,
  history: ChatMessage[],
  ragContext: string,
  userPrompt: string
): TokenBudget {
  const systemTokens = estimateTokens(systemPrompt);
  const historyTokens = history.reduce((sum, msg) => sum + estimateTokens(extractText(msg.content)), 0);
  const contextTokens = estimateTokens(ragContext);
  const promptTokens = estimateTokens(userPrompt);
  
  const totalUsed = systemTokens + historyTokens + contextTokens + promptTokens + LIMITS.response;
  const available = LIMITS.total - totalUsed;
  
  const warnings: string[] = [];
  
  if (historyTokens > LIMITS.history) {
    warnings.push(`Historial excede límite recomendado (${historyTokens}/${LIMITS.history})`);
  }
  if (contextTokens > LIMITS.context) {
    warnings.push(`Contexto RAG excede límite recomendado (${contextTokens}/${LIMITS.context})`);
  }
  if (available < 1000) {
    warnings.push(`Poco espacio disponible para respuesta (${available} tokens)`);
  }
  
  return {
    available: Math.max(0, available),
    breakdown: {
      system: systemTokens,
      history: historyTokens,
      context: contextTokens,
      prompt: promptTokens,
      reserved_response: LIMITS.response,
      total_used: totalUsed,
      total_available: LIMITS.total,
    },
    warnings,
  };
}

// ------------------------------------------------------------
// Resumen de Historial
// ------------------------------------------------------------

/**
 * 📊 Generar resumen compacto del historial para contexto
 * Útil cuando el historial es muy largo
 */
export function generateHistorySummary(history: ChatMessage[]): string {
  if (history.length <= 4) return '';
  
  // Tomar solo los mensajes más antiguos para resumir
  const oldMessages = history.slice(0, -4);
  
  const keywords: string[] = [];
  
  for (const msg of oldMessages) {
    const text = extractText(msg.content).toLowerCase();
    
    // Extraer palabras clave simples (palabras largas = probablemente importantes)
    const words = text
      .split(/\s+/)
      .filter(w => w.length > 5 && !commonWords.has(w))
      .slice(0, 3);
    
    keywords.push(...words);
  }
  
  // Deduplicar y limitar
  const uniqueKeywords = [...new Set(keywords)].slice(0, 10);
  
  if (uniqueKeywords.length === 0) return '';
  
  return `[Temas previos en la conversación: ${uniqueKeywords.join(', ')}]`;
}

// Palabras comunes a filtrar
const commonWords = new Set([
  'sobre', 'para', 'como', 'donde', 'cuando', 'porque', 'aunque',
  'también', 'puede', 'pueden', 'podría', 'podrían', 'tiene', 'tienen',
  'hacer', 'hecho', 'siendo', 'estado', 'estar', 'están', 'están',
  'about', 'where', 'which', 'would', 'could', 'should', 'there',
  'their', 'being', 'these', 'those', 'after', 'before', 'between',
]);

// ------------------------------------------------------------
// Exportación de límites
// ------------------------------------------------------------
export { LIMITS as TOKEN_LIMITS };
