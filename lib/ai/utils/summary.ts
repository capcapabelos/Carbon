import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ChatMessage } from '@/lib/ai/types';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

/**
 * Genera una Guía de Razonamiento Técnico (Blueprint) 
 * para orientar la respuesta final de Ciro.
 */
export async function generateContextualSummary(
    history: ChatMessage[], 
    currentPrompt: string, 
    historicalSummary: string = '', 
    requiredLanguageCode: string = 'spa', 
    operationalRule: string = '' 
): Promise<{ historical: string; current: string }> {
    
    const processedHistory = history.map(msg => {
        let textContent: string = typeof msg.content === 'string' 
            ? msg.content 
            : (msg.content.find(p => p.type === 'text') as any)?.text || '';
        
        if (msg.role === 'assistant' && textContent.startsWith('**Resumen interno:**')) return null;
        return `${msg.role === 'user' ? 'Usuario' : 'Ciro'}: ${textContent}`;
    }).filter(Boolean).join('\n');

    const model = genAI.getGenerativeModel({ 
        model: "gemini-2.0-flash", 
        generationConfig: {
            temperature: 0.4, // Un poco más de temperatura para permitir conexiones de conceptos más amplias
            maxOutputTokens: 800,
        }
    });

    const summaryPrompt = `
        I am the Strategic Context Architect for Ciro. 
        My goal is to deconstruct the User Query into a Technical Execution Blueprint.

        STRUCTURE YOUR REASONING USING THESE KEYWORDS:
        - [CONCEPTUAL_CORE]: Identify the technical heart of the request.
        - [TECHNICAL_ENTITIES]: List specific terms, theories, or data points involved.
        - [CONTEXTUAL_LEVERAGE]: Reference relevant facts from history or provided brain data.
        - [STRATEGIC_DEPTH]: How deep should the explanation go? Define the complexity level.
        - [RESOLUTION_PATH]: Outline the logical sequence to follow (A -> B -> C).
        - [EXPECTED_OUTCOME]: Define the specific goal to achieve with the final response.

        INSTRUCTIONS:
        1. Focus on "What to include" and "How to think", NOT on "What to say".
        2. Use sophisticated, technical language to guide the conversational model.
        3. Ensure the blueprint provides high-value keywords that trigger detailed knowledge.

        ---
        INPUT DATA:
        Specific Rules: ${operationalRule}
        Historical Context: ${historicalSummary}
        Conversation Flow:
        ${processedHistory}

        ---
        LATEST USER QUERY: "${currentPrompt}"
        
        Reasoning Blueprint (in ${requiredLanguageCode}):
    `;

    try {
        const result = await model.generateContent(summaryPrompt);
        const response = await result.response;
        const blueprint = response.text().trim() || '';
        
        return {
            historical: '', 
            current: blueprint,
        };
    } catch (error: any) {
        console.error('❌ Error en el Context Architect (Gemini 2.0):', error);
        return { 
            historical: '', 
            current: '[FALLBACK]: Aplicar razonamiento técnico basado en el historial y responder detalladamente.' 
        };
    }
}