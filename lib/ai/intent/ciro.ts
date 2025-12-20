import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

// Tipos de intención actualizados
type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

interface CiroIntentResult {
    intent: CiroIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string;
}

// 🎯 CAMBIO 1: La función de clasificación ahora acepta el contexto proactivo
async function classifyIntentWithAI(prompt: string, outlookContext: string): Promise<CiroIntent> {
    // ⭐ MODIFICACIÓN CLAVE EN EL PROMPT: Inyectamos el contexto de Outlook y las nuevas reglas.
   const classificationPrompt = `
Classify the user's intent for routing.

Categories:
- tool_call: The request likely requires using an external application or integration (Meta, Shopify, Notion, Gmail, Calendar, databases, APIs, image requests), or fetching real-time or live information.
- fast_question: The assistant can fully respond on its own, even if it is an instruction or action (write, translate, explain, summarize, generate ideas).
- context_question: Requires deeper reasoning, clarification, or context from prior information.

Rule:
- If no external app or real-world system is needed → fast_question.
- Use tool_call ONLY if an integration is likely needed.

Respond ONLY with: tool_call, fast_question, or context_question.

User query: "${prompt}"
Intent:
`;

    try {
        // Se asume que askCoreAI está importado correctamente en este archivo
        const response = await askCoreAI({
            messages: [{ role: 'user', content: classificationPrompt }],
            model: 'gpt-4o',
            max_tokens: 20,
            stream: false,
            tools: [],
            userId: 'system'
        });

        const classification = (response as string).trim().toLowerCase().replace(/['"`*]/g, '');

        switch (classification) {
            case 'tool_call':
                return 'tool_call';
            case 'fast_question':
            case 'general_question':
            case 'conversational':
                return 'fast_question';
            case 'context_question':
            case 'content_generation':
            case 'data_analysis':
                return 'context_question';
            default:
                console.warn(`⚠️ Unknown LLM intent classification: ${classification}. Defaulting to 'context_question'.`);
                return 'context_question';
        }
    } catch (error) {
        console.error('❌ Error in AI intent classification:', error);
        return 'context_question';
    }
}

// 🎯 CAMBIO 2: detectCiroIntent ahora recibe el contexto
export async function detectCiroIntent(prompt: string, fromUser: boolean, outlookContext: string): Promise<CiroIntentResult> {
    if (!fromUser) {
        return {
            intent: 'fast_question',
            model: 'gpt-4o',
            tool: 'general_question'
        };
    }

    // 🎯 CAMBIO 3: Pasamos el contexto a la función de clasificación
    const intent = await classifyIntentWithAI(prompt, outlookContext);

    const intentMap: Record<CiroIntent, { model: CiroIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gpt-4o', tool: 'tool_call' },
        'fast_question': { model: 'gpt-4o', tool: 'fast_question' },
        'context_question': { model: 'gpt-4o', tool: 'context_question' },
    };

    const result = intentMap[intent];

    if (!result) {
        return {
            intent: 'context_question',
            model: 'gpt-4o',
            tool: 'context_question'
        };
    }

    return {
        intent: intent,
        model: result.model,
        tool: result.tool
    };
}