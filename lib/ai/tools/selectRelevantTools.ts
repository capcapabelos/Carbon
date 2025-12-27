import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
import { askCoreAI } from '@/lib/ai/clients/askCore';
import { refineContext } from '@/lib/brain/refineContext';

// 🔑 Importación del helper que debe analizar el cuerpo del correo de Outlook
import { analyzeEmailForWorkflow } from '@/lib/outlook/analyzeEmailForWorkflow'; 

// ⭐ MEJORA: Caché en memoria para los embeddings de consultas recientes.
const queryEmbeddingCache = new Map<string, { embedding: number[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez

// --- CAPA 2: REGLAS DE PRIORIDAD (VÍA RÁPIDA) ---
const fastTrackRules = [
    { regex: /envi.*correo a .*/i, toolName: 'sendGmailEmail' },
    { regex: /mand.* un email a/i, toolName: 'sendGmailEmail' },
    { regex: /crea.*evento en el calendario/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /agenda una reunión/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /sube este archivo a drive/i, toolName: 'uploadGoogleDriveFile' },
    { regex: /lista.*mis ultimos.*correos/i, toolName: 'listGmailEmails' },
    { regex: /ahora los ultimos \d+/i, toolName: 'listGmailEmails' },
    { regex: /dime.*ventas (de|en).* (hoy|ayer|últimos 7 días|este mes|el mes pasado|este año|el año pasado)/i, toolName: 'getShopifySalesSummary' },
    { regex: /muestr.*un resumen de ventas (de|en).* (hoy|ayer|últimos 7 días|este mes|el mes pasado|este año|el año pasado)/i, toolName: 'getShopifySalesSummary' },
    { regex: /show me the sales summary for (today|yesterday|the last 7 days|this month|last month|this year|last year)/i, toolName: 'getShopifySalesSummary' },
    { regex: /how were the sales for (today|yesterday|the last 7 days|this month|last month|this year|last year)/i, toolName: 'getShopifySalesSummary' },
];

/**
 * Función para encontrar las mejores herramientas candidatas usando búsqueda semántica y Gemini.
 */
async function findBestTools(userQuery: string, userId: string): Promise<Tool[]> {
    try {
       const actionExtractionPrompt = `  You are an **Action Extractor**.
Convert the USER PROMPT into a **single clear execution order**.
The output must focus strictly on the **action to be executed**, NOT on the subject matter or content details.
The Description field should describe the action **without elaboration or content interpretation**.
 Output must be in English only.
Apps/Apis availables:
Notion
Drive
Shopify
Gmail
Calendar
Instagram, Facebook
Internet, Google
Slack
Image
Outlook
actions availables:
- Use "create"
- Use "update"
- Use "extract"
- Use "search"
- Use "share"
- Use "list"
- Use "upload"
- Use "retrieve"
- Use "reply"
- Use "Send"
- Use "read"
- Use "Generate"
- Use "Select"
### Required output format:
App: <app name or None>
Action: <single action keyword>
Target: <object if applicable>
Description: <precise natural-language statement of the action to perform>
USER PROMPT:
${userQuery}
EXECUTION ORDER:`;
        /**
         * ✅ MIGRACIÓN: Cambiamos GPT-3.5 por Gemini 2.0 Flash a través de askCoreAI.
         * El modelo 'gemini-2.0-flash' se resolverá internamente en askCoreAI.
         */
        const actionQueryResponse = await askCoreAI({
            messages: [{ role: 'user', content: actionExtractionPrompt }],
            model: 'gemini-2.0-flash', 
            max_tokens: 60,
            stream: false,
            tools: [],
            userId: 'system'
        });

        const optimizedQuery = (actionQueryResponse as string).trim();
        console.log(`✅ Consulta optimizada (Gemini 2.0): "${optimizedQuery}"`);
        
        let queryEmbedding: number[];
        const cacheKey = optimizedQuery.toLowerCase().trim();
        const cachedEntry = queryEmbeddingCache.get(cacheKey);
        const now = Date.now();

        if (cachedEntry && (now - cachedEntry.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
            queryEmbedding = cachedEntry.embedding;
            console.log('⚡️ Usando embedding de la caché.');
        } else {
            queryEmbedding = await generateEmbeddings(optimizedQuery); 
            queryEmbeddingCache.set(cacheKey, { embedding: queryEmbedding, timestamp: now });
            console.log('🔍 Generado embedding para la búsqueda de herramientas.');
        }
        
        const { chunks: relevantToolChunks } = await searchRelevantChunks({
            userId: 'system',
            assistantId: 'tool-selector',
            query: optimizedQuery,
            queryEmbedding: queryEmbedding,
            topK: 5,
            similarityThreshold: 0.10,
            allowedTypes: ['tool_definition'],
        });

        const candidateNames = relevantToolChunks.map(chunk => chunk.metadata?.tool_name as string).filter(Boolean);
        const foundTools = allAvailableTools.filter(tool => candidateNames.includes(tool.function.name));

        console.log(`✅ Herramientas candidatas encontradas: [${foundTools.map(t => t.function.name).join(', ')}]`);
        
        return foundTools;

    } catch (error) {
        console.error("❌ Error en la búsqueda semántica de herramientas:", error);
        return [];
    }
}


// --- EL ORQUESTADOR INTELIGENTE ---
export async function intelligentToolSelector(userQuery: string, userId: string): Promise<Tool[]> {
    console.log(`🚀 Iniciando selección inteligente para: "${userQuery.substring(0, 50)}..."`);

    const isProactiveWorkflow = userQuery.includes('[CONTENIDO COMPLETO DEL MENSAJE (LIMITADO');
    const isExplicitCommand = !isProactiveWorkflow;

    // ⭐ PASO 1: PRIORIZAR REGLAS DE ACCESO RÁPIDO
    if (isExplicitCommand) {
        const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
        if (ruleMatch) {
            console.log(`✅ Regla rápida activada. Herramienta forzada: ${ruleMatch.toolName}`);
            const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
            return tool ? [tool] : [];
        }
    }
    
    // ⭐ PASO 2: ANÁLISIS DE WORKFLOW PROACTIVO (Análisis de Email)
    if (isProactiveWorkflow) {
        const bodyMatch = userQuery.match(/\[CONTENIDO COMPLETO DEL MENSAJE \(LIMITADO[^]*---*\s*(.*?)\s*---*/s);
        const emailBodyForAnalysis = bodyMatch ? bodyMatch[1].trim() : userQuery;
        
        const classificationMatch = userQuery.match(/Clasificado:\s*([A-Z_]+)/);
        const classificationType = classificationMatch ? classificationMatch[1] : 'ALTO_VALOR: PROCESOS';
        
        console.log(`🧠 WORKFLOW DETECTED: Iniciando análisis para ${classificationType}.`);

        // Llamada a la función de análisis (asegúrate de que analyzeEmailForWorkflow use Gemini internamente)
        const llmResponseToolNames = await analyzeEmailForWorkflow('Asunto Desconocido', emailBodyForAnalysis, classificationType);

        const toolNames = llmResponseToolNames.split(',').map(name => name.trim()).filter(name => name.length > 0);
        
        try {
            const selectedTools = allAvailableTools.filter(tool => toolNames.includes(tool.function.name));
            if (selectedTools.length > 0) {
                console.log(`✅ WORKFLOW PROPUESTO POR GEMINI: ${selectedTools.map(t => t.function.name).join(', ')}`);
                return selectedTools; 
            }
        } catch (error) {
            console.error("❌ Error en el análisis de Workflow:", error);
        }
    }

    // ⭐ PASO 3: REALIZAR LA BÚSQUEDA SEMÁNTICA DIRECTA
    const candidateTools = await findBestTools(userQuery, userId);

    // ⭐ PASO 4: VALIDACIÓN CON GEMINI SI HAY MÁS DE UNA HERRAMIENTA CANDIDATA
    if (candidateTools.length > 1) {
        console.log(`⚙️ Se encontraron ${candidateTools.length} candidatas. Usando Gemini 2.0 Flash para validar.`);

        const toolsForLLM = candidateTools.map(tool => ({ name: tool.function.name, description: tool.function.description }));
        
        const validationPrompt = `
            El usuario ha solicitado: "${userQuery}".
            Tu tarea es seleccionar la herramienta más apropiada de la lista de candidatas para ejecutar la acción. 
            Responde SOLO con el nombre de la herramienta. Si ninguna es apropiada, responde "ninguna".
            
            Herramientas candidatas:
            ${JSON.stringify(toolsForLLM, null, 2)}
            
            Herramienta seleccionada:`;

        try {
            /**
             * ✅ MIGRACIÓN: Sustituimos OpenAI por Gemini 2.0 Flash.
             * Usamos askCoreAI para mantener la coherencia de la arquitectura.
             */
            const response = await askCoreAI({
                messages: [{ role: 'user', content: validationPrompt }],
                model: 'gemini-2.0-flash',
                max_tokens: 30,
                stream: false,
                tools: [],
                userId: 'system'
            });

            const selectedToolName = (response as string).trim().toLowerCase().replace(/['"`*]/g, '');
            
            if (selectedToolName !== 'ninguna') {
                const finalTool = allAvailableTools.find(t => t.function.name.toLowerCase() === selectedToolName);
                if (finalTool) {
                    console.log(`✅ Gemini ha seleccionado la herramienta: ${finalTool.function.name}`);
                    return [finalTool];
                }
            }
        } catch (error) {
            console.error("❌ Error en la validación por Gemini:", error);
        }
    }

    // ⭐ PASO 5: Devolver la única candidata o lista vacía.
    if (candidateTools.length > 0) {
      console.log(`✨ Única herramienta encontrada:`, candidateTools[0].function.name);
      return [candidateTools[0]];
    }

    console.log(`⚠️ No se seleccionaron herramientas.`);
    return [];
}