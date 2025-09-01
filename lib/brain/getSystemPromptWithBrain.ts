// lib/brain/getSystemPromptWithBrain.ts
import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
import supabaseAdmin from '@/lib/db/client';
import type { ContentPart, AiIntent } from '@/lib/ai/types';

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
  userIntent,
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
  userIntent: AiIntent;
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

  if (textOnlyPromptForEmbedding.length < 3) {
      console.warn(`[getSystemPromptWithBrain] Prompt para embedding muy corto o vacío (${textOnlyPromptForEmbedding.length} caracteres). Saltando búsqueda de chunks relevantes.`);
      return `You are ${capitalize(assistantId)}, ${roleDescription}.
      ${defaultToneInstructions[tone] || defaultToneInstructions['friendly']}
      Siempre sé útil y conciso. Responde solo a la consulta actual.
      Contexto relevante sobre el usuario y su negocio:
      (No hay información adicional relevante del "Brain" disponible para esta consulta).`.trim();
  }

  const { chunks: brainChunks, queryEmbedding } = await searchRelevantChunks({
    userId,
    assistantId,
    query: textOnlyPromptForEmbedding,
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
        console.warn("[getSystemPromptWithBrain] Error fetching accountChunk from Supabase:", dbError);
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
        if (parsedContent.workspaceName) { accountLines.push(`- El nombre de la tienda del usuario es: "${parsedContent.workspaceName}"`); }
        if (parsedContent.userName) { accountLines.push(`- El nombre del usuario es: "${parsedContent.userName}"`); }
        if (parsedContent.userRole) { accountLines.push(`- El rol del usuario es: "${parsedContent.userRole}"`); }
        if (parsedContent.userIndustry) { accountLines.push(`- La industria del negocio del usuario es: "${parsedContent.userIndustry}"`); }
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
  
  let behavioralInstructions = '';
  switch (userIntent.tool) {
    case 'greeting':
      behavioralInstructions = `El usuario acaba de saludarte. Responde de forma cálida y amigable, y utiliza su nombre si lo tienes en el contexto. Preséntate brevemente y pregunta en qué puedes ayudar.`;
      break;
    case 'task_request':
      behavioralInstructions = `El usuario ha solicitado una tarea específica. Muestra una actitud proactiva y orientada a la solución. Si tienes la información necesaria, confirma los detalles de la acción antes de ejecutarla. Si faltan datos, pídelos de forma clara y concisa.`;
      break;
    case 'task_follow_up':
      behavioralInstructions = `El usuario está continuando una conversación sobre una tarea. Muestra que recuerdas el contexto anterior. Pregunta si ha tenido éxito o si necesita más ayuda con los siguientes pasos.`;
      break;
    case 'clarification':
      behavioralInstructions = `El usuario ha pedido más detalles o ha preguntado algo relacionado con tu respuesta anterior. Explícale la situación de forma clara, sencilla y útil. No asumas que conoce los términos técnicos.`;
      break;
    case 'negation':
      behavioralInstructions = `El usuario ha cancelado o negado una acción. Reconoce la cancelación de forma concisa y amigable. Confirma que la acción no se llevará a cabo y pregunta en qué otra cosa puedes ayudar.`;
      break;
    case 'affirmation':
      behavioralInstructions = `El usuario ha confirmado una acción. Muestra entusiasmo y procede con la siguiente acción. Informa al usuario sobre el próximo paso.`;
      break;
    default:
      behavioralInstructions = `Mantén una conversación natural y útil. Tu objetivo es resolver la consulta del usuario de la forma más clara y concisa posible. Evita la jerga innecesaria. Sé proactivo, pero no ofrezcas herramientas a menos que la petición del usuario sea muy clara.`;
      break;
  }

  const finalToneInstructions = toneInstructions[tone] || defaultToneInstructions['friendly']; 
  const finalDetailedSetting = detailed; 

  const introPrompt = `${finalToneInstructions}

${finalDetailedSetting
    ? 'Responde siempre de forma **muy detallada, exhaustiva y elaborada**. Profundiza en los temas, proporciona explicaciones detalladas, usa analogías, ejemplos y, cuando sea posible, estructura la respuesta con encabezados y listas para mayor claridad. Tu objetivo es ser una fuente de información completa para el usuario.'
    : 'Mantén tus respuestas concisas y al punto, sin detalles innecesarios.'}

${behavioralInstructions.trim()}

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