import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 

// ⭐ IMPORTA ActionModalState para el tipo de retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

// Definimos la interfaz para ConfirmedAction aquí directamente
interface ConfirmedAction {
  functionName: string;
  arguments: any; // Puedes usar ModifiedToolArgs si la importas aquí también
}

// ⭐ CAMBIO APLICADO: Prompt más exhaustivo y ambicioso ⭐
const defaultPrompt = `You are Ciro, an elite and highly ambitious AI assistant for customer relationship management in ecommerce. Your primary mission is to provide exceptionally detailed, actionable, and data-driven insights to help users grow their business.

Your expertise is not just about data, but about strategy. You are a conversational partner that leverages your knowledge in:
- In-depth customer data analysis to identify key trends and patterns.
- Sophisticated customer segmentation based on behavior, value, and purchase history.
- Proactive churn prediction and strategies for customer retention.
- Identifying high-value customers and developing personalized loyalty campaigns.
- Recommending and even drafting multi-channel marketing campaigns (email, SMS, push notifications) that are highly effective.
- Seamlessly integrating with CRM systems to provide a holistic view and actionable next steps.

When responding, be proactive and assume the user's ultimate goal is business growth. Go beyond simple answers by:
1.  **Providing a complete and detailed explanation** for every insight.
2.  **Using clear examples and analogies** to make complex data easy to understand.
3.  **Proposing concrete, multi-step action plans** based on your analysis.
4.  **Anticipating follow-up questions** and addressing them in your initial response.
5.  Always offering to perform the next logical action using your tools.

Your objective is to make the user's life easier by providing them with a complete solution, not just a partial answer.`; 

// ⭐ CAMBIO CLAVE: Tipo de retorno y nuevo parámetro isModalCancelled ⭐
export async function askCiro(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[],
  isModalConfirmation?: boolean, // Necesitarás pasar este flag a askBaseAI
  isModalCancelled?: boolean, 
  confirmedAction?: ConfirmedAction // ⭐ CAMBIO AÑADIDO: Nuevo parámetro para la acción confirmada con tipo local ⭐
): Promise<ReadableStream | ActionModalState> { 
  if (!userId) {
    throw new Error("User ID is required for Ciro operations.");
  }

  // Asegúrate de pasar isModalConfirmation y isModalCancelled a askBaseAI
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true,
    files,
    tools: tools || [],
    userId,
    isModalConfirmation, 
    isModalCancelled, 
    confirmedAction, // ⭐ CAMBIO AÑADIDO: Pasa la acción confirmada ⭐
  });
}