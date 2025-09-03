import { Tool, allAvailableTools } from '../tools/availableTools';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';

// ⭐ MEJORA CLAVE: Unificar la lógica en una sola función.
async function findBestTools(userQuery: string): Promise<Tool[]> {
    try {
        // ⭐ PASO 1: Búsqueda rápida por reglas.
        const fastTrackRules = [
            { regex: /envi.*correo|mand.*un email/i, toolName: 'sendGmailEmail' },
            { regex: /crea.*evento|agenda una reunión/i, toolName: 'createGoogleCalendarEvent' },
            { regex: /sube.*archivo a drive/i, toolName: 'uploadGoogleDriveFile' },
            // Agrega más reglas de alta confianza aquí
        ];

        const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
        if (ruleMatch) {
            const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
            console.log(`✅ Regla rápida activada: ${ruleMatch.toolName}`);
            return tool ? [tool] : [];
        }

        // ⭐ PASO 2: Búsqueda semántica avanzada (solo si no hay regla rápida).
        const queryEmbedding = await generateEmbeddings(userQuery);
        const { chunks: relevantToolChunks } = await searchRelevantChunks({
            userId: 'system',
            assistantId: 'tool-selector',
            query: userQuery,
            queryEmbedding: queryEmbedding,
            topK: 3,
            similarityThreshold: 0.75, // Ajustar para mayor precisión.
            allowedTypes: ['tool_definition'],
        });

        const candidateToolNames = relevantToolChunks.map(chunk => chunk.metadata?.tool_name as string).filter(Boolean);
        const finalTools = allAvailableTools.filter(tool => candidateToolNames.includes(tool.function.name));

        console.log(`✨ Búsqueda semántica: Herramientas candidatas [${finalTools.map(t => t.function.name).join(', ')}]`);
        return finalTools;

    } catch (error) {
        console.error("❌ Error en la búsqueda de herramientas unificada:", error);
        return [];
    }
}

// ⭐ NUEVA FUNCIÓN PRINCIPAL: Detección de intención unificada
export async function detectCiroIntent(prompt: string): Promise<{ intent: string; model: string; tools: Tool[] }> {
    const lower = prompt.toLowerCase();
    
    // ⭐ ESTRATEGIA 1: Detección de intenciones que requieren herramientas.
    const relevantTools = await findBestTools(prompt);
    if (relevantTools.length > 0) {
        return {
            intent: 'tool_usage',
            model: 'gpt-4o', // Usar el modelo más potente para uso de herramientas
            tools: relevantTools,
        };
    }
    
    // ⭐ ESTRATEGIA 2: Detección de intenciones que no requieren herramientas, pero sí un modelo potente.
    if (
        lower.includes('predicción') || lower.includes('análisis de campañas') ||
        lower.includes('competencia') || lower.includes('rentabilidad') ||
        lower.includes('roi') || lower.includes('return on investment')
    ) {
        return {
            intent: 'complex_analysis',
            model: 'gpt-4o',
            tools: [],
        };
    }

    // ⭐ ESTRATEGIA 3: Fallback para respuestas generales.
    return {
        intent: 'general_response',
        model: 'gpt-3.5-turbo',
        tools: [],
    };
}