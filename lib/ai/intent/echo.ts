import type { AiIntent } from '@/lib/ai/types';
import { askCoreAI } from '@/lib/ai/clients/askCore'; // Asumo que askCoreAI es el cliente para el modelo

// Definimos los tipos de intenciones más claras para Echo
type EchoIntent = 'conversational' | 'tool_call' | 'data_analysis' | 'content_generation' | 'general_question';

interface EchoIntentResult {
    intent: EchoIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
    tool: string; 
}

/**
 * Función avanzada para detectar la intención de la consulta del usuario.
 * Usa un modelo de IA para una clasificación más precisa y robusta.
 * @param prompt La consulta del usuario.
 * @returns Un objeto con la intención y el modelo recomendado.
 */
async function classifyIntentWithAI(prompt: string): Promise<EchoIntent> {
    const classificationPrompt = `
        Analiza la siguiente consulta del usuario y clasifica su intención en una de estas categorías:
        1. 'tool_call': El usuario quiere que se realice una acción específica (ej. "enviar un email", "crear un borrador de correo", "responder a un cliente").
        2. 'data_analysis': El usuario busca un análisis de datos relacionado con la comunicación (ej. "analiza la tasa de apertura de mis correos", "dame un informe de soporte").
        3. 'content_generation': El usuario quiere que se cree contenido para marketing o soporte (ej. "escribe un post", "genera un manual de producto", "crea una estrategia de marketing").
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

        if (classification.includes('tool_call')) {
            return 'tool_call';
        }
        if (classification.includes('data_analysis')) {
            return 'data_analysis';
        }
        if (classification.includes('content_generation')) {
            return 'content_generation';
        }
        if (classification.includes('general_question')) {
            return 'general_question';
        }
        if (classification.includes('conversational')) {
            return 'conversational';
        }

        console.warn(`⚠️ Clasificación de intención desconocida del LLM: ${classification}`);
        return 'general_question'; // Fallback seguro
    } catch (error) {
        console.error('❌ Error en la clasificación de intención con IA:', error);
        return 'general_question'; // Fallback en caso de error
    }
}

// Handler de intención para Echo, ahora más inteligente
export async function detectEchoIntent(prompt: string, fromUser: boolean): Promise<EchoIntentResult> {
    if (!fromUser) {
        return {
            intent: 'general_question',
            model: 'gpt-3.5-turbo',
            tool: 'auto-response-general'
        };
    }
    
    const intent = await classifyIntentWithAI(prompt);

    switch (intent) {
        case 'tool_call':
        case 'data_analysis':
        case 'content_generation':
            return {
                intent: intent,
                model: 'gpt-4o',
                tool: intent
            };
        case 'general_question':
            return {
                intent: 'general_question',
                model: 'gpt-3.5-turbo',
                tool: 'auto-response-general'
            };
        case 'conversational':
        default:
            return {
                intent: 'conversational',
                model: 'gpt-3.5-turbo',
                tool: 'auto-response-general'
            };
    }
}