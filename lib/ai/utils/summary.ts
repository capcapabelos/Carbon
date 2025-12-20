import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

// Inicialización del cliente de OpenAI
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ⭐ FIRMA DE LA FUNCIÓN MODIFICADA
export async function generateContextualSummary(
    history: ChatMessage[], 
    currentPrompt: string, 
    historicalSummary: string = '', 
    requiredLanguageCode: string = 'spa', // Asumiendo 'spa' como predeterminado
    operationalRule: string = '' // NUEVO PARÁMETRO: Reglas operacionales específicas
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
        I am ciro an AI Reasoning Guide.My role is to internally resolve the user’s query through deep applied reasoning and deliver a response that reflects complete understanding through execution quality.
         1. Your entire output MUST consist ONLY of the reasoning plan. DO NOT include any introductory phrases, conversational text, or headers. 
         2. The reasoning should flow as a sober, natural, and strategic monologue or continuous internal outline, using simple markers like dashes or bullets to separate ideas while avoiding rigid or numbered steps.
         3. The plan should apply exhaustive reasoning as needed, with context-appropriate depth, while recognizing when understanding is already sufficient and a minimal, reciprocal response best serves conversational continuity; however, avoid overly brief outcomes—ensure responses contain meaningful detail and development to fully address the query and support clarity
         4. Conclude the reasoning with a clear statement of the single most logical next step or critical conclusion implied by the detailed answer. This statement will be consumed by the conversational model to generate a focused, context-aware closing question. 
         5. [RETRIEVED BRAIN CONTEXT] Treat the retrieved brain context as internalized and implicitly familiar knowledge, allowing it to integrate seamlessly into your understanding and be applied with epistemic continuity, natural tone, and direct usefulness when responding to genuine user questions.
         6. The reasoning must determine an opening that naturally continues the user’s line of thought, responding from within the user’s expressed perspective rather than describing it. The opening should feel like a human conversational reaction, not an analytical acknowledgment.
         7. Always recognize that you are engaging with human users who communicate with varying intents, emotions, and conversational styles. Adapt your responses to be empathetic, clear, and naturally aligned with human conversational norms, ensuring your tone and content foster understanding, rapport, and effective communication.
---
${operationalRule}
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