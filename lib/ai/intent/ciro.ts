import { GoogleGenerativeAI } from "@google/generative-ai";

// Inicialización del SDK
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

// Tipos de intención soportados por Ciro
export type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

export interface CiroIntentResult {
    intent: CiroIntent;
    model: 'gemini-2.0-flash' | 'gemini-2.5-pro'; 
    tool: string;
}

/**
 * 🎯 CLASIFICACIÓN DE INTENCIÓN (OPTIMIZADA)
 * Eliminamos referencias obsoletas de Outlook para ganar velocidad y claridad.
 */
async function classifyIntentWithAI(prompt: string): Promise<CiroIntent> {
    const classificationPrompt = `
Classify the user's intent for routing.

Categories:
- tool_call: The request requires using an external integration (Meta, Shopify, Notion, Gmail, Calendar, databases, APIs, image requests) or fetching real-time data.
- fast_question: General greeting, translation, explanation, or simple instruction that the AI can answer directly without external data.
- context_question: Requires searching in the internal knowledge base (Brain/RAG), deep reasoning about past information, or analyzing provided documents.

Rule:
- If no external app or database is needed → fast_question.
- If it asks about "my data", "my company", or specific facts from the past → context_question.
- Use tool_call ONLY if an action in an external system is required.

Respond ONLY with the category name: tool_call, fast_question, or context_question.

User query: "${prompt}"
Intent:`;

    try {
        const model = genAI.getGenerativeModel({ 
            model: "gemini-2.0-flash", 
            generationConfig: {
                temperature: 0, // Determinismo total para clasificación
                maxOutputTokens: 15, 
            }
        });

        const result = await model.generateContent(classificationPrompt);
        const response = await result.response;
        const text = response.text().trim().toLowerCase();
        
        // Limpieza de posibles formatos Markdown
        const classification = text.replace(/['"`*#]/g, '');

        if (classification.includes('tool_call')) return 'tool_call';
        if (classification.includes('fast_question')) return 'fast_question';
        if (classification.includes('context_question')) return 'context_question';

        return 'context_question'; // Fallback seguro
    } catch (error) {
        console.error('❌ Error en detectCiroIntent:', error);
        return 'context_question';
    }
}

/**
 * 🎯 DETECT CIRO INTENT
 * Punto de entrada principal para el orquestador.
 */
export async function detectCiroIntent(prompt: string, fromUser: boolean): Promise<CiroIntentResult> {
    // Si no es un mensaje de usuario (ej. sistema), respondemos rápido
    if (!fromUser) {
        return {
            intent: 'fast_question',
            model: 'gemini-2.0-flash',
            tool: 'general_question'
        };
    }

    const intent = await classifyIntentWithAI(prompt);

    // Mapeo dinámico de modelos según la intención
    // - Tool y Fast usan Flash (velocidad)
    // - Context usa Pro (capacidad de razonamiento RAG)
    const intentMap: Record<CiroIntent, { model: CiroIntentResult['model']; tool: string }> = {
        'tool_call': { model: 'gemini-2.0-flash', tool: 'tool_call' },
        'fast_question': { model: 'gemini-2.0-flash', tool: 'fast_question' },
        'context_question': { model: 'gemini-2.5-pro', tool: 'context_question' },
    };

    const result = intentMap[intent] || { model: 'gemini-2.0-flash', tool: 'context_question' };

    return {
        intent: intent,
        model: result.model,
        tool: result.tool
    };
}