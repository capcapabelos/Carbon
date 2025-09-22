// lib/ai/utils/summary.ts
import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function generateContextualSummary(history: ChatMessage[], currentPrompt: string): Promise<{ historical: string; current: string }> {
    const processedHistory = history.map(msg => {
        let textContent: string;
        if (typeof msg.content === 'string') {
            textContent = msg.content;
        } else {
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : '';
        }

        if (msg.role === 'assistant' && textContent.startsWith('**Resumen interno:**')) {
            return `assistant (acción): ${textContent.replace('**Resumen interno:**', '').trim()}`;
        }
        
        return `${msg.role}: ${textContent}`;
    }).join('\n');

    const summaryPrompt = `
        Eres un analista de conversaciones. Tu tarea es analizar el historial de la conversación y la última consulta del usuario para generar un resumen del historial y la intención actual. Sigue este formato estrictamente, sin añadir nada más.

        Formato de Salida:
        Resumen Histórico: <Descripción narrativa de la conversación hasta ahora.>
        Resumen de la Intención Actual: <Descripción concisa de la intención del último mensaje del usuario, en contexto.>
        
        ---
        Historial de la conversación:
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
        
        // ⭐ CORRECCIÓN: Usamos regex para extraer las partes sin duplicar.
        const historicalMatch = fullSummary.match(/Resumen Histórico: (.*?)Resumen de la Intención Actual:/s);
        const currentMatch = fullSummary.match(/Resumen de la Intención Actual: (.*)/s);

        return {
            historical: historicalMatch ? historicalMatch[1].trim() : '',
            current: currentMatch ? currentMatch[1].trim() : '',
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}