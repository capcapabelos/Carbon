import { askCoreAI } from '@/lib/ai/clients/askCore'; 
import { Tool } from '@/lib/ai/tools/availableTools'; // Para referencia de tipos

// 🔑 IMPORTACIÓN CRÍTICA: Traemos la lista de nombres de herramientas
import { getToolNames } from '@/lib/ai/tools/availableTools'; 

// Generamos la lista de nombres de herramientas fuera del prompt
// para que el System Prompt se cree con la lista completa.
const availableToolNames = getToolNames().join(', '); 

const WORKFLOW_ANALYSIS_SYSTEM_PROMPT = `
You are an ultra-efficient Workflow Analyst. Your task is to examine the provided email content (Subject, Body, Keywords) and determine the most logical, high-value sequence of 1 to 3 tools needed to advance the user's business objective.

The goal is to automate the next steps.

CRITICAL RULE: Output ONLY a comma-separated string of function names. DO NOT include any other text, explanation, or JSON formatting.

AVAILABLE HIGH-VALUE TOOLS:
${availableToolNames} // ⬅️ 🔑 LA LISTA COMPLETA DE 90 HERRAMIENTAS SE INYECTA AQUÍ

Output Format: toolName1,toolName2,toolName3
`;

/**
 * Utiliza un LLM rápido (gpt-3.5-turbo) para analizar un correo y sugerir un workflow multi-tool.
 * @param subject Asunto del correo.
 * @param fullBody Cuerpo completo del correo.
 * @param keywords Palabras clave del clasificador de valor.
 * @returns Una cadena de nombres de herramientas separadas por comas (ej: "toolA,toolB").
 */
export async function analyzeEmailForWorkflow(subject: string, fullBody: string, keywords: string): Promise<string> {
    const analysisPrompt = `
        ANÁLISIS DEL CORREO:
        Asunto: ${subject}
        Palabras Clave (Valor AI): ${keywords}
        Cuerpo del Mensaje (Inicio): ${fullBody.substring(0, 1500)}
        
        TAREA: Determina la secuencia de herramientas más útil y de alto valor para resolver la situación, usando SOLO las herramientas de la lista.
    `;

    try {
        const responseText = await askCoreAI({
            messages: [
                { role: 'system', content: WORKFLOW_ANALYSIS_SYSTEM_PROMPT },
                { role: 'user', content: analysisPrompt }
            ],
            model: 'gpt-3.5-turbo', // Usamos el LLM más pequeño y rápido
            max_tokens: 150,
            stream: false,
            tools: [],
            userId: 'system-workflow-analyst'
        }) as string;

        // Limpiamos la salida para obtener solo los nombres de función
        return responseText.replace(/[^a-zA-Z0-9_,]/g, '').trim(); 
    } catch (error) {
        console.error('❌ Error en el análisis de Workflow por LLM intermedio:', error);
        return ""; // Fallback seguro
    }
}