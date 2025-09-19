// lib/ai/intent/thalia.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

// Tipos de intención actualizados
type ThaliaIntent = 'tool_call' | 'content_generation' | 'general_question' | 'fast_question' | 'context_question';

interface ThaliaIntentResult {
    intent: ThaliaIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string;
}

async function classifyIntentWithAI(prompt: string): Promise<ThaliaIntent> {
    const classificationPrompt = `
        Analiza la siguiente consulta del usuario y clasifica su intención en una de estas categorías:
        1. 'tool_call': El usuario quiere que se realice una acción específica, como enviar un email, subir un archivo, o listar datos.
        2. 'content_generation': El usuario quiere que se cree contenido, como un post, un email o un manual.
        3. 'fast_question': El usuario tiene una pregunta simple y directa que no requiere un análisis complejo. Esto incluye saludos y preguntas generales.
        4. 'context_question': El usuario tiene una pregunta compleja, ambigua, de análisis o que necesita contexto adicional del historial o de la base de conocimiento para ser respondida.

        Responde **ÚNICAMENTE** con el nombre de la categoría, sin explicaciones ni texto adicional.

        Consulta del usuario: "${prompt}"
        Clasificación:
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
            case 'content_generation':
                return 'content_generation';
            case 'fast_question':
                return 'fast_question';
            case 'context_question':
                return 'context_question';
            case 'data_analysis': // Se mapea a la nueva categoría
                return 'context_question';
            case 'conversational': // Se mapea a la nueva categoría
                return 'fast_question';
            default:
                console.warn(`⚠️ Clasificación de intención desconocida del LLM: ${classification}. Se usará la categoría 'context_question' por defecto.`);
                return 'context_question';
        }
    } catch (error) {
        console.error('❌ Error en la clasificación de intención con IA:', error);
        return 'context_question';
    }
}

export async function detectThaliaIntent(prompt: string, fromUser: boolean): Promise<ThaliaIntentResult> {
    if (!fromUser) {
        return {
            intent: 'general_question',
            model: 'gpt-3.5-turbo',
            tool: 'data-helper'
        };
    }

    const intent = await classifyIntentWithAI(prompt);

    const intentMap: Record<ThaliaIntent, { model: ThaliaIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gpt-4o', tool: 'tool_call' },
        'content_generation': { model: 'gpt-4o', tool: 'content_generation' },
        'fast_question': { model: 'gpt-3.5-turbo', tool: 'fast_question' },
        'context_question': { model: 'gpt-4o', tool: 'context_question' },
        'general_question': { model: 'gpt-3.5-turbo', tool: 'general_question' },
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