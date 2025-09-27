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

    // ⭐ Prompt optimizado para un resumen iterativo (MODIFICADO)
    const summaryPrompt = `
        You are a concise AI analyst. Your task is to generate a "Context Analysis" that captures the user's current intent, incorporating historical context if necessary.

        **IMPORTANT LANGUAGE RULE:** You MUST write your analysis in the same language used in the "Latest User Query" (English, Spanish, Russian, etc.).

        Rules:
        1. Your analysis must be concise.
        2. Incorporate "Context Information" only if relevant to the "Latest User Query".
        3. The analysis must start with the main intent of the latest query.
        4. Do not mention topics unrelated to the current message.
        5. Be helpful and accurate with the information you write.
        6. Delve into topics effectively, drawing intelligent and valuable conclusions.

        Format:
        Context Analysis: <Concise analysis of the current intent, with references to the past only if relevant.>

        ---
        Context Information (Conversation Summary):
        ${historicalSummary}

        Conversation History (last turns):
        ${processedHistory}

        ---
        Latest User Query: "${currentPrompt}"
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
        
        // ⭐ MODIFICACIÓN DE LA EXPRESIÓN REGULAR: Buscar "Context Analysis:" o "Análisis del Contexto:"
        const summaryMatch = fullSummary.match(/(Context Analysis|Análisis del Contexto): (.*)/i);

        return {
            historical: '',
            current: summaryMatch && summaryMatch[2] ? summaryMatch[2].trim() : '',
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}