// lib/ai/intent/sofia.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

// Se añade el nuevo tipo 'fast_question'
type SofiaIntent = 'conversational' | 'tool_call' | 'data_analysis' | 'content_generation' | 'general_question' | 'fast_question';

interface SofiaIntentResult {
    intent: SofiaIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string;
}

async function classifyIntentWithAI(prompt: string): Promise<SofiaIntent> {
    const classificationPrompt = `
        Analiza la siguiente consulta del usuario y clasifica su intención en una de estas categorías:
        1. 'tool_call': El usuario quiere que se realice una acción específica (ej. "enviar un email", "crear una página en Notion", "subir un archivo a Drive").
        2. 'data_analysis': El usuario busca un análisis complejo de datos o una predicción (ej. "analiza la rentabilidad", "haz un pronóstico de ventas").
        3. 'content_generation': El usuario quiere que se cree contenido (ej. "escribe un post", "genera un email", "crea un manual").
        4. 'fast_question': El usuario tiene una pregunta simple y directa que no requiere un análisis complejo. Esto incluye saludos y preguntas generales.
        5. 'general_question': Cualquier otra pregunta que no encaje en las categorías anteriores.
        
        Responde **ÚNICAMENTE** con el nombre de la categoría, sin explicaciones ni texto adicional.

        Consulta del usuario: "${prompt}"
        Clasificación:
    `;

    try {
        const response = await askCoreAI({
            messages: [{ role: 'user', content: classificationPrompt }],
            model: 'gpt-3.5-turbo',
            max_tokens: 20,
            stream: false,
            tools: [],
            userId: 'system'
        });

        const classification = (response as string).trim().toLowerCase().replace(/['"`]/g, '');

        switch (classification) {
            case 'tool_call':
                return 'tool_call';
            case 'data_analysis':
                return 'data_analysis';
            case 'content_generation':
                return 'content_generation';
            case 'fast_question':
                return 'fast_question';
            case 'general_question':
                return 'general_question';
            case 'conversational':
                return 'fast_question';
            default:
                console.warn(`⚠️ Clasificación de intención desconocida del LLM: ${classification}. Se usará la categoría por defecto.`);
                return 'general_question';
        }
    } catch (error) {
        console.error('❌ Error en la clasificación de intención con IA:', error);
        return 'general_question';
    }
}

export async function detectSofiaIntent(prompt: string, fromUser: boolean): Promise<SofiaIntentResult> {
    if (!fromUser) {
        return {
            intent: 'general_question',
            model: 'gpt-3.5-turbo',
            tool: 'data-helper'
        };
    }

    const intent = await classifyIntentWithAI(prompt);

    const intentMap: Record<SofiaIntent, { model: SofiaIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gpt-4o', tool: 'tool_call' },
        'data_analysis': { model: 'gpt-4o', tool: 'data_analysis' },
        'content_generation': { model: 'gpt-4o', tool: 'content_generation' },
        'general_question': { model: 'gpt-3.5-turbo', tool: 'general_question' },
        'conversational': { model: 'gpt-3.5-turbo', tool: 'conversational' },
        'fast_question': { model: 'gpt-3.5-turbo', tool: 'fast_question' },
    };

    const result = intentMap[intent];

    if (!result) {
        return {
            intent: 'general_question',
            model: 'gpt-3.5-turbo',
            tool: 'general_question'
        };
    }
    
    return {
        intent: intent,
        model: result.model,
        tool: result.tool
    };
}