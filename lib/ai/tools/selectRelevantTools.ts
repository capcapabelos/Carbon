import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
import { askCoreAI } from '@/lib/ai/clients/askCore';
import { refineContext } from '@/lib/brain/refineContext';
import OpenAI from 'openai'; // Importar OpenAI

// 🔑 Importación del helper que debe analizar el cuerpo del correo de Outlook
import { analyzeEmailForWorkflow } from '@/lib/outlook/analyzeEmailForWorkflow'; 

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ⭐ MEJORA: Caché en memoria para los embeddings de consultas recientes.
const queryEmbeddingCache = new Map<string, { embedding: number[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez

// --- CAPA 2: REGLAS DE PRIORIDAD (VÍA RÁPIDA) ---
// Reglas para identificar intenciones claras de uso de herramientas sin ambigüedad.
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
 * Función para encontrar las mejores herramientas candidatas usando búsqueda semántica.
 */
async function findBestTools(userQuery: string, userId: string): Promise<Tool[]> {
    // ... (Tu lógica de optimización de consulta, embedding y búsqueda semántica se mantiene sin cambios) ...
    try {
      const actionExtractionPrompt = `  You are an **Action Extractor**.

Convert the USER PROMPT into a **single clear execution order**.

The output must focus strictly on the **action to be executed**, NOT on the subject matter or content details.

The Description field should describe the action **without elaboration or content interpretation**.

⚠️ Output must be in English only.

Notion action rules:
- Use "create" 
- Use "update" when adding, editing, appending, or modifying content inside an EXISTING Notion page.
- Use "extract" 
- Use "search" 

Drive action rules:
- Use "share"
- Use "list"
- Use "upload"
- Use "retrieve"
- Use "create"

Shopify action rules:
- Use "retrieve"
- Use "update"
- Use "search"
- Use "create"

Gmail action rules:
- Use "reply" 
- Use "List"
- Use "Send"
- Use "read"
- Use "create"

Calendar action rules:
- Use "create"

Instagram or Facebook action rules:
- Use "Select"
- Use "retrieve"
- Use "create"

Image action rules:
- Use "Generate"

Internet, Google, Chrome action rules:
- Use "Search"


### Required output format:
App: <app name or None>
Action: <single action keyword>
Target: <object if applicable>
Description: <precise natural-language statement of the action to perform>

USER PROMPT:
${userQuery}
EXECUTION ORDER:`; 

        const actionQueryResponse = await askCoreAI({
            messages: [{ role: 'user', content: actionExtractionPrompt }],
            model: 'gpt-3.5-turbo', // Usamos un modelo rápido y económico
            max_tokens: 50,
            stream: false,
            tools: [],
            userId: 'system'
        });

        const optimizedQuery = (actionQueryResponse as string).trim();
        console.log(`✅ Consulta optimizada para búsqueda de herramientas: "${optimizedQuery}"`);
        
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

        console.log(`✅ Herramientas candidatas encontradas (por similitud): [${foundTools.map(t => t.function.name).join(', ')}]`);
        
        return foundTools;

    } catch (error) {
        console.error("❌ Error en la búsqueda semántica de herramientas:", error);
        return [];
    }
}


// --- EL NUEVO ORQUESTADOR INTELIGENTE (FUNCIÓN PRINCIPAL) ---
/**
 * Selecciona de forma inteligente la herramienta más relevante para una consulta del usuario,
 * priorizando las reglas de vía rápida para reducir la latencia.
 * @param userQuery La consulta del usuario O el contexto enriquecido (con cuerpo de Outlook).
 */
export async function intelligentToolSelector(userQuery: string, userId: string): Promise<Tool[]> {
    console.log(`🚀 Iniciando selección inteligente para: "${userQuery.substring(0, 50)}..."`);

    // 🔑 Extracción de información clave para el análisis
    const isProactiveWorkflow = userQuery.includes('[CONTENIDO COMPLETO DEL MENSAJE (LIMITADO');
    const isExplicitCommand = !isProactiveWorkflow; // Si no es proactivo, asumimos que es un comando explícito del usuario.


    // ⭐ PASO 1: PRIORIZAR REGLAS DE ACCESO RÁPIDO (Comando Explícito)
    if (isExplicitCommand) {
        const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
        if (ruleMatch) {
            console.log(`✅ Regla rápida activada. Herramienta forzada: ${ruleMatch.toolName}`);
            const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
            return tool ? [tool] : [];
        }
    }
    
    // ⭐ PASO 2: ANÁLISIS DE WORKFLOW PROACTIVO (EL SALTO DE INTELIGENCIA)
    if (isProactiveWorkflow) {
        // En este punto, el userQuery contiene el cuerpo completo del correo.
        
        // Asumimos que podemos extraer el cuerpo para el LLM Orquestador
        const bodyMatch = userQuery.match(/\[CONTENIDO COMPLETO DEL MENSAJE \(LIMITADO[^]*---*\s*(.*?)\s*---*/s);
        const emailBodyForAnalysis = bodyMatch ? bodyMatch[1].trim() : userQuery;
        
        // Asumimos que la clasificación de valor y keywords se hizo en getOutlookContext
        const classificationMatch = userQuery.match(/Clasificado:\s*([A-Z_]+)/);
        const classificationType = classificationMatch ? classificationMatch[1] : 'ALTO_VALOR: PROCESOS';
        
        // Lógica de análisis de multi-tool
        console.log(`🧠 WORKFLOW DETECTED: Iniciando análisis de multi-herramienta para ${classificationType}.`);

        // 2a. Llamada a la nueva función de análisis de workflow
        const llmResponseToolNames = await analyzeEmailForWorkflow('Asunto Desconocido', emailBodyForAnalysis, classificationType);

        // Parseamos la respuesta del LLM (nombres separados por coma)
        const toolNames = llmResponseToolNames.split(',').map(name => name.trim()).filter(name => name.length > 0);
        
        try {
            // Filtramos las herramientas reales de tu lista
            const selectedTools = allAvailableTools.filter(tool => toolNames.includes(tool.function.name));

            if (selectedTools.length > 0) {
                console.log(`✅ WORKFLOW PROPUESTO POR LLM: ${selectedTools.map(t => t.function.name).join(', ')}`);
                return selectedTools; 
            }
        } catch (error) {
            console.error("❌ Error en el análisis de Workflow por LLM:", error);
            // Si el Orquestador falla, el LLM principal (Ciro) debe formular la pregunta sin tools.
        }
    }

    // ⭐ PASO 3: REALIZAR LA BÚSQUEDA SEMÁNTICA DIRECTA (Fallback si no es proactivo o si falla el LLM Orquestador)
    
    // Si no hubo workflow proactivo o si falló, volvemos al modo reactivo normal.
    const candidateTools = await findBestTools(userQuery, userId);

    // ⭐ PASO 4: AÑADIR CAPA DE VALIDACIÓN CON LLM SI HAY MÁS DE UNA HERRAMIENTA CANDIDATA (Se mantiene)
    if (candidateTools.length > 1) {
        console.log(`⚙️ Se encontraron ${candidateTools.length} candidatas. Usando LLM para validar la mejor opción.`);

        // ... (Lógica de validación se mantiene) ...
        const toolsForLLM = candidateTools.map(tool => ({ name: tool.function.name, description: tool.function.description }));
        
        const validationPrompt = `
            El usuario ha solicitado: "${userQuery}".
            Tu tarea es seleccionar la herramienta más apropiada de la lista de candidatas para ejecutar la acción. Solo responde con el nombre de la herramienta, sin explicaciones ni formato adicional. Si ninguna herramienta es apropiada, responde "ninguna".
            
            Herramientas candidatas:
            ${JSON.stringify(toolsForLLM, null, 2)}
            
            Herramienta seleccionada:
        `;

        try {
            const response = await openai.chat.completions.create({
                model: 'gpt-3.5-turbo',
                messages: [{ role: 'user', content: validationPrompt }],
                temperature: 0.1,
                max_tokens: 50,
            });

            const selectedToolName = response.choices[0]?.message?.content?.trim() || 'ninguna';
            
            if (selectedToolName !== 'ninguna') {
                const finalTool = allAvailableTools.find(t => t.function.name === selectedToolName);
                if (finalTool) {
                    console.log(`✅ LLM ha seleccionado la herramienta: ${selectedToolName}`);
                    return [finalTool];
                }
            }
        } catch (error) {
            console.error("❌ Error en la validación de herramientas por LLM:", error);
        }
    }

    // ⭐ PASO 5: Devolver la única candidata o lista vacía.
    if (candidateTools.length > 0) {
      console.log(`✨ Se encontró una única herramienta candidata. Devolviendo:`, candidateTools.map(t => t.function.name));
      return [candidateTools[0]];
    }

    console.log(`⚠️ No se seleccionaron herramientas relevantes después de la validación.`);
    return [];
}