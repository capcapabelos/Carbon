import { askCoreAI } from '@/lib/ai/clients/askCore';

import type { AiIntent, ChatMessage } from '@/lib/ai/types';



interface AttachedFile {

  base64: string;

  name: string;

  type: string;

}



// Definiciones de sobrecarga

// 1. Cuando stream es true, retorna ReadableStream

export async function askBaseAI(input: {

  prompt: string;

  intent: AiIntent;

  systemPrompt: string;

  history: ChatMessage[];

  stream: true;

  file?: AttachedFile;

}): Promise<ReadableStream>;



// 2. Cuando stream es false (o no se especifica), retorna string

export async function askBaseAI(input: {

  prompt: string;

  intent: AiIntent;

  systemPrompt: string;

  history: ChatMessage[];

  stream?: false;

  file?: AttachedFile;

}): Promise<string>;



// Implementación de la función (debe ser compatible con todas las sobrecargas)

export async function askBaseAI({

  prompt,

  intent,

  systemPrompt,

  history = [],

  stream = false,

  file,

}: {

  prompt: string;

  intent: AiIntent;

  systemPrompt: string;

  history: ChatMessage[];

  stream?: boolean;

  file?: AttachedFile;

}) {

  const model = file ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');



  const messages: ChatMessage[] = [

    {

      role: 'system',

      content: systemPrompt,

    },

    ...history,

    {

      role: 'user',

      content: file ? [

        { type: 'text', text: prompt },

        { type: 'image_url', image_url: { url: file.base64 } }

      ] : prompt,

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