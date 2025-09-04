import type { AiIntent } from '@/lib/ai/types';
import { askCoreAI } from '@/lib/ai/clients/askCore';

// Definimos los tipos de intenciones más claras
type CiroIntent = 'conversational' | 'tool_call' | 'data_analysis' | 'content_generation' | 'general_question';

interface CiroIntentResult {
    intent: CiroIntent;
    model: 'gpt-4o' | 'gpt-4' | 'gpt-3.5-turbo';
}

/**
 * Función avanzada para detectar la intención de la consulta del usuario.
 * Usa un modelo de IA para una clasificación más precisa y robusta.
 * @param prompt La consulta del usuario.
 * @returns Un objeto con la intención y el modelo recomendado.
 */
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

// Handler de intención para Ciro, ahora más inteligente
export async function detectCiroIntent(prompt: string, fromUser: boolean): Promise<CiroIntentResult> {
    // Si no proviene del usuario o es una respuesta a una acción de modal, usar el modelo conversacional.
    // La lógica de `isModalConfirmation` y `isModalCancelled` se sigue gestionando en el orquestador (route.ts).
    if (!fromUser) {
        return {
            tool: 'data-helper',
            model: 'gpt-3.5-turbo',
        };
    }
    
    // ⭐ NUEVA LÓGICA DE CLASIFICACIÓN ⭐
    const intent = await classifyIntentWithAI(prompt);

    switch (intent) {
        case 'tool_call':
        case 'data_analysis':
        case 'content_generation':
            // Si la intención es una de estas, usar el modelo más avanzado (GPT-4)
            // Esto permite que el modelo entienda mejor la función a llamar y sus argumentos
            return {
                tool: intent, // Usamos la intención como tipo de herramienta
                model: 'gpt-4o',
            };
        case 'general_question':
            // Para preguntas generales, usamos un modelo más rápido
            return {
                tool: 'general_question',
                model: 'gpt-3.5-turbo',
            };
        case 'conversational':
        default:
            // Para conversaciones, usamos el modelo más rápido y no disparamos el tool selector
            return {
                tool: 'conversational',
                model: 'gpt-3.5-turbo',
            };
    }
}