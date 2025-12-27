import { GoogleGenerativeAI } from "@google/generative-ai";
import type { AiIntent } from '@/lib/ai/types';

// Inicialización del SDK con la clave de entorno
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

// Tipos de intención soportados por StorelyAI
type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

interface CiroIntentResult {
    intent: CiroIntent;
    // ✅ MIGRACIÓN: Actualizamos a la serie 2.0/2.5 que es la funcional en tu Tier 1
    model: 'gemini-2.0-flash' | 'gemini-2.5-pro'; 
    tool: string;
}

/**
 * 🎯 CLASIFICACIÓN CON GEMINI 2.0 FLASH
 * Este modelo reemplaza al antiguo 1.5 Flash, ofreciendo latencia casi nula.
 */
async function classifyIntentWithAI(prompt: string, outlookContext: string): Promise<CiroIntent> {
    const classificationPrompt = `
Classify the user's intent for routing.

Categories:
- tool_call: The request likely requires using an external application or integration (Meta, Shopify, Notion, Gmail, Calendar, databases, APIs, image requests), or fetching real-time or live information.
- fast_question: The assistant can fully respond on its own, even if it is an instruction or action (write, translate, explain, summarize, generate ideas).
- context_question: Requires deeper reasoning, clarification, or context from prior information.

Rule:
- If no external app or real-world system is needed → fast_question.
- Use tool_call ONLY if an integration is likely needed.

Respond ONLY with the category name: tool_call, fast_question, or context_question.

User query: "${prompt}"
Outlook Context: "${outlookContext}"
Intent:`;

    try {
        // ✅ USAMOS GEMINI 2.0 FLASH: El alias estable para evitar el 404
        const model = genAI.getGenerativeModel({ 
            model: "gemini-2.0-flash", 
            generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 25, // Un poco más de margen para la serie 2.x
            }
        });

        const result = await model.generateContent(classificationPrompt);
        const response = await result.response;
        const text = response.text().trim().toLowerCase();
        
        // Limpieza profunda de formato Markdown que la serie 2.0 a veces incluye
        const classification = text.replace(/['"`*#]/g, '');

        if (classification.includes('tool_call')) return 'tool_call';
        if (classification.includes('fast_question')) return 'fast_question';
        if (classification.includes('context_question')) return 'context_question';

        // Fallback dinámico si la respuesta es ambigua
        return 'context_question';
    } catch (error) {
        console.error('❌ Error en la clasificación de intención con Gemini 2.0:', error);
        return 'context_question';
    }
}

/**
 * 🎯 DETECT CIRO INTENT
 * Punto de entrada principal para determinar el flujo de la conversación.
 */
export async function detectCiroIntent(prompt: string, fromUser: boolean, outlookContext: string): Promise<CiroIntentResult> {
    if (!fromUser) {
        return {
            intent: 'fast_question',
            model: 'gemini-2.0-flash',
            tool: 'general_question'
        };
    }

    const intent = await classifyIntentWithAI(prompt, outlookContext);

    // ✅ MAPEO ACTUALIZADO A GENERACIÓN 2.x
    // Usamos Pro para tareas de contexto (equivalente a GPT-4o)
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