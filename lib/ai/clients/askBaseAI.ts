import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { ActionModalState } from '@/lib/ai/types';

// --- SOBRECARGAS ---

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean;
  confirmedAction?: { functionName: string; arguments: any; };
}): Promise<ReadableStream | ActionModalState>;

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean;
  confirmedAction?: { functionName: string; arguments: any; };
}): Promise<string | ActionModalState>;

// --- IMPLEMENTACIÓN ---

export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  files,
  tools,
  userId,
  isModalConfirmation = false,
  isModalCancelled = false,
  confirmedAction,
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean;
  confirmedAction?: { functionName: string; arguments: any; };
}) {
  
  /**
   * 🎯 ESTRATEGIA DE MODELOS GEMINI 2025
   * Gemini 2.5 Pro para contextos densos, Gemini 2.0 Flash para velocidad.
   */
  const model = (files && files.length > 0) || (intent as any) === 'context_question' || (intent as any).intent === 'context_question'
    ? 'gemini-2.5-pro'   
    : 'gemini-2.0-flash';

  const userContentParts: ContentPart[] = [];

  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }

  // Procesamiento Multimodal
  if (files && files.length > 0) {
    for (const file of files) {
      if (file.type.startsWith('image/') && file.base64) {
        const base64Data = file.base64.includes('base64,') 
          ? file.base64.split('base64,')[1] 
          : file.base64;

        userContentParts.push({
          type: 'image_url', 
          image_url: { url: `data:${file.type};base64,${base64Data}` }
        });
      }
    }
  }

  if (userContentParts.length === 0) {
    userContentParts.push({ type: 'text', text: '...' });
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: userContentParts },
  ];

  const commonArgs = {
    messages,
    model,
    max_tokens: 1000,
    tools,
    userId,
    files,
    isModalConfirmation,
    isModalCancelled,
    confirmedAction,
  };

  /**
   * 🚨 FIX CRÍTICO PARA DISPARO DE MODALES:
   * Si la intención es 'tool_call' y NO estamos confirmando un modal ya abierto,
   * forzamos stream: false. 
   * * ¿Por qué? Si Gemini 2.0 empieza a streamear texto, a veces "olvida" enviar el JSON 
   * de la herramienta. Forzando la respuesta completa capturamos el modal 100% de las veces.
   */
  const isInitialToolRequest = ((intent as any) === 'tool_call' || (intent as any).intent === 'tool_call') && !isModalConfirmation;

  if (isInitialToolRequest) {
    console.log("🛠️ Tool Intent detectada: Forzando modo síncrono para capturar Function Calling.");
    return await askCoreAI({ ...commonArgs, stream: false });
  }

  // Para el resto de casos (texto normal o confirmaciones), respetamos el flag original
  if (stream === true) {
    return await askCoreAI({ ...commonArgs, stream: true });
  } else {
    return await askCoreAI({ ...commonArgs, stream: false });
  }
}