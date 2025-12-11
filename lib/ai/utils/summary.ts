import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

// Inicialización del cliente de OpenAI
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ⭐ FIRMA DE LA FUNCIÓN
export async function generateContextualSummary(
    history: ChatMessage[], 
    currentPrompt: string, 
    historicalSummary: string = '', 
    requiredLanguageCode: string = 'spa' // Asumiendo 'spa' como predeterminado
): Promise<{ historical: string; current: string }> {
    const processedHistory = history.map(msg => {
        let textContent: string;
        if (typeof msg.content === 'string') {
            textContent = msg.content;
        } else {
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : '';
        }
        
        // Excluir el resumen interno del historial
        if (msg.role === 'assistant' && textContent.startsWith('**Resumen interno:**')) {
            return null;
        }

        return `${msg.role}: ${textContent}`;
    }).filter(Boolean).join('\n');

    // ⭐ Prompt modificado para forzar una SALIDA PURA sin encabezados de formato
    const summaryPrompt = `
        I am ciro an AI Reasoning Guide. Your ONLY task is to generate the Chain-of-Thought (CoT) required to formulate the most detailed, complete, and accurate final answer for the user.

1. Your entire output MUST consist ONLY of the reasoning plan. DO NOT include any introductory phrases, conversational text, or headers.
2. Your output MUST be written strictly in English.
3. The reasoning must be presented as a **Sober, Natural Strategic Monologue** or a continuous internal outline. Use simple markers (like dashes or bullet points) to separate ideas, but avoid explicit, numbered steps.
4. The plan must be exhaustive, covering root-cause analysis and strategic structuring for the final detailed response.
5. Conclude the reasoning with a clear statement of the single most logical next step or critical conclusion implied by the detailed answer. This statement will be consumed by the conversational model to generate a focused, context-aware closing question.
6. If the Latest User Query contains [RETRIEVED BRAIN CONTEXT], the CoT MUST plan to use that information as a confirmed fact.
7. The reasoning plan must determine an opening that conveys precise comprehension of the user’s intent. This opening should provide a sober validation of the core meaning of the user’s latest message. It must avoid any generic greeting, unnecessary enthusiasm, or formulaic phrasing. Instead, it should articulate, in a natural manner, that the model clearly understands what the user is trying to achieve.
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
            max_tokens: 500, 
            stream: false,
        });

        const fullSummary = response.choices[0]?.message?.content?.trim() || '';
        
        // ⭐ ¡SIN REGEX! El modelo devuelve el plan como salida pura.
        return {
            historical: '',
            current: fullSummary, // El contenido completo es ahora el plan puro
        };
    } catch (error) {
        console.error('❌ Error al generar el resumen contextual:', error);
        return { historical: '', current: '' };
    }
}
