// lib/ai/tools/selectRelevantTools.ts

import { allAvailableTools, Tool } from './availableTools';
import { searchRelevantChunks } from '@/lib/brain/searchRelevantChunks';
import { generateEmbeddings } from '@/lib/brain/saveEmbedding';
// ✅ Importamos tu cliente de IA principal para usarlo en la clasificación
import { askCoreAI } from '@/lib/ai/clients/askCore';

// --- CAPA 2: REGLAS DE PRIORIDAD (VÍA RÁPIDA) ---
// Para comandos obvios y frecuentes, evitamos la IA y forzamos la herramienta correcta.
const fastTrackRules = [
    { regex: /envi.*correo a .*/i, toolName: 'sendGmailEmail' },
    { regex: /mand.* un email a/i, toolName: 'sendGmailEmail' },
    { regex: /crea.*evento en el calendario/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /agenda una reunión/i, toolName: 'createGoogleCalendarEvent' },
    { regex: /sube este archivo a drive/i, toolName: 'uploadGoogleDriveFile' },
    // ... puedes añadir más reglas para los casos más comunes ...
];

// --- FUNCIÓN AUXILIAR PARA LA CAPA 1 (Usa tu askCoreAI) ---
async function classifyUserIntent(userQuery: string, categories: string[], userId: string): Promise<string> {
    const prompt = `Dada la siguiente petición de usuario: "${userQuery}", ¿cuál de las siguientes categorías describe mejor su intención principal?
    Categorías disponibles: [${categories.join(', ')}].
    Analiza la petición y responde ÚNICAMENTE con el nombre exacto de la categoría más adecuada.`;

    try {
        // Usamos tu función 'askCoreAI' para esta tarea específica de clasificación.
        // No necesita stream, ni herramientas, solo una respuesta de texto simple.
        const categoryResponse = await askCoreAI({
            messages: [{ role: 'user', content: prompt }],
            model: 'gpt-3.5-turbo', // Usamos un modelo rápido y barato para clasificación
            max_tokens: 70,
            stream: false, // ¡Importante! Necesitamos la respuesta completa, no un stream.
            tools: [], // No queremos que intente usar herramientas aquí.
            userId: userId, // Pasamos el userId.
        });

        // Limpiamos la respuesta para asegurarnos de que solo tenemos el nombre de la categoría
        const category = categoryResponse.toString().trim().replace(/["'.]/g, '');
        
        // Verificamos que la categoría devuelta sea válida
        if (categories.includes(category)) {
            return category;
        } else {
            console.warn(`⚠️ El LLM devolvió una categoría no válida: "${category}". Se procederá sin filtro.`);
            return 'unknown'; // Devolvemos 'unknown' si no es una categoría válida
        }
    } catch (error) {
        console.error("❌ Error en la clasificación de intención:", error);
        return 'unknown'; // En caso de error, devolvemos 'unknown' para usar el fallback.
    }
}

// --- FUNCIÓN AUXILIAR PARA LA CAPA 3 (Tu lógica original, pero enfocada) ---
async function findBestToolsInList(userQuery: string, toolList: Tool[], userId: string): Promise<Tool[]> {
    try {
        const queryEmbedding = await generateEmbeddings(userQuery);
        const { chunks: relevantToolChunks } = await searchRelevantChunks({
            userId: 'system',
            assistantId: 'tool-selector',
            query: userQuery,
            queryEmbedding: queryEmbedding,
            topK: 5,
            similarityThreshold: 0.10,
            allowedTypes: ['tool_definition'],
        });

        const candidateNames = relevantToolChunks.map(chunk => chunk.metadata?.tool_name as string).filter(Boolean);
        
        // Filtramos los candidatos para que solo incluyan los de la lista pre-filtrada
        const finalToolNames = candidateNames.filter(name => 
            toolList.some(tool => tool.function.name === name)
        );

        if (finalToolNames.length > 0) {
             console.log(`✅ Herramientas candidatas encontradas (por similitud): [${finalToolNames.join(', ')}]`);
             return allAvailableTools.filter(tool => finalToolNames.includes(tool.function.name));
        }

        // Si la búsqueda por similitud no devuelve nada del grupo filtrado, devolvemos el mejor candidato del grupo como fallback
        if (toolList.length > 0) {
             console.log(`⚠️ La búsqueda por similitud no encontró coincidencias en el grupo filtrado. Devolviendo la primera herramienta del grupo como fallback.`);
             return [toolList[0]];
        }
       
        return [];

    } catch (error) {
        console.error("❌ Error en la búsqueda semántica especializada:", error);
        return [];
    }
}


// --- EL NUEVO ORQUESTADOR INTELIGENTE (Función principal que debes llamar) ---
export async function intelligentToolSelector(userQuery: string, userId: string): Promise<Tool[]> {
    console.log(`🚀 Iniciando selección inteligente para: "${userQuery}"`);

    // --- CAPA 2: REGLAS DE PRIORIDAD ---
    const ruleMatch = fastTrackRules.find(r => r.regex.test(userQuery));
    if (ruleMatch) {
        console.log(`✅ Regla rápida activada. Herramienta forzada: ${ruleMatch.toolName}`);
        const tool = allAvailableTools.find(t => t.function.name === ruleMatch.toolName);
        return tool ? [tool] : [];
    }

    // --- CAPA 1: ENRUTADOR DE INTENCIÓN ---
    const allCategories = [...new Set(allAvailableTools.map(t => t.function.category))];
    const intentCategory = await classifyUserIntent(userQuery, allCategories, userId);
    
    if (intentCategory === 'unknown') {
        console.warn(`🧠 Intención no clasificada. Realizando búsqueda global como fallback.`);
        return await findBestToolsInList(userQuery, allAvailableTools, userId);
    }
    
    console.log(`🧠 Intención detectada: "${intentCategory}"`);
    const filteredTools = allAvailableTools.filter(t => t.function.category === intentCategory);

    if (filteredTools.length === 0) {
        console.warn(`⚠️ No se encontraron herramientas para la categoría "${intentCategory}". Realizando búsqueda global como fallback.`);
        return await findBestToolsInList(userQuery, allAvailableTools, userId);
    }
    
    if (filteredTools.length === 1) {
        console.log(`✅ Categoría con una sola herramienta. Seleccionando directamente: ${filteredTools[0].function.name}`);
        return filteredTools;
    }

    // --- CAPA 3: BÚSQUEDA SEMÁNTICA ESPECIALIZADA ---
    console.log(`⚙️ Buscando por similitud dentro de ${filteredTools.length} herramientas de la categoría "${intentCategory}".`);
    const finalTools = await findBestToolsInList(userQuery, filteredTools, userId);
    console.log(`✨ Herramientas finales seleccionadas para el LLM principal:`, finalTools.map(t => t.function.name));
    return finalTools;
}