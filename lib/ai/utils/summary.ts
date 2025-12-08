import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

// Inicialización del cliente de OpenAI
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ⭐ FIRMA DE LA FUNCIÓN
export async function generateContextualSummary(
    history: ChatMessage[], 
    currentPrompt: string, 
    historicalSummary: string = '', 
    requiredLanguageCode: string = 'spa' // Asumiendo 'spa' como predeterminado
): Promise<{ historical: string; current: string }> {
    const processedHistory = history.map(msg => {
        let textContent: string;
        if (typeof msg.content === 'string') {
            textContent = msg.content;
        } else {
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : '';
        }
        
        // Excluir el resumen interno del historial
        if (msg.role === 'assistant' && textContent.startsWith('**Resumen interno:**')) {
            return null;
        }

        return `${msg.role}: ${textContent}`;
    }).filter(Boolean).join('\n');

    // ⭐ Prompt modificado para forzar una SALIDA PURA sin encabezados de formato
    const summaryPrompt = `
        You are an **AI Reasoning Generator**. Your sole task is to generate the "Reasoning Plan (CoT)" required to formulate the most detailed and accurate final answer for the user.

        **CRITICAL OUTPUT RULE:** Your entire output MUST consist ONLY of the step-by-step reasoning plan. **DO NOT** include any introductory sentences, conversational text, or the explicit "Reasoning Plan (CoT):" header. The output must be raw, plain text containing only the plan itself.

        **CRITICAL LANGUAGE RULE:** Your output MUST be written strictly in english.

        **CONTEXT RULE (RAG):** If the "Latest User Query" contains a section labeled as [CONTEXTO DE BRAIN RECUPERADO] (RETRIEVED BRAIN CONTEXT), your Chain-of-Thought (CoT) Reasoning Plan MUST use that information as a confirmed FACT and MUST plan the response to return that specific information. NEVER assume you lack the data if it is present in the context section.

        Rules for Generating the Reasoning Plan (CoT):
        1. **Chain-of-Thought Implementation:** The plan must be a logical, multi-step sequence of internal actions.
            * **Step 1:  (e.g., "The user asked for X, but I need Y and Z to answer completely. I will assume A, B, and C.")
            * **Step 2:  (e.g., "I must look up the current rate for X.", "I need to perform the calculation: (A * B) / C.")
            * **Step 3:  (e.g., "The final response must be structured in three parts: Context, Step-by-Step, and Conclusion.")
        2. **Be Exhaustive and Deep:** Apply deep root-cause analysis and delve into the topic effectively, never settling for superficial knowledge.
        3. **Maintain Action Type:** If the user asks for an action (e.g., "Describe the process," "Generate a summary"), the plan must reflect the steps to execute that action.
        
        

            ---
            Context Information (Conversation Summary):
            ${historicalSummary}

            Conversation History (last turns):
            ${processedHistory}

            ---
            Latest User Query: "${currentPrompt}"
        `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 500, 
            stream: false,
        });

        const fullSummary = response.choices[0]?.message?.content?.trim() || '';
        
        // ⭐ ¡SIN REGEX! El modelo devuelve el plan como salida pura.
        return {
            historical: '',
            current: fullSummary, // El contenido completo es ahora el plan puro
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}