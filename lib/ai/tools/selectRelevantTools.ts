import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
import { askCoreAI } from '@/lib/ai/clients/askCore';
import { refineContext } from '@/lib/brain/refineContext';

// ⭐ MEJORA: Caché en memoria para los embeddings de consultas recientes.
const queryEmbeddingCache = new Map<string, { embedding: number[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez

// --- CAPA 2: REGLAS DE PRIORIDAD (VÍA RÁPIDA) ---
// Se mantiene esta capa porque es la más rápida.
const fastTrackRules = [
    { regex: /envi.*correo a .*/i, toolName: 'sendGmailEmail' },
    { regex: /mand.* un email a/i, toolName: 'sendGmailEmail' },
    { regex: /crea.*evento en el calendario/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /agenda una reunión/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /sube este archivo a drive/i, toolName: 'uploadGoogleDriveFile' },
];

// ⭐ MEJORA: Lógica unificada para encontrar las mejores herramientas.
async function findBestTools(userQuery: string, userId: string): Promise<Tool[]> {
    try {
        let queryEmbedding: number[];
        const cacheKey = userQuery.toLowerCase().trim();
        const cachedEntry = queryEmbeddingCache.get(cacheKey);
        const now = Date.now();

        // ⭐ Lógica de caché para evitar la generación de embeddings duplicados.
        if (cachedEntry && (now - cachedEntry.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
            queryEmbedding = cachedEntry.embedding;
            console.log('⚡️ Usando embedding de la caché.');
        } else {
            // Generar el embedding una sola vez para la consulta
            queryEmbedding = await generateEmbeddings(userQuery);
            queryEmbeddingCache.set(cacheKey, { embedding: queryEmbedding, timestamp: now });
            console.log('🔍 Generado embedding para la búsqueda de herramientas.');
        }
        
        // Buscar en el Brain chunks de tipo 'tool_definition'
        const { chunks: relevantToolChunks } = await searchRelevantChunks({
            userId: 'system', // Usamos un userId fijo para el acceso a herramientas
            assistantId: 'tool-selector',
            query: userQuery,
            queryEmbedding: queryEmbedding,
            topK: 5, // Recuperamos un top-5 para tener margen
            similarityThreshold: 0.10,
            allowedTypes: ['tool_definition'],
        });

        // Extraer los nombres de las herramientas de la metadata de los chunks
        const candidateNames = relevantToolChunks.map(chunk => chunk.metadata?.tool_name as string).filter(Boolean);
        
        // Filtramos para obtener las herramientas completas de nuestro listado
        const foundTools = allAvailableTools.filter(tool => candidateNames.includes(tool.function.name));

        console.log(`✅ Herramientas candidatas encontradas (por similitud): [${foundTools.map(t => t.function.name).join(', ')}]`);

        // Si no se encontraron herramientas por similitud, devolvemos una lista vacía.
        if (foundTools.length === 0) {
             console.warn('⚠️ La búsqueda semántica no encontró herramientas relevantes. Devolviendo lista vacía.');
             return [];
        }

        // ⭐ MEJORA: Eliminar la llamada a askCoreAI para refinar. Se confía en el ranking de similitud.
        // Si hay más de una herramienta candidata, se devuelve la mejor por similitud.
        if (foundTools.length > 1) {
             console.log('⚙️ Más de una herramienta candidata. Devolviendo la más similar como la mejor opción.');
             return [foundTools[0]];
        }
        
        // Si solo hay una herramienta candidata, la devolvemos directamente
        return foundTools;

    } catch (error) {
        console.error("❌ Error en la búsqueda semántica de herramientas:", error);
        return [];
    }
}

// --- EL NUEVO ORQUESTADOR INTELIGENTE (FUNCIÓN PRINCIPAL) ---
export async function intelligentToolSelector(userQuery: string, userId: string): Promise<Tool[]> {
    console.log(`🚀 Iniciando selección inteligente para: "${userQuery}"`);

    // ⭐ PASO 1: PRIORIZAR REGLAS DE ACCESO RÁPIDO
    const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
    if (ruleMatch) {
        console.log(`✅ Regla rápida activada. Herramienta forzada: ${ruleMatch.toolName}`);
        const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
        return tool ? [tool] : [];
    }
    
    // ⭐ PASO 2: REALIZAR LA BÚSQUEDA SEMÁNTICA DIRECTA Y UNIFICADA
    const finalTools = await findBestTools(userQuery, userId);
    
    console.log(`✨ Herramientas finales seleccionadas para el LLM principal:`, finalTools.map(t => t.function.name));
    return finalTools;
}