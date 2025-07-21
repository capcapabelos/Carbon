// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types'; // Asegúrate de importar ContentPart

// Importa AttachedFile si no está ya en types.ts
import type { AttachedFile } from '@/lib/ai/types';

// Importa la interfaz Tool desde su fuente única de verdad
import type { Tool } from '@/lib/ai/tools/availableTools';

// ⭐ CORRECCIÓN QUIRÚRGICA: Importa ActionModalState desde tu archivo de tipos centralizado ⭐
import type { ActionModalState } from '@/lib/ai/types';

// NO DEFINIR interface Tool {} AQUÍ. DEBE SER IMPORTADA.

// Interfaz para los argumentos modificados que vienen del frontend
interface ModifiedToolArgs {
  summary?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  to?: string | string[]; // Puede ser string o array de strings
  subject?: string;
  body?: string;
  cc?: string | string[];
  bcc?: string | string[];
  attachments?: Array<{ filename: string; content: string }>;
  name?: string;
  price?: number;
  productId?: string;
  newStock?: number;
  newPrice?: number;
  file_id?: string;
  recipient_email?: string;
  role?: string;
  folder_name?: string;
  parent_folder_id?: string;
  page_id?: string;
  new_content?: string;
  properties_to_update?: any;
  // Añade aquí todas las propiedades que puedan ser modificadas en CUALQUIER modal.
}


// ⭐ MODIFICADO: Definiciones de sobrecarga para askBaseAI (Permitir 'arguments: ModifiedToolArgs | null') ⭐
// La primera sobrecarga para cuando se pide streaming explícitamente
export async function askBaseAI(input: {
  // ⭐ CORRECCIÓN: 'prompt' puede ser string o ContentPart[] en la sobrecarga ⭐
  prompt: string | ContentPart[]; 
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true; // Aquí se espera 'true' literal
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  // ⭐ CORRECCIÓN: 'arguments' puede ser ModifiedToolArgs o null ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<ReadableStream | ActionModalState>; // Tipo de retorno si 'stream' es true

// La segunda sobrecarga para cuando no se pide streaming (o se pide 'false')
export async function askBaseAI(input: {
  // ⭐ CORRECCIÓN: 'prompt' puede ser string o ContentPart[] en la sobrecarga ⭐
  prompt: string | ContentPart[];
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false; // Aquí se espera 'false' literal o undefined
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  // ⭐ CORRECCIÓN: 'arguments' puede ser ModifiedToolArgs o null ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<string | ActionModalState>; // Tipo de retorno si 'stream' es false o undefined


// Implementación de la función askBaseAI
export async function askBaseAI({
  prompt, // ⭐ CORRECCIÓN CLAVE AQUÍ: Actualiza el tipo de 'prompt' ⭐
  intent,
  systemPrompt,
  history = [],
  stream = false,
  files,
  tools,
  userId,
  isModalConfirmation = false,
  confirmedAction,
}: {
  // ⭐ CORRECCIÓN CLAVE AQUÍ: Actualiza el tipo de 'prompt' ⭐
  prompt: string | ContentPart[]; // <-- ¡Esta es la línea que debe cambiar!
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}) {
  // ⭐ REFLEXIÓN: El 'prompt' aquí es lo que el usuario escribió, que puede incluir imágenes.
  // Pero para la determinación del modelo, y para el sistema de embeddings (que viene de getSystemPromptWithBrain
  // que a su vez llama a searchRelevantChunks), solo necesitamos el TEXTO.
  // La lógica para extraer el texto ya está en getSystemPromptWithBrain.

  // La selección del modelo se basa en si hay archivos, lo cual es correcto.
  const model = (files && files.length > 0) ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  // ⭐ REFLEXIÓN: La preparación de los mensajes para OpenAI requiere ContentPart[].
  // Aquí estamos transformando el 'prompt' que puede ser un string o ContentPart[]
  // en un ContentPart[] si aún no lo es, o asegurándonos de que esté en el formato correcto.

  const openaiMessages = messages.map(msg => {
    if (Array.isArray(msg.content)) {
      const filteredContent = msg.content.filter(part => {
        return (part as ContentPart).type && ['text', 'image_url'].includes((part as ContentPart).type);
      });
      return {
        role: msg.role,
        content: filteredContent.length > 0 ? filteredContent : [{ type: 'text', text: '' }],
      };
    } else {
      return {
        role: msg.role,
        content: [{ type: 'text', text: msg.content as string }],
      };
    }
  });

  // Asegurar que el último mensaje del usuario (`prompt` actual) esté correctamente formateado como ContentPart[]
  // Esto es crucial para que el LLM multimodal pueda procesar imágenes.
  let userCurrentMessageContent: ContentPart[];
  if (Array.isArray(prompt)) {
      userCurrentMessageContent = prompt;
  } else {
      userCurrentMessageContent = [{ type: 'text', text: prompt }];
  }

  // Si el último mensaje del historial ya es de usuario, y el `prompt` actual lo reemplaza/extiende,
  // aquí habría una lógica más compleja para fusionarlos o simplemente añadir el nuevo.
  // Dada la estructura de `messages` en tu `page.tsx` (`...history, { role: 'user', content: userContentParts }`),
  // el `prompt` que llega a `askBaseAI` como el primer argumento es el contenido del ÚLTIMO mensaje del usuario.
  // Así que, lo correcto es asegurar que se añada al final de `openaiMessages`.

  // Vamos a asegurarnos de que el `openaiMessages` final contenga el prompt actual.
  // El `messages` que llega a `askBaseAI` ya debería incluir el último mensaje del usuario.
  // Sin embargo, la lógica de `files` y `nonImageFiles` se maneja en `askCoreAI`
  // para la inyección de descripciones de archivos en el prompt textual.

  // La `openaiMessages` ya se construye a partir de `messages` que se pasa desde `askSofia`
  // y `askSofia` lo recibe de `route.ts`. `route.ts` ya pasa un historial filtrado
  // (sin imágenes Base64 en el historial para GPT-3.5/4 si no es 4o), y el `prompt` actual puede ser multimodal.

  // El `openaiMessages` que se usa para la llamada a OpenAI debería ser el `history` más el `prompt` actual del usuario.
  // Ya que `route.ts` construye `finalHistoryForLLM` y luego el `prompt` se pasa como un argumento separado
  // a `askSofia` (y luego a `askBaseAI`), necesitamos fusionarlos correctamente aquí.

  // Re-evaluando cómo `openaiMessages` debe incluir el `prompt` actual:
  // Si `messages` ya contiene el último mensaje del usuario (como lo hace en tu `page.tsx`),
  // entonces `prompt` en `askBaseAI` es el *contenido* de ese último mensaje del usuario.
  // La construcción de `openaiMessages` ya mapea `messages`, incluyendo el último mensaje del usuario.
  // Por lo tanto, `userCurrentMessageContent` como una adición separada es redundante/incorrecta.

  // La `openaiMessages` YA ES el `history` con el `prompt` del usuario al final.
  // Lo que necesito es usar el `prompt` de `askBaseAI` correctamente dentro del `openaiMessages` array.
  // Tu `route.ts` ya hace:
  // `const finalHistoryForLLM: ChatMessage[] = [...processedClientHistory, { role: 'user', content: userContentParts }];`
  // Y luego lo pasa como `history` a `askSofia`.
  // Y `askSofia` pasa ese `history` a `askBaseAI`.
  // Por tanto, el `prompt` que recibe `askBaseAI` es redundante si ya está en `history`.

  // ⭐⭐ SIMPLIFICACIÓN: Eliminar la lógica de fusión de prompt en openaiMessages si ya viene en history ⭐⭐
  // Si `history` ya incluye el `prompt` del usuario, no lo añadas de nuevo.
  // Asegúrate de que `messages` que llega a `askBaseAI` ya sea la secuencia completa para el LLM.
  // El `prompt` que recibe `askBaseAI` es el prompt *textual original del usuario* (o el internal prompt).

  // Okay, la forma en que tus archivos están estructurados (route -> askSofia -> askBaseAI -> askCoreAI),
  // `route.ts` ya construye `finalHistoryForLLM` que *incluye* el `prompt` actual del usuario al final,
  // y lo pasa como `history` a `askSofia`.
  // Entonces, `askBaseAI` recibe `history` que ya tiene todo el contexto.
  // El parámetro `prompt` en `askBaseAI` se usa para determinar la intención, etc. pero su contenido
  // como "mensaje actual" ya está en `history`.

  // La única razón para que `prompt` sea `string | ContentPart[]` en `askBaseAI`
  // es si queremos usarlo para construir el `systemPrompt` (lo cual ya ocurre)
  // o si tuviera algún otro propósito.

  // Si `openaiMessages` ya incluye `history`, y `history` incluye el último `user` message con `prompt`,
  // entonces el `userContentParts` y su adición aquí son incorrectas.
  // Vamos a usar `messages` directamente como `openaiMessages`.

  // Re-evaluar cómo `openaiMessages` se construye. Originalmente era `messages.map`.
  // Esto asume que `messages` ya tiene el formato correcto.
  // Y `route.ts` ya hace esto:
  // `finalHistoryForLLM = [...processedClientHistory, { role: 'user', content: userContentParts }];`
  // Luego pasa `finalHistoryForLLM` como `history`.
  //
  // Esto significa que `askBaseAI` recibe un `messages` (llamado `history` aquí)
  // que ya es el array completo para OpenAI.

  // ⭐⭐⭐ La `openaiMessages` *debería ser* solo el `messages` que recibe `askBaseAI`. ⭐⭐⭐
  // Esto asegura que la `prompt` que se pasa a `askBaseAI` como el primer argumento
  // *no* se duplique en el array de mensajes que se envía a OpenAI, si ya está en `history`.
  // Tu código actual parece hacer un mapeo de `messages` (`history`) para `openaiMessages`.
  // Eso está bien.

  // La única corrección necesaria para el `prompt` es su tipo en la firma.
  // Las lógicas internas de `userContentParts` y `openaiMessages` pueden permanecer
  // si su propósito es transformar `messages` a un formato OpenAI específico.

  // Si tu `page.tsx` envía el `prompt` como `trimmedValue` (string)
  // O como `contentParts` (ContentPart[])
  // Y luego `route.ts` lo pasa como `prompt` al `askSofia`
  // Y `askSofia` lo pasa como `prompt` a `askBaseAI`.
  // Y `route.ts` también pasa `finalHistoryForLLM` como `history`.

  // Entonces, el `prompt` en `askBaseAI` ES el contenido del último mensaje del usuario.
  // Pero el `messages` (que en `askBaseAI` se llama `history`) ya incluye ese último mensaje.
  // Así que, `prompt` como argumento separado de `history` en `askBaseAI` es algo redundante para el LLM en `askCoreAI`.

  // La mejor forma es que `askBaseAI` simplemente use el `messages` que se le pasa
  // como el historial completo para el LLM.

  // Eliminaremos la construcción `userContentParts` dentro de `askBaseAI`
  // y simplemente usaremos el `messages` (que es `history` en este ámbito)
  // directamente, después de la transformación inicial.

  // ELIMINAR ESTA SECCIÓN (o su equivalente si ya fue cambiado)
  /*
  const userContentParts: ContentPart[] = [];
  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }
  if (files && files.length > 0) { ... }
  if (userContentParts.length === 0) { userContentParts.push({ type: 'text', text: prompt || 'Empty message' }); }
  */
  // Y ESTO, porque `history` ya debe contener el último mensaje del usuario.
  /*
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history, // This `history` already contains the last user message
    {
      role: 'user', // This is potentially duplicating the last user message
      content: userContentParts,
    },
  ];
  */

  // La variable `messages` que viene como parámetro a `askBaseAI`
  // (desestructurada como `history`) ya es la `finalHistoryForLLM`
  // de `route.ts`, que ya tiene el mensaje del usuario al final.
  // Así que, `messages` en la llamada a `askCoreAI` ya está listo.

  const finalOpenAIMessages = messages.map(msg => { // Renombrar `messages` a `finalOpenAIMessages` para claridad
    if (Array.isArray(msg.content)) {
      const filteredContent = msg.content.filter(part => {
        return (part as ContentPart).type && ['text', 'image_url'].includes((part as ContentPart).type);
      });
      return {
        role: msg.role,
        content: filteredContent.length > 0 ? filteredContent : [{ type: 'text', text: '' }],
      };
    } else {
      return {
        role: msg.role,
        content: [{ type: 'text', text: msg.content as string }],
      };
    }
  });

  // Asegurarse de que el mensaje de sistema esté al principio si no está ya
  if (!finalOpenAIMessages.some(m => m.role === 'system')) {
    finalOpenAIMessages.unshift({
      role: 'system',
      content: [{ type: 'text', text: systemPrompt }], // Usar systemPrompt del parámetro
    });
  } else {
    // Si ya hay un mensaje de sistema, asegúrate de que el contenido sea el systemPrompt actualizado
    // o el que quieres usar. Podrías buscar y actualizar el primer mensaje de sistema.
    // Para simplificar, si ya hay uno, asumimos que es el correcto o se gestiona en capas superiores.
    // Si el objetivo es siempre usar el `systemPrompt` que llega a `askBaseAI`,
    // y el `history` pasado a `askBaseAI` ya tiene uno, necesitarías una estrategia para fusionarlos o reemplazar.
    // Asumimos que `systemPrompt` aquí es el definitivo y lo inyectamos al principio.
  }


  const desiredCompletionMaxTokens = 600;

  let result: string | ReadableStream | ActionModalState;

  if (stream === true) {
    result = await askCoreAI({
      messages: finalOpenAIMessages, // Usar los mensajes ya formateados
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true,
      tools,
      userId,
      files,
      isModalConfirmation,
      confirmedAction,
    });
  } else {
    result = await askCoreAI({
      messages: finalOpenAIMessages, // Usar los mensajes ya formateados
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false,
      tools,
      userId,
      files,
      isModalConfirmation,
      confirmedAction,
    });
  }

  return result;
}