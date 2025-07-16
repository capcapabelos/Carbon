// lib/brain/getSystemPromptWithBrain.ts
import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client'; // Necesario para consultar permisos

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

const defaultToneInstructions: Record<ToneType, string> = {
  friendly: 'Use a warm, friendly, helpful, and ambitious tone, Cuando ejecutes una herramienta con éxito, confirma la acción al usuario de forma clara',
  professional: 'Use a formal, concise and business-like tone.',
  playful: 'Use light-hearted language, emojis and humor where appropriate.',
  direct: 'Be short, clear and to the point.',
};

export async function getSystemPromptWithBrain({
  assistantId,
  roleDescription,
  tone = 'friendly',
  detailed = true,
  userId, // userId de Clerk (ej: user_...)
  prompt,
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
  prompt: string;
  topK?: number;
  maxCharPerChunk?: number;
  toneInstructions?: Record<string, string>;
  isFirstMessage?: boolean;
  chatHistoryLength?: number;
  accountStoreKey?: string;
}) {
  console.log(`[getSystemPromptWithBrain] Received chatHistoryLength: ${chatHistoryLength}`);

  // ⭐⭐⭐ NUEVA LÓGICA: Obtener permisos de acceso para este usuario y asistente ⭐⭐⭐
  let restrictedBrainItemIds: string[] = []; // IDs de los ítems restringidos

  try {
    const { data: permissions, error: permissionsError } = await supabaseAdmin
      .from('brain_access_permissions')
      .select('item_id') // Solo necesitamos el ID del item
      .eq('user_id', userId) // Filtrar por el user_id de Clerk
      .eq('assistant_id', assistantId) // Filtrar por el asistente actual
      .eq('allowed', false); // Solo queremos los que están explícitamente restringidos

    if (permissionsError) {
      console.error('Error fetching brain_access_permissions in getSystemPromptWithBrain:', permissionsError);
      // Continuar sin restricciones si hay un error en la DB (para no romper la app)
    } else if (permissions) {
      restrictedBrainItemIds = permissions.map(p => p.item_id);
      console.log(`[getSystemPromptWithBrain] Items restringidos para ${assistantId} y usuario ${userId}:`, restrictedBrainItemIds);
    }
  } catch (err) {
    console.error('Error general fetching brain_access_permissions in getSystemPromptWithBrain:', err);
  }
  // ⭐⭐⭐ FIN NUEVA LÓGICA ⭐⭐⭐


  // Primero, buscamos los chunks más relevantes (ahora pueden ser 1 o 2, o más si ajustas topK)
  const { chunks: brainChunks, queryEmbedding } = await searchRelevantChunks({
    userId,
    assistantId,
    query: prompt,
    topK,
  });

  // ⭐⭐⭐ MODIFICACIÓN CLAVE: Filtrar brainChunks por los permisos ⭐⭐⭐
  const filteredBrainChunks = brainChunks.filter(chunk => {
    // Si el item_id de este chunk está en la lista de restringidos, lo excluimos.
    // Asumimos que chunk.id es el ID del brain_item.
    // Si no está en la lista de restringidos, o la lista está vacía, se permite por defecto.
    return !restrictedBrainItemIds.includes(chunk.document_id);
  });
  console.log(`[getSystemPromptWithBrain] Chunks de Brain encontrados: ${brainChunks.length}. Chunks filtrados por permisos: ${filteredBrainChunks.length}`);


  let accountLines: string[] = [];
  // --- Lógica para recuperar y procesar la información de la cuenta SOLO si es la primera interacción ---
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


  // Refinar los chunks obtenidos usando gpt-3.5-turbo para extraer solo lo relevante
  // ⭐⭐⭐ CAMBIO CLAVE: Usamos filteredBrainChunks en lugar de brainChunks aquí ⭐⭐⭐
  const refinedBrainContext = await refineContext({
    query: prompt,
    chunks: filteredBrainChunks, // PASAMOS SOLO LOS CHUNKS PERMITIDOS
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
      ¡**Utiliza la indormacion del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**
      `;
  } else {
      dynamicPersonalizationInstructions = `
      Mantén el enfoque en la consulta actual y proporciona respuestas útiles y bien estructuradas. Tu tienes que hacer el trabajo. Sé **conciso y orientado a las soluciones**, Sé ambicioso, tu objetivo es que el negocio del usurio crezca.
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