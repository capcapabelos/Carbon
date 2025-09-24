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

    // ⭐ Prompt optimizado para un resumen más compacto y potente
    const summaryPrompt = `
        Eres un analista de IA conciso. Analiza la última consulta del usuario y el historial. Tu única tarea es generar un "Análisis del Contexto" que capture la intención actual y solo añadiendo la relación con el pasado, si es relevante.

        Reglas:
        1. Comienza el análisis con la intención principal de la última consulta del usuario.
        2. añade información del historial si es necesaria para entender la consulta actual. 
        3. No menciones temas que no tengan relación directa con el mensaje actual.
        4. asegurate de visualizar conceptos.
        5. se útil y muy preciso con la informacion que redactas.
        6. profundiza en los temas con efectividad, trata de entender el porqué y sacar conclusiones inteligentes y valiosas.

        Formato:
        Análisis del Contexto: <Análisis conciso de la intención actual, con referencias al pasado solo si son relevantes.>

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