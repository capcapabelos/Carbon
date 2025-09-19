import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Función centralizada para generar resúmenes del historial de chat y la consulta actual.
 * Ahora, la intención actual se genera en el contexto del historial para una mayor coherencia.
 *
 * @param history - El array de mensajes del historial del chat.
 * @param currentPrompt - La consulta actual del usuario.
 * @returns Un objeto que contiene un resumen del historial y de la intención actual.
 */
export async function generateContextualSummary(history: ChatMessage[], currentPrompt: string): Promise<{ historical: string; current: string }> {
    const messagesToSummarize = history.map(msg => `${msg.role}: ${
        typeof msg.content === 'string' ? msg.content : msg.content.map(p => p.type === 'text' ? p.text : `[${p.type}]`).join(' ')
    }`).join('\n');

    const summaryPrompt = `
        Eres un resumidor de conversaciones experto. Analiza el historial de la conversación que se te ha proporcionado, y luego la última consulta del usuario.
        Tu tarea es generar un resumen separado para ambos: un "Resumen Histórico" y un "Resumen de la Intención Actual".

        **Resumen Histórico:** Debe ser una descripción narrativa de lo que ha sucedido hasta ahora. Si el historial es corto, simplemente indica lo que ha sucedido.
        
        **Resumen de la Intención Actual:** Debe ser una descripción muy concisa de la intención del último mensaje del usuario, **teniendo en cuenta el contexto del resumen histórico**. Si la intención actual está directamente relacionada con un evento del historial, asegúrate de mencionarlo para que la intención sea clara y completa por sí sola.

        ---
        Ejemplo 1:
        Historial:
        user: hola
        assistant: Hola. ¿Cómo puedo ayudarte?
        user: como estas

        Respuesta esperada:
        Resumen Histórico: El usuario ya ha saludado y me ha preguntado cómo estoy.
        Resumen de la Intención Actual: El usuario me pregunta mi nombre.

        ---
        Ejemplo 2:
        Historial:
        user: Te pido que analices las métricas de rentabilidad.
        assistant: Entendido, estoy buscando las herramientas adecuadas para tu análisis.
        user: Gracias.

        Respuesta esperada:
        Resumen Histórico: El usuario pidió un análisis de métricas de rentabilidad y el asistente se lo está procesando.
        Resumen de la Intención Actual: El usuario agradece la respuesta del asistente a su solicitud de análisis de rentabilidad.

        ---
        Ejemplo 3:
        Historial:
        user: Cuál es el mejor modelo de negocio para un SaaS?
        assistant: Para determinarlo, necesitaría más información sobre tu mercado objetivo y tus costes.
        user: Ok.

        Respuesta esperada:
        Resumen Histórico: El usuario ha preguntado por el mejor modelo de negocio y el asistente ha solicitado más información.
        Resumen de la Intención Actual: El usuario confirma que ha entendido la petición del asistente.

        ---
        A continuación, el historial actual:
        ${messagesToSummarize}

        Y la última consulta del usuario: "${currentPrompt}"

        Responde en el siguiente formato, sin preámbulos:
        Resumen Histórico:
        Resumen de la Intención Actual:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-4o', // ⭐ Se ha actualizado el modelo a gpt-4o para mejor razonamiento.
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 250,
            stream: false,
        });

        const fullSummary = response.choices[0]?.message?.content?.trim() || '';
        const historicalMatch = fullSummary.match(/Resumen Histórico: (.+)/);
        const currentMatch = fullSummary.match(/Resumen de la Intención Actual: (.+)/);

        return {
            historical: historicalMatch ? historicalMatch[1].trim() : '',
            current: currentMatch ? currentMatch[1].trim() : '',
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}