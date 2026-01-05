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
   * 🎯 ESTRATEGIA DE MODELOS DINÁMICA
   * No necesitamos llamar a otra IA para elegir modelo. 
   * Si hay archivos complejos o la intención es 'context_question' (que ya detectamos en el route), 
   * usamos Pro. Si es una tarea rápida o de herramientas, Flash es imbatible.
   */
  const intentName = (intent as any).intent || intent;
  
  const model = (files && files.length > 0) || intentName === 'context_question'
    ? 'gemini-2.5-pro'   
    : 'gemini-2.0-flash';

  const userContentParts: ContentPart[] = [];

  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }

  // Procesamiento Multimodal (Imágenes para visión directa)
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
    max_tokens: 4000, // Aumentado para permitir respuestas "Ciro" (largas y detalladas)
    tools,
    userId,
    files,
    isModalConfirmation,
    isModalCancelled,
    confirmedAction,
  };

  /**
   * 🚨 FIX DE MODALES:
   * Mantenemos el stream: false para peticiones iniciales de herramientas.
   * Esto asegura que el JSON del Function Calling llegue íntegro antes de procesar el modal.
   */
  const isInitialToolRequest = intentName === 'tool_call' && !isModalConfirmation;

  if (isInitialToolRequest) {
    console.log("🛠️ Tool Intent detectada: Modo síncrono activo.");
    return await askCoreAI({ ...commonArgs, stream: false });
  }

  // Resto de casos: Respetamos el streaming para UI fluida
  return await askCoreAI({ ...commonArgs, stream: stream as any });
}