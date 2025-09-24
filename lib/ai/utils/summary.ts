import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Ahora la función acepta un tercer argumento opcional: historicalSummary
export async function generateContextualSummary(history: ChatMessage[], currentPrompt: string, historicalSummary: string = ''): Promise<{ historical: string; current: string }> {
    const processedHistory = history.map(msg => {
        let textContent: string;
        if (typeof msg.content === 'string') {
            textContent = msg.content;
        } else {
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : '';
        }
        
        // Excluir el resumen interno del historial para evitar redundancia
        if (msg.role === 'assistant' && textContent.startsWith('**Resumen interno:**')) {
            return null; // No incluir este mensaje en el prompt
        }

        return `${msg.role}: ${textContent}`;
    }).filter(Boolean).join('\n'); // Eliminar los mensajes nulos

    // ⭐ Prompt optimizado para un resumen iterativo
    const summaryPrompt = `
        Eres un analista de IA conciso. Tu tarea es generar un "Análisis del Contexto" que capture la intención actual del usuario, incorporando el contexto del historial si es necesario.

        Reglas:
        1. Tu análisis debe ser conciso.
        2. Incorpora la "Información de contexto" solo si es relevante para la "Consulta del usuario".
        3. El análisis debe empezar con la intención principal de la última consulta.
        4. No menciones temas que no tengan relación directa con el mensaje actual.
        5. Sé útil y preciso con la información que redactas.
        6. Profundiza en los temas con efectividad, saca conclusiones inteligentes y valiosas.

        Formato:
        Análisis del Contexto: <Análisis conciso de la intención actual, con referencias al pasado solo si son relevantes.>

        ---
        Información de contexto (Resumen de la conversación):
        ${historicalSummary}

        Historial de la conversación (últimos turnos):
        ${processedHistory}

        ---
        Última consulta del usuario: "${currentPrompt}"
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 250,
            stream: false,
        });

        const fullSummary = response.choices[0]?.message?.content?.trim() || '';
        
        const summaryMatch = fullSummary.match(/Análisis del Contexto: (.*)/s);

        return {
            historical: '',
            current: summaryMatch ? summaryMatch[1].trim() : '',
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}