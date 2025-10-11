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
        Analyze the following user query, which may be in any language (English, Spanish, Russian, etc.), AND the provided Outlook Context. Classify the overall intent into one of the three categories below.

        Categories:
        1. 'tool_call': The user wants an action to be performed, such as sending an email, uploading a file, creating a plan, Generate structured output, verify connection, accessing real-time or external information (e.g., Google search), or listing data that requires a defined function.
        2. 'fast_question': The user has a simple, direct question that does not require complex analysis, context, or external knowledge (e.g., greetings, simple definitions, quick facts).
        3. 'context_question': The user has a complex, ambiguous, or analytical question, or a request that requires gathering context from the history, knowledge base, or detailed, elaborated reasoning. This includes complex content generation.

        Respond **ONLY** with the category name (tool_call, fast_question, or context_question), with no explanations or additional text.

        --- OUTLOOK CONTEXT ---
        ${outlookContext}
        -----------------------

        User Query: "${prompt}"
        Classification:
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
            model: 'gpt-3.5-turbo',
            tool: 'general_question'
        };
    }

    // 🎯 CAMBIO 3: Pasamos el contexto a la función de clasificación
    const intent = await classifyIntentWithAI(prompt, outlookContext);

    const intentMap: Record<CiroIntent, { model: CiroIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gpt-4o', tool: 'tool_call' },
        'fast_question': { model: 'gpt-3.5-turbo', tool: 'fast_question' },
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