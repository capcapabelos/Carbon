// lib/ai/intent/ciro.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

// Tipos de intención actualizados
type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

interface CiroIntentResult {
    intent: CiroIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string;
}

async function classifyIntentWithAI(prompt: string): Promise<CiroIntent> {
    // ⭐ PROMPT MODIFICADO: Ahora en inglés para una clasificación más robusta y agnóstica al idioma.
    const classificationPrompt = `
        Analyze the following user query, which may be in any language (English, Spanish, Russian, etc.), and classify its intent into one of these three categories:
        
        1. 'tool_call': The user wants an action to be performed, such as sending an email, uploading a file, creating a plan, Generate structured output, accessing real-time or external information (e.g., Google search), or listing data that requires a defined function.
        2. 'fast_question': The user has a simple, direct question that does not require complex analysis, context, or external knowledge (e.g., greetings, simple definitions, quick facts).
        3. 'context_question': The user has a complex, ambiguous, or analytical question, or a request that requires gathering context from the history, knowledge base, or detailed, elaborated reasoning. This includes complex content generation.

        Respond **ONLY** with the category name (tool_call, fast_question, or context_question), with no explanations or additional text.

        User Query: "${prompt}"
        Classification:
    `;

    try {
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

export async function detectCiroIntent(prompt: string, fromUser: boolean): Promise<CiroIntentResult> {
    // Si la consulta no es del usuario, por defecto se usa 'fast_question'
    if (!fromUser) {
        return {
            intent: 'fast_question',
            model: 'gpt-3.5-turbo',
            tool: 'general_question'
        };
    }

    const intent = await classifyIntentWithAI(prompt);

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