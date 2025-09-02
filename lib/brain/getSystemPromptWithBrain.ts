import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import { ContentPart } from '@/lib/ai/types'; // Asegúrate de importar ContentPart

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

const defaultToneInstructions: Record<ToneType, string> = {
  friendly: 'Utiliza un tono cálido y amigable. Responde de manera útil y empática. Solo ofrece o usa herramientas cuando la intención del usuario sea clara y directa para una acción específica. Prioriza la conversación natural y el entendimiento del contexto.',
  professional: 'Use a formal, concise and business-like tone.',
  playful: 'Use light-hearted language, emojis and humor where appropriate.',
  direct: 'Be short, clear and to the point.',
};

export async function getSystemPromptWithBrain({
  assistantId,
  roleDescription,
  tone = 'friendly',
  detailed = true,
  userId,
  prompt, // Puede ser string o ContentPart[]
  topK = 1,
  maxCharPerChunk = 540,
  toneInstructions = defaultToneInstructions,
  isFirstMessage = false,
  chatHistoryLength = 0,
  accountStoreKey = 'blue',
}: {
  assistantId: string;
  roleDescription: string;
  tone?: ToneType;
  detailed?: boolean;
  userId: string;
  prompt: string | ContentPart[]; // Tipo actualizado
  topK?: number;
  maxCharPerChunk?: number;
  toneInstructions?: Record<string, string>;
  isFirstMessage?: boolean;
  chatHistoryLength?: number;
  accountStoreKey?: string;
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

  // ⭐⭐ INICIO DE LA CORRECCIÓN DE LONGITUD DE QUERY ⭐⭐
  const EMBEDDING_MAX_CHARS = 8000; // Un límite seguro para evitar sobrepasar los 8192 tokens.
                                   // Un token es aproximadamente 4 caracteres para inglés.
                                   // 8192 tokens * 4 chars/token = 32768 caracteres.
                                   // 8000 caracteres es un límite muy seguro.

  if (textOnlyPromptForEmbedding.length > EMBEDDING_MAX_CHARS) {
    console.warn(`⚠️ La consulta para el embedding es demasiado larga (${textOnlyPromptForEmbedding.length} chars). Se truncará a ${EMBEDDING_MAX_CHARS} caracteres.`);
    textOnlyPromptForEmbedding = textOnlyPromptForEmbedding.substring(0, EMBEDDING_MAX_CHARS);
  }

  if (textOnlyPromptForEmbedding.length < 3) {
      console.warn(`[getSystemPromptWithBrain] Prompt para embedding muy corto o vacío (${textOnlyPromptForEmbedding.length} caracteres). Saltando búsqueda de chunks relevantes.`);
      // Si la query es demasiado corta o vacía después de filtrar y truncar, no es útil para embeddings.
      return `You are ${capitalize(assistantId)}, ${roleDescription}.

${defaultToneInstructions[tone] || defaultToneInstructions['friendly']}

${(chatHistoryLength === 0) ? '¡**Utiliza el nombre del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**' : 'Mantén el enfoque en la consulta actual y proporciona respuestas útiles y bien estructuradas. Tu tienes que hacer el trabajo. Sé **exhaustivo y detallista**, Sé ambicioso, tu objetivo es que el negocio del usurio prospere.'}

Contexto relevante sobre el usuario y su negocio:
(No hay información adicional relevante del "Brain" disponible para esta consulta).`.trim();
  }
  // ⭐⭐ FIN DE LA CORRECCIÓN DE LONGITUD DE QUERY ⭐⭐


  const { chunks: brainChunks, queryEmbedding } = await searchRelevantChunks({
    userId,
    assistantId,
    query: textOnlyPromptForEmbedding, // Usamos el texto filtrado y truncado aquí
    topK,
  });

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
    query: textOnlyPromptForEmbedding, // Usamos el texto filtrado y truncado aquí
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

  let dynamicPersonalizationInstructions = '';
  if (chatHistoryLength === 0) {
      dynamicPersonalizationInstructions = `
      ¡**Utiliza el nombre del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**
      `;
  } else {
      dynamicPersonalizationInstructions = `
      Responde siempre de forma **muy detallada, exhaustiva y elaborada**. Profundiza en los temas, proporciona explicaciones detalladas, usa analogías, ejemplos y, cuando sea posible, estructura la respuesta con encabezados y listas para mayor claridad. Tu objetivo es ser una fuente de información completa para el usuario.
      `;
  }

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
