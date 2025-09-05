// lib/ai/intent/ciro.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

type CiroIntent = 'conversational' | 'tool_call' | 'data_analysis' | 'content_generation' | 'general_question';

interface CiroIntentResult {
    intent: CiroIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string; 
}

async function classifyIntentWithAI(prompt: string): Promise<CiroIntent> {
    const classificationPrompt = `
        Analiza la siguiente consulta del usuario y clasifica su intención en una de estas categorías:
        1. 'tool_call': El usuario quiere que se realice una acción específica (ej. "enviar un email", "crear una página en Notion", "subir un archivo a Drive").
        2. 'data_analysis': El usuario busca un análisis complejo de datos o una predicción (ej. "analiza la rentabilidad", "haz un pronóstico de ventas").
        3. 'content_generation': El usuario quiere que se cree contenido (ej. "escribe un post", "genera un email", "crea un manual").
        4. 'general_question': El usuario tiene una pregunta general que no requiere una herramienta o análisis profundo.
        5. 'conversational': El usuario está respondiendo a una pregunta o simplemente saludando (ej. "gracias", "perfecto", "hola").
        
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

        // Utilizar un switch para un mapeo más limpio y robusto.
        switch (classification) {
            case 'tool_call':
                return 'tool_call';
            case 'data_analysis':
                return 'data_analysis';
            case 'content_generation':
                return 'content_generation';
            case 'general_question':
                return 'general_question';
            case 'conversational':
                return 'conversational';
            default:
                console.warn(`⚠️ Clasificación de intención desconocida del LLM: ${classification}. Se usará la categoría por defecto.`);
                return 'general_question';
        }
    } catch (error) {
        console.error('❌ Error en la clasificación de intención con IA:', error);
        return 'general_question';
    }
}

export async function detectCiroIntent(prompt: string, fromUser: boolean): Promise<CiroIntentResult> {
    if (!fromUser) {
        return {
            intent: 'general_question',
            model: 'gpt-3.5-turbo',
            tool: 'data-helper'
        };
    }
    
    const intent = await classifyIntentWithAI(prompt);

    // Mapeo de intención a modelo y herramienta de manera más directa
    const intentMap: Record<CiroIntent, { model: CiroIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gpt-4o', tool: 'tool_call' },
        'data_analysis': { model: 'gpt-4o', tool: 'data_analysis' },
        'content_generation': { model: 'gpt-4o', tool: 'content_generation' },
        'general_question': { model: 'gpt-3.5-turbo', tool: 'general_question' },
        'conversational': { model: 'gpt-3.5-turbo', tool: 'conversational' },
    };

    const result = intentMap[intent];

    if (!result) {
        // Fallback robusto en caso de que el mapeo falle (aunque no debería)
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