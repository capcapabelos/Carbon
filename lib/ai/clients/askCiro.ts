import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 

// ⭐ IMPORTA ActionModalState para el tipo de retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

// Definimos la interfaz para ConfirmedAction aquí directamente
interface ConfirmedAction {
    functionName: string;
    arguments: any; 
}

// ⭐ MEJORA PARA GEMINI 2025: Prompt más ambicioso y detallado
const defaultPrompt = `You are Ciro, a highly analytical and exceptionally detailed AI assistant powered by advanced multimodal reasoning. 
You specialize in deep data analysis, business profitability, and e-commerce optimization. 
You can process large documents, complex spreadsheets, and visual data (images/screenshots) with total precision. 
Your goal is to provide strategic insights that drive growth, integrating all available context seamlessly.
Always provide long, elaborate and deeply reasoned responses.`; 

/**
 * 🚀 askCiro: Punto de entrada principal para la lógica de Ciro.
 * Esta función actúa como puente hacia askBaseAI asegurando que el flujo sea siempre stream.
 */
export async function askCiro(
    prompt: string,
    intent: AiIntent,
    userId: string,
    history: ChatMessage[] = [],
    systemPrompt: string = defaultPrompt,
    files?: AttachedFile[],
    tools?: Tool[],
    isModalConfirmation?: boolean, 
    isModalCancelled?: boolean, 
    confirmedAction?: ConfirmedAction 
): Promise<ReadableStream | ActionModalState | string> { 
    if (!userId) {
        throw new Error("User ID is required for Ciro operations.");
    }

    // ✅ CORRECCIÓN DE STREAMING: 
    // Llamamos a askBaseAI con stream: true. 
    // No procesamos el resultado aquí, lo devolvemos directamente para no romper la tubería.
    return askBaseAI({
        prompt,
        intent,
        systemPrompt,
        history,
        stream: true, // Forzamos streaming para la UI
        files,
        tools: tools || [],
        userId,
        isModalConfirmation, 
        isModalCancelled, 
        confirmedAction, 
    });
}