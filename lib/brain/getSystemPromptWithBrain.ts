// lib/brain/getSystemPromptWithBrain.ts
import { searchRelevantChunks } from './searchRelevantChunks';
import { refineContext } from './refineContext';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

type ToneType = 'friendly' | 'professional' | 'playful' | 'direct';

const defaultToneInstructions: Record<ToneType, string> = {
  friendly: 'Use a warm, friendly, helpful, and ambitious tone',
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
  prompt,
  topK = 1,
  maxCharPerChunk = 540,
  toneInstructions = defaultToneInstructions,
  isFirstMessage = false, // Se mantiene para compatibilidad, pero la lógica principal ahora usa chatHistoryLength
  chatHistoryLength = 0, // ✅ CLAVE: Longitud del historial de chat (número de mensajes de usuario previos)
  accountStoreKey = 'blue', // Asegúrate de que esta sea la storeKey donde guardas la info de la cuenta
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
  // ✅ DEBUGGING: Verifica el chatHistoryLength que recibe la función
  console.log(`[getSystemPromptWithBrain] Received chatHistoryLength: ${chatHistoryLength}`);

  // Primero, buscamos los chunks más relevantes (ahora pueden ser 1 o 2, o más si ajustas topK)
  const { chunks: brainChunks, queryEmbedding } = await searchRelevantChunks({
    userId,
    assistantId,
    query: prompt,
    topK,
  });

  let accountLines: string[] = []; // Inicializamos vacío
  // --- Lógica para recuperar y procesar la información de la cuenta SOLO si es la primera interacción ---
  if (chatHistoryLength === 0) { // Solo si es el primer mensaje de usuario en la conversación
    let accountDataFromDB = null; // Renombramos para evitar conflicto con la variable original
    try {
      // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin
      const { data, error: dbError } = await supabaseAdmin
        .from('brain_items') // Nombre de tu tabla
        .select('content')
        .eq('user_id', userId)
        .eq('store_key', accountStoreKey)
        .eq('source', 'general-settings') // Filtrar por la fuente correcta
        .order('created_at', { ascending: false })
        .limit(1)
        .single(); // Usar .single() si esperas un solo resultado

      if (dbError && dbError.code !== 'PGRST116') { // PGRST116 es 'No rows found', lo cual es manejable
        console.error("[getSystemPromptWithBrain] Error fetching accountChunk from Supabase:", dbError);
      } else if (data) {
        accountDataFromDB = data; // Almacena los datos si no hay error y hay datos
      }
      console.log("[getSystemPromptWithBrain] accountChunk fetched:", accountDataFromDB);
    } catch (dbError) {
      console.error("[getSystemPromptWithBrain] Error general fetching accountChunk:", dbError);
    }

    // Adaptamos esta línea para usar el formato de Supabase (data directa si usas .single())
    const accountContent: string | null = accountDataFromDB?.content ?? null;
    console.log(`[getSystemPromptWithBrain] accountContent: "${accountContent}"`);

    if (accountContent) { // Si hay contenido de cuenta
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
        // ¡CORRECCIÓN AQUÍ! Faltaba el 'if'
        if (parsedContent.userIndustry) { // <-- Línea 97 corregida
          accountLines.push(`- La industria del negocio del usuario es: "${parsedContent.userIndustry}"`);
        }

      } catch (e) {
        console.error("Error parsing accountContent JSON:", e);
        // Asegúrate de que accountContent no es null antes de slice
        accountLines.push(`- Información de cuenta disponible (formato inesperado): ${accountContent ? accountContent.slice(0, 100) : ''}...`);
      }
    }
  }
  console.log("[getSystemPromptWithBrain] accountLines generated:", accountLines);
  // --- Fin de la lógica condicional de recuperación de información de la cuenta ---


  // Refinar los chunks obtenidos usando gpt-3.5-turbo para extraer solo lo relevante
  const refinedBrainContext = await refineContext({
    query: prompt,
    chunks: brainChunks,
    maxOutputTokens: maxCharPerChunk / 4,
  });

  const brainLines = refinedBrainContext
    ? refinedBrainContext
        .split('\n')
        .filter(line => line.trim().length > 0)
        .map(line => `- (información relevante): ${line.trim()}`)
    : [];

  const promptChunks = [...accountLines, ...brainLines]; // accountLines solo estará aquí si chatHistoryLength era 0

  // ✅ LÓGICA CLAVE: `introPrompt` DINÁMICO SEGÚN LA FASE DE LA CONVERSACIÓN
  let dynamicPersonalizationInstructions = '';
  // `chatHistoryLength === 0` significa el primer mensaje del usuario
  if (chatHistoryLength === 0) { // Si es la PRIMERA interacción del usuario
      dynamicPersonalizationInstructions = `
      ¡**Utiliza la indormacion del usurio para dar tu primera respuesta como saludo cordial y actitud proactiva.**

      
      `;
  } else { // Para cualquier interacción posterior a la primera (chatHistoryLength >= 1)
      // Modificación: Reducimos las instrucciones para las interacciones posteriores
      dynamicPersonalizationInstructions = `
      Mantén el enfoque en la consulta actual y proporciona respuestas útiles y bien estructuradas. Tu tienes que hacer el trabajo. Sé  **conciso y orientado a las soluciones**, Sé ambicioso, tu objetivo es que el negocio del usurio crezca.
      
      `;
  }

  const introPrompt = `${toneInstructions[tone] || toneInstructions.friendly}

${detailed
    ? ''
    : ''}

${dynamicPersonalizationInstructions.trim()}

Contexto relevante sobre el usuario y su negocio:`; // Esta línea se mantiene, pero promptChunks controla el contenido real.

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