import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types'; // Asegúrate de importar ContentPart

// Interfaz para los archivos adjuntos (igual a la que ya tenías)
interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

// Definiciones de sobrecarga (actualizadas para aceptar 'files' en plural)
// 1. Cuando stream es true, retorna ReadableStream
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
  files?: AttachedFile[]; // CAMBIO: Ahora es un array opcional
}): Promise<ReadableStream>;

// 2. Cuando stream es false (o no se especifica), retorna string
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
  files?: AttachedFile[]; // CAMBIO: Ahora es un array opcional
}): Promise<string>;

// Implementación de la función (debe ser compatible con todas las sobrecargas)
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  files, // CAMBIO: Recibimos 'files' en plural
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[]; // CAMBIO: Definición en la implementación
}) {
  // ⭐ CAMBIO CLAVE: Usa 'gpt-4o' si hay archivos, de lo contrario, tu lógica de modelo existente
  const model = (files && files.length > 0) ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  const userContentParts: ContentPart[] = [];

  // 1. Añadir el prompt de texto si existe
  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }

  // 2. Añadir las imágenes adjuntas (si existen)
  if (files && files.length > 0) {
    for (const file of files) {
      if (file.type.startsWith('image/') && file.base64) {
        // ⭐ CORRECCIÓN CLAVE: Asegúrate de que la URL de la imagen Base64 incluye el prefijo completo
        const imageUrl = file.base64.startsWith('data:') ? file.base64 : `data:${file.type};base64,${file.base64}`;
        
        userContentParts.push({
          type: 'image_url',
          image_url: { url: imageUrl }
        });
      }
      // Puedes añadir lógica para otros tipos de archivos si los quieres procesar con el LLM
      // Por ahora, solo se añadirán al mensaje si tienen texto asociado, no como parte multimodal directa.
    }
  }

  // Si no hay prompt ni archivos, esto podría ser un problema, pero tu router ya lo maneja.
  // Aquí, nos aseguramos de que haya al menos una parte de texto si no hay nada más,
  // para evitar enviar un 'content' vacío, aunque el router debería prevenirlo.
  if (userContentParts.length === 0) {
      userContentParts.push({ type: 'text', text: prompt || 'Empty message' });
  }


  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history,
    {
      role: 'user',
      // ⭐ CAMBIO: El 'content' del mensaje de usuario ahora siempre será el array de partes
      content: userContentParts,
    },
  ];

  const desiredCompletionMaxTokens = 600;

  // The key change is here: conditionally calling askCoreAI based on the 'stream' value
  if (stream) {
    const result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true, // Here, 'stream' is explicitly 'true'
    });
    return result;
  } else {
    const result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false, // Here, 'stream' is explicitly 'false'
    });
    return result;
  }
}