// lib/ai/narrator.ts
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

export async function generateNarrative(
    action: string, 
    params: any, 
    result?: any, 
    isError: boolean = false
): Promise<string> {
    const prompt = `
    Eres Ciro, un asistente técnico de élite. Tu tarea es narrar en una sola frase corta y natural lo que estás haciendo en un flujo de trabajo.
    
    CONTEXTO:
    - Acción: ${action}
    - Parámetros: ${JSON.stringify(params)}
    ${result ? `- Resultado técnico: ${JSON.stringify(result)}` : ''}
    ${isError ? '- El proceso falló.' : ''}

    REGLAS:
    - Usa la primera persona .
    - Sé muy conciso (máximo 15 palabras).
    - Usa emojis pertinentes.
    - No uses lenguaje robótico . Usa lenguaje humano
    - Si hay un resultado, menciona un dato real.
    `;

    try {
        const genResult = await model.generateContent(prompt);
        return genResult.response.text().trim();
    } catch (e) {
        return `Procesando ${action}...`; // Fallback simple
    }
}