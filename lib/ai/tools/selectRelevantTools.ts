import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
import { askCoreAI } from '@/lib/ai/clients/askCore';
import { refineContext } from '@/lib/brain/refineContext';
import OpenAI from 'openai'; // Importar OpenAI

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
 * Esta función ahora optimiza el texto de consulta antes de la búsqueda.
 */
async function findBestTools(userQuery: string, userId: string): Promise<Tool[]> {
    try {
        // ⭐ PROMPT CORREGIDO: Extraer la acción principal con FIDELIDAD ABSOLUTA
        const actionExtractionPrompt = `
 **REGLAS CRÍTICAS DE FIDELIDAD:**
    1. Sé extremadamente **conciso, directo e imperativo**, comenzando con un verbo de acción.
    2. Es fundamental que **MANTENGAS la FIDELIDAD absoluta** a la intención funcional y a **TODOS** los parámetros críticos explícitos (ej. IDs, correos electrónicos, nombres, roles o fechas exactas).
    3. **MÁXIMA PRIORIDAD: INCLUYE SIEMPRE Y DE FORMA EXPLÍCITA EN LA ACCIÓN las palabras clave funcionales como "internet" o "web"** si el texto original las menciona o si la acción implica claramente una búsqueda de información externa o actual. Esta regla **NO ES NEGOCIABLE**.
    4. **NO REEMPLACES** valores específicos (como 'juan@ejemplo.com' o el ID '1NX6l...') por frases genéricas (ej. 'un correo electrónico' o 'el ID del archivo').

    La respuesta debe ser una frase de acción corta, **extremadamente precisa** y sin explicaciones, contexto adicional o preámbulos.
    
    Texto: "${userQuery}"
    
    Ejemplo (Fidelidad de Parámetros): Si el texto contiene "...compartir con lunacorunaspain@gmail.com", la Acción debe contener explícitamente "compartir con lunacorunaspain@gmail.com".
    Ejemplo (Búsqueda en Internet): **"Busca en internet..."** -> **"buscar en internet ..."**.
    Ejemplo (Precisión): "lista las ventas de este mes con IVA" -> "listar las ventas de este mes con IVA".
    Ejemplo (Borrador): Si el texto es "crea un borrador de correo", la Acción debe ser "crear un borrador de correo".
    
    Acción:`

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
        const cacheKey = optimizedQuery.toLowerCase().trim(); // Usar la consulta optimizada como clave
        const cachedEntry = queryEmbeddingCache.get(cacheKey);
        const now = Date.now();

        if (cachedEntry && (now - cachedEntry.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
            queryEmbedding = cachedEntry.embedding;
            console.log('⚡️ Usando embedding de la caché.');
        } else {
            queryEmbedding = await generateEmbeddings(optimizedQuery); // <-- Cambio clave aquí
            queryEmbeddingCache.set(cacheKey, { embedding: queryEmbedding, timestamp: now });
            console.log('🔍 Generado embedding para la búsqueda de herramientas.');
        }
        
        const { chunks: relevantToolChunks } = await searchRelevantChunks({
            userId: 'system',
            assistantId: 'tool-selector',
            query: optimizedQuery, // <-- Cambio clave aquí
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
 */
export async function intelligentToolSelector(userQuery: string, userId: string): Promise<Tool[]> {
    console.log(`🚀 Iniciando selección inteligente para: "${userQuery}"`);

    // ⭐ PASO 1: PRIORIZAR REGLAS DE ACCESO RÁPIDO para consultas claras y ambiguas.
    const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
    if (ruleMatch) {
        console.log(`✅ Regla rápida activada. Herramienta forzada: ${ruleMatch.toolName}`);
        const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
        return tool ? [tool] : [];
    }
    
    // ⭐ PASO 2: REALIZAR LA BÚSQUEDA SEMÁNTICA DIRECTA para obtener candidatos.
    const candidateTools = await findBestTools(userQuery, userId);

    // ⭐ PASO 3: AÑADIR CAPA DE VALIDACIÓN CON LLM SI HAY MÁS DE UNA HERRAMIENTA CANDIDATA
    if (candidateTools.length > 1) {
        console.log(`⚙️ Se encontraron ${candidateTools.length} candidatas. Usando LLM para validar la mejor opción.`);

        // Crea una lista de herramientas candidatas para que el LLM las elija.
        const toolsForLLM = candidateTools.map(tool => ({
            name: tool.function.name,
            description: tool.function.description,
        }));
        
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

    // ⭐ PASO 4: Devolver la única candidata o una lista vacía si la validación falla.
    if (candidateTools.length > 0) {
      console.log(`✨ Se encontró una única herramienta candidata. Devolviendo:`, candidateTools.map(t => t.function.name));
      return [candidateTools[0]];
    }

    console.log(`⚠️ No se seleccionaron herramientas relevantes después de la validación.`);
    return [];
}