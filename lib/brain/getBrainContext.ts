import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import { ContentPart, ChatMessage } from '@/lib/ai/types';
import { generateContextualSummary } from '@/lib/ai/utils/summary';

// Caché en memoria para los chunks del brain
const brainCache = new Map<string, { chunks: any[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez para el caché

/**
 * Función central para buscar y preparar el contexto relevante del "Brain".
 *
 * @param {object} params - Parámetros de la función.
 * @param {string} params.userId - ID del usuario.
 * @param {string} params.assistantId - ID del asistente.
 * @param {string | ContentPart[]} params.prompt - La consulta del usuario.
 * @param {number} [params.topK=3] - Número de chunks más relevantes a buscar.
 * @param {number} [params.maxCharPerChunk=540] - Máximo de caracteres por chunk refinado.
 * @param {ChatMessage[]} [params.history=[]] - Historial de la conversación.
 * @returns {Promise<string>} El contexto refinado del "Brain" para el prompt del sistema.
 */
export async function getBrainContext({
    userId,
    assistantId,
    prompt,
    topK = 3,
    maxCharPerChunk = 540,
    history = [],
}: {
    userId: string;
    assistantId: string;
    prompt: string | ContentPart[];
    topK?: number;
    maxCharPerChunk?: number;
    history?: ChatMessage[];
}) {
    let restrictedBrainItemIds: string[] = [];
    try {
        const { data: permissions, error: permissionsError } = await supabaseAdmin
            .from('brain_access_permissions')
            .select('item_id')
            .eq('user_id', userId)
            .eq('assistant_id', assistantId)
            .eq('allowed', false);
        if (permissionsError) {
            console.error('Error fetching brain_access_permissions:', permissionsError);
        } else if (permissions) {
            restrictedBrainItemIds = permissions.map(p => p.item_id);
        }
    } catch (err) {
        console.error('Error general fetching brain_access_permissions:', err);
    }

    let textOnlyPromptForEmbedding: string;
    if (Array.isArray(prompt)) {
        textOnlyPromptForEmbedding = prompt
            .filter(part => part.type === 'text')
            .map(part => (part as { text: string }).text)
            .join(' ')
            .trim();
    } else {
        textOnlyPromptForEmbedding = prompt.trim();
    }

    const EMBEDDING_MAX_CHARS = 8000;
    if (textOnlyPromptForEmbedding.length > EMBEDDING_MAX_CHARS) {
        textOnlyPromptForEmbedding = textOnlyPromptForEmbedding.substring(0, EMBEDDING_MAX_CHARS);
    }

    const { historical: conversationSummary, current: currentQuerySummary } = await generateContextualSummary(history, textOnlyPromptForEmbedding);

    const effectivePromptForEmbedding = currentQuerySummary.length > 0
        ? currentQuerySummary
        : (textOnlyPromptForEmbedding.length < 3
            ? conversationSummary || textOnlyPromptForEmbedding
            : textOnlyPromptForEmbedding);

    if (effectivePromptForEmbedding.length < 3) {
        return 'Contexto relevante sobre el usuario y su negocio:\n(No hay información adicional relevante del "Brain" disponible para esta consulta).';
    }

    const cacheKey = `${userId}:${assistantId}:${effectivePromptForEmbedding.toLowerCase()}`;
    const cachedResult = brainCache.get(cacheKey);
    const now = Date.now();

    let brainChunks;
    if (cachedResult && (now - cachedResult.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
        console.log(`⚡️ Usando resultados de la caché para la consulta: "${effectivePromptForEmbedding}"`);
        brainChunks = cachedResult.chunks;
    } else {
        console.log(`🧠 Buscando nuevos chunks para la consulta: "${effectivePromptForEmbedding}"`);
        const { chunks } = await searchRelevantChunks({
            userId,
            assistantId,
            query: effectivePromptForEmbedding,
            topK,
        });
        brainChunks = chunks;
        brainCache.set(cacheKey, { chunks, timestamp: now });
    }

    const filteredBrainChunks = brainChunks.filter(chunk => {
        return !restrictedBrainItemIds.includes(chunk.document_id);
    });
    console.log(`Chunks de Brain encontrados: ${brainChunks.length}. Chunks filtrados por permisos: ${filteredBrainChunks.length}`);

    const refinedBrainContext = await refineContext({
        query: effectivePromptForEmbedding,
        chunks: filteredBrainChunks,
        maxOutputTokens: maxCharPerChunk / 4,
    });

    const brainLines = refinedBrainContext
        ? refinedBrainContext
            .split('\n')
            .filter(line => line.trim().length > 0)
            .map(line => `- (información relevante): ${line.trim()}`)
        : [];
        
    return `Contexto relevante sobre el usuario y su negocio:\n${brainLines.join('\n') || '(No hay información adicional relevante del "Brain" disponible para esta consulta).'}`;
}