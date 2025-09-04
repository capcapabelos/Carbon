import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import { ContentPart, ChatMessage } from '@/lib/ai/types';
import OpenAI from 'openai'; // Importar OpenAI para la nueva lógica

// Inicializar el cliente de OpenAI si no está ya en askCore
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

// ⭐ Mapeo de instrucciones de tono por defecto
const defaultToneInstructions: Record<ToneType, string> = {
    friendly: 'Utiliza un tono cálido y amigable. Responde de manera útil y empática. Solo ofrece o usa herramientas cuando la intención del usuario sea clara y directa para una acción específica. Prioriza la conversación natural y el entendimiento del contexto.',
    professional: 'Use a formal, concise and business-like tone.',
    playful: 'Use light-hearted language, emojis and humor where appropriate.',
    direct: 'Be short, clear and to the point.',
};

// ⭐ Caché en memoria para los chunks del brain
const brainCache = new Map<string, { chunks: any[]; timestamp: number }>();
const CACHE_EXPIRY_SECONDS = 300; // 5 minutos de validez para el caché

/**
 * Función para generar un resumen semántico del historial de chat reciente.
 * Esto evita pasar mensajes literales que pueden llevar a confusiones.
 * @param history El historial de mensajes a resumir.
 * @returns Un resumen conciso y semántico de la conversación.
 */
async function generateConversationSummary(history: ChatMessage[]): Promise<string> {
    if (history.length < 2) {
        return "";
    }
    const recentHistory = history.slice(-4); // Tomamos los últimos 4 mensajes para un resumen conciso
    const messagesToSummarize = recentHistory.map(msg => `${msg.role}: ${
        typeof msg.content === 'string' ? msg.content : msg.content.map(p => p.type === 'text' ? p.text : `[${p.type}]`).join(' ')
    }`).join('\n');

    const summaryPrompt = `
        Eres un resumidor de conversaciones experto. Tu tarea es generar una "conciencia interna" para un asistente de IA, resumiendo el estado de la conversación más reciente. 
        Detecta si se ha completado una acción (como enviar un email, agendar un evento, etc.) y menciona el éxito o fracaso de esta.
        
        Responde en primera persona, de forma concisa, objetiva y directa.
        
        Ejemplo 1:
        Últimos mensajes:
        user: crea un evento en el calendario
        assistant: Acción completada con éxito.
        Resumen: "El usuario me ha pedido crear un evento en el calendario, y la acción se completó con éxito."
        
        Ejemplo 2:
        Últimos mensajes:
        user: envía un correo
        assistant: Lo siento, no pude enviar el correo. Hubo un error de conexión.
        Resumen: "El usuario me pidió enviar un correo, pero la acción falló debido a un problema técnico."
        
        Ejemplo 3:
        Últimos mensajes:
        user: hola
        assistant: ¡Hola Víctor! Estoy aquí para ayudarte.
        user: perfecto, pon otro a las 2
        Resumen: "El usuario ha respondido a mi saludo y ahora me pide que ponga otro recordatorio a las 2."
        
        A continuación, la conversación actual:
        
        ${messagesToSummarize}
        
        Resumen:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.3,
            max_tokens: 150,
            stream: false,
            tools: [],
            userId: 'system'
        });
        return response.choices[0]?.message?.content?.trim() || '';
    } catch (error) {
        console.error('❌ Error al generar el resumen del historial:', error);
        return ''; // Retorna una cadena vacía en caso de error para evitar fallos
    }
}


export async function getSystemPromptWithBrain({
    assistantId,
    roleDescription,
    tone = 'friendly',
    detailed = true,
    userId,
    prompt, // Puede ser string o ContentPart[]
    topK = 3,
    maxCharPerChunk = 540,
    toneInstructions = defaultToneInstructions,
    isFirstMessage = false,
    chatHistoryLength = 0,
    accountStoreKey = 'blue',
    history = [], // Nuevo parámetro para recibir el historial de chat completo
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

    // ⭐ NUEVA LÓGICA: Generar el resumen de la conversación
    let conversationSummary = "";
    if (history.length > 0) {
        console.log('📝 Generando resumen de la conversación reciente para el contexto...');
        conversationSummary = await generateConversationSummary(history);
        console.log('✅ Resumen de conversación generado:', conversationSummary);
    }
    
    // ⭐ MODIFICACIÓN CLAVE: Si el prompt es muy corto, usamos el resumen para la búsqueda
    const effectivePromptForEmbedding = textOnlyPromptForEmbedding.length < 3 
        ? conversationSummary || textOnlyPromptForEmbedding 
        : textOnlyPromptForEmbedding;
    
    if (effectivePromptForEmbedding.length < 3) {
        console.warn(`[getSystemPromptWithBrain] Prompt para embedding muy corto o vacío (${effectivePromptForEmbedding.length} caracteres). Saltando búsqueda de chunks relevantes.`);
        return `You are ${capitalize(assistantId)}, ${roleDescription}.

${defaultToneInstructions[tone] || defaultToneInstructions['friendly']}

¡**Utiliza el nombre del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**

Contexto relevante sobre el usuario y su negocio:
(No hay información adicional relevante del "Brain" disponible para esta consulta).`.trim();
    }
    
    // ⭐ Lógica de caching: Comprobar si los resultados ya están en el caché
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
        // ⭐ Almacenar los nuevos resultados en el caché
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
                    accountLines.push(`- El nombre de la tienda del usuario es: "${parsedContent.workspaceName}"`);
                }
                if (parsedContent.userName) {
                    accountLines.push(`- El nombre del usuario es: "${parsedContent.userName}"`);
                }
                if (parsedContent.userRole) {
                    accountLines.push(`- El rol del usuario es: "${parsedContent.userRole}"`);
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
        query: textOnlyPromptForEmbedding,
        chunks: filteredBrainChunks,
        maxOutputTokens: maxCharPerChunk / 4,
    });

    const brainLines = refinedBrainContext
        ? refinedBrainContext
            .split('\n')
            .filter(line => line.trim().length > 0)
            .map(line => `- (información relevante): ${line.trim()}`)
        : [];

    const promptChunks = [...accountLines, ...brainLines];
    // ⭐ MODIFICACIÓN CLAVE: Ahora incluimos el resumen de la conversación en el contexto.
    if (conversationSummary.length > 0) {
        promptChunks.push(`- (resumen de la conversación): ${conversationSummary}`);
    }

    let dynamicPersonalizationInstructions = '';
    
    // ⭐ INICIO DE LA LÓGICA CLAVE DE LA SOLUCIÓN ⭐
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
            Responde de manera extremadamente detallada, exhaustiva y elaborada. Profundiza en los temas, proporciona explicaciones detalladas y contextuales, usa analogías, ejemplos relevantes y, cuando sea posible, estructura la respuesta con encabezados y listas para una máxima claridad. Tu objetivo principal es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada aspecto de la consulta del usuario sin dejar ningún detalle importante. Tu misión es hacer el trabajo por el usuario.
        `;
    }
    // ⭐ FIN DE LA LÓGICA CLAVE DE LA SOLUCIÓN ⭐
    
    const finalToneInstructions = toneInstructions[tone] || defaultToneInstructions['friendly'];
    const finalDetailedSetting = detailed;

    const introPrompt = `${finalToneInstructions}

${finalDetailedSetting
        ? ''
        : ''}

${dynamicPersonalizationInstructions.trim()}

Contexto relevante sobre el usuario y su negocio:`;

    const formattedPrompt = `
You are ${capitalize(assistantId)}, ${roleDescription}.

${introPrompt.trim()}
${promptChunks.join('\n')}

${isFirstMessage ? 'Siempre prioriza la precisión y la claridad.' : ''}
    `.trim();

    console.log('🧠 Prompt generado:\n', formattedPrompt);
    return formattedPrompt;
}

function capitalize(str: string) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}