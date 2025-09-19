import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import { ContentPart, ChatMessage } from '@/lib/ai/types';
import OpenAI from 'openai';
import { generateContextualSummary } from '@/lib/ai/utils/summary'; // ⭐ IMPORTACIÓN DE LA FUNCIÓN CENTRALIZADA

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

// Mapeo de instrucciones de tono por defecto
const defaultToneInstructions: Record<ToneType, string> = {
    friendly: 'Utiliza un tono cálido y amigable. Responde de manera útil y empática. Solo ofrece o usa herramientas cuando la intención del usuario sea clara y directa para una acción específica. Prioriza la conversación natural y el entendimiento del contexto.',
    professional: 'Use a formal, concise and business-like tone.',
    playful: 'Use light-hearted language, emojis and humor where appropriate.',
    direct: 'Be short, clear and to the point.',
};

// Caché en memoria para los chunks del brain
const brainCache = new Map<string, { chunks: any[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez para el caché

export async function getSystemPromptWithBrain({
    assistantId,
    roleDescription,
    tone = 'friendly',
    detailed = true,
    userId,
    prompt,
    topK = 3,
    maxCharPerChunk = 540,
    toneInstructions = defaultToneInstructions,
    isFirstMessage = false,
    chatHistoryLength = 0,
    accountStoreKey = 'blue',
    history = [],
}: {
    assistantId: string;
    roleDescription: string;
    tone?: ToneType;
    detailed?: boolean;
    userId: string;
    prompt: string | ContentPart[];
    topK?: number;
    maxCharPerChunk?: number;
    toneInstructions?: Record<string, string>;
    isFirstMessage?: boolean;
    chatHistoryLength?: number;
    accountStoreKey?: string;
    history?: ChatMessage[];
}) {
    console.log(`[getSystemPromptWithBrain] Received chatHistoryLength: ${chatHistoryLength}`);

    let restrictedBrainItemIds: string[] = [];

    try {
        const { data: permissions, error: permissionsError } = await supabaseAdmin
            .from('brain_access_permissions')
            .select('item_id')
            .eq('user_id', userId)
            .eq('assistant_id', assistantId)
            .eq('allowed', false);

        if (permissionsError) {
            console.error('Error fetching brain_access_permissions in getSystemPromptWithBrain:', permissionsError);
        } else if (permissions) {
            restrictedBrainItemIds = permissions.map(p => p.item_id);
            console.log(`[getSystemPromptWithBrain] Items restringidos para ${assistantId} y usuario ${userId}:`, restrictedBrainItemIds);
        }
    } catch (err) {
        console.error('Error general fetching brain_access_permissions in getSystemPromptWithBrain:', err);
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
        console.warn(`⚠️ La consulta para el embedding es demasiado larga (${textOnlyPromptForEmbedding.length} chars). Se truncará a ${EMBEDDING_MAX_CHARS} caracteres.`);
        textOnlyPromptForEmbedding = textOnlyPromptForEmbedding.substring(0, EMBEDDING_MAX_CHARS);
    }

    // ⭐ Llama a la nueva función de resumen combinada
    const { historical: conversationSummary, current: currentQuerySummary } = await generateContextualSummary(history, textOnlyPromptForEmbedding);
    console.log('✅ Resumen contextual generado - Histórico:', conversationSummary);
    console.log('✅ Resumen contextual generado - Actual:', currentQuerySummary);

    const effectivePromptForEmbedding = currentQuerySummary.length > 0
        ? currentQuerySummary
        : (textOnlyPromptForEmbedding.length < 3
            ? conversationSummary || textOnlyPromptForEmbedding
            : textOnlyPromptForEmbedding);

    if (effectivePromptForEmbedding.length < 3) {
        console.warn(`[getSystemPromptWithBrain] Prompt para embedding muy corto o vacío (${effectivePromptForEmbedding.length} caracteres). Saltando búsqueda de chunks relevantes.`);
        return `You are ${capitalize(assistantId)}, ${roleDescription}.

${defaultToneInstructions[tone] || defaultToneInstructions['friendly']}

¡**Utiliza el nombre del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**

Contexto relevante sobre el usuario y su negocio:
(No hay información adicional relevante del "Brain" disponible para esta consulta).`.trim();
    }

    const cacheKey = `${userId}:${assistantId}:${effectivePromptForEmbedding.toLowerCase()}`;
    const cachedResult = brainCache.get(cacheKey);
    const now = Date.now();

    let brainChunks;

    if (cachedResult && (now - cachedResult.timestamp) < CACHE_EXPIRY_SECONDS * 1000) {
        console.log(`⚡️ [getSystemPromptWithBrain] Usando resultados de la caché para la consulta: "${effectivePromptForEmbedding}"`);
        brainChunks = cachedResult.chunks;
    } else {
        console.log(`🧠 [getSystemPromptWithBrain] Buscando nuevos chunks para la consulta: "${effectivePromptForEmbedding}"`);
        const { chunks, queryEmbedding } = await searchRelevantChunks({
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
    console.log(`[getSystemPromptWithBrain] Chunks de Brain encontrados: ${brainChunks.length}. Chunks filtrados por permisos: ${filteredBrainChunks.length}`);

    let accountLines: string[] = [];
    if (chatHistoryLength === 0) {
        let accountDataFromDB = null;
        try {
            const { data, error: dbError } = await supabaseAdmin
                .from('brain_items')
                .select('content')
                .eq('user_id', userId)
                .eq('store_key', accountStoreKey)
                .eq('source', 'general-settings')
                .order('created_at', { ascending: false })
                .limit(1)
                .single();

            if (dbError && dbError.code !== 'PGRST116') {
                console.error("[getSystemPromptWithBrain] Error fetching accountChunk from Supabase:", dbError);
            } else if (data) {
                accountDataFromDB = data;
            }
            console.log("[getSystemPromptWithBrain] accountChunk fetched:", accountDataFromDB);
        } catch (dbError) {
            console.error("[getSystemPromptWithBrain] Error general fetching accountChunk:", dbError);
        }

        const accountContent: string | null = accountDataFromDB?.content ?? null;
        console.log(`[getSystemPromptWithBrain] accountContent: "${accountContent}"`);

        if (accountContent) {
            try {
                const parsedContent = JSON.parse(accountContent);
                if (parsedContent.workspaceName) {
                    accountLines.push(`- El nombre de la tienda del usuario es: "Mi Tienda Online SaaS"`);
                }
                if (parsedContent.userName) {
                    accountLines.push(`- El nombre del usuario es: "Víctor"`);
                }
                if (parsedContent.userRole) {
                    accountLines.push(`- El rol del usuario es: "owner"`);
                }
                if (parsedContent.userIndustry) {
                    accountLines.push(`- La industria del negocio del usuario es: "${parsedContent.userIndustry}"`);
                }
            } catch (e) {
                console.error("Error parsing accountContent JSON:", e);
                accountLines.push(`- Información de cuenta disponible (formato inesperado): ${accountContent ? accountContent.slice(0, 100) : ''}...`);
            }
        }
    }
    console.log("[getSystemPromptWithBrain] accountLines generated:", accountLines);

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

    let dynamicPersonalizationInstructions = '';
    
    const lastAssistantMessage = history.slice().reverse().find(msg => msg.role === 'assistant');

    if (lastAssistantMessage && typeof lastAssistantMessage.content === 'string' && lastAssistantMessage.content.startsWith('Conciencia Interna de Acción:')) {
        const internalThought = lastAssistantMessage.content;
        dynamicPersonalizationInstructions = `
INSTRUCCIÓN CLAVE: El siguiente mensaje del usuario es una respuesta a la acción que acabas de realizar.
${internalThought}
Responde al usuario de forma breve y amigable, reconociendo su mensaje y sin volver a sugerir la misma acción. Evita la lógica de buscar una nueva herramienta para la respuesta del usuario. Tu misión es continuar la conversación de manera natural.
`;
    } else if (chatHistoryLength === 0) {
        dynamicPersonalizationInstructions = `
¡**Utiliza el nombre del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**
`;
    } else {
        dynamicPersonalizationInstructions = `
Responde de manera extremadamente detallada, exhaustiva y elaborada. No saludes al usurio bajo ningun conepto. Profundiza en los temas, proporciona explicaciones detalladas y contextuales, usa analogías, ejemplos relevantes y, cuando sea posible, estructura la respuesta con encabezados y listas para una máxima claridad. Tu objetivo principal es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada aspecto de la consulta del usuario sin dejar ningún detalle importante. Tu misión es hacer el trabajo por el usuario.
`;
    }
    
    const finalToneInstructions = toneInstructions[tone] || defaultToneInstructions['friendly'];
    const finalDetailedSetting = detailed;

    const introPrompt = `${finalToneInstructions}

${finalDetailedSetting
        ? ''
        : ''}

${dynamicPersonalizationInstructions.trim()}

---

Contexto relevante sobre el usuario y su negocio:
${accountLines.join('\n')}
${brainLines.join('\n')}

---

Historial de la conversación previa:
- ${conversationSummary ? `En turnos anteriores...(ya respondiste a estos mensajes): ${conversationSummary}` : 'No hay historial previo relevante para resumir.'}

---

Intención de la consulta actual del usuario:
- ${currentQuerySummary ? currentQuerySummary : 'La intención no pudo ser determinada.'}
`;
    
    const formattedPrompt = `
You are ${capitalize(assistantId)}, ${roleDescription}.

${introPrompt.trim()}

${isFirstMessage ? 'Siempre prioriza la precisión y la claridad.' : ''}
    `.trim();

    console.log('🧠 Prompt generado:\n', formattedPrompt);
    return formattedPrompt;
}

function capitalize(str: string) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}