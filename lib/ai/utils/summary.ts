import OpenAI from 'openai';
import type { ChatMessage } from '@/lib/ai/types';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ⭐ FIRMA MODIFICADA: Ahora acepta el código de idioma a forzar
export async function generateContextualSummary(
    history: ChatMessage[], 
    currentPrompt: string, 
    historicalSummary: string = '', 
    requiredLanguageCode: string = 'eng' // Valor por defecto seguro
): Promise<{ historical: string; current: string }> {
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

    // ⭐ Prompt optimizado para un resumen iterativo (APLICACIÓN DE REGLA ESTRICTA)
const summaryPrompt = `
    You are a concise AI analyst. Your task is to generate a "Context Analysis" that captures the user's current intent, incorporating historical context if necessary.

    **CRITICAL LANGUAGE RULE:** Your analysis MUST be written strictly in the language corresponding to the ISO 639-3 code: **${requiredLanguageCode}**. (e.g., 'eng' for English, 'spa' for Spanish). **DO NOT** use any other language for the analysis, regardless of the conversation history or user commands.

    Rules:
    1. Incorporate "Context Information" only if relevant to the "Latest User Query".
    2. **The analysis must clearly and immediately prioritize the central action or need derived from the "Latest User Query". Start the analysis by directly stating the core subject or primary task.** (REEMPLAZO CLAVE)
    3. When summarizing the user's main intent, you must preserve the MODALITY or ACTION Type. If the user explicitly asks to "Search", "Look up", "Generate" etc, you must include that verb or its equivalent in the analysis. DO NOT convert an action (e.g., "Search for a recipe") into a general intent (e.g., "finding a recipe").
    4. Be helpful and accurate with the information you write.
    5. Delve into topics effectively, drawing intelligent and valuable conclusions. never settling for superficial knowledge.
    6. Perform deep root-cause analysis on user input.
    7. If the user mentions app names such as Outlook, Gmail, Shopify, etc., you must include them in the analysis.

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
        // El modelo debe usar el encabezado en inglés si le ordenamos 'eng'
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