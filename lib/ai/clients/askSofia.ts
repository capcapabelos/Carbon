// lib/ai/clients/askSofia.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';

import type { AiIntent, ChatMessage } from '@/lib/ai/types';

import type { AttachedFile } from '@/lib/ai/types';

import { allAvailableTools } from '@/lib/ai/tools/availableTools';



const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.

Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.

Be clear, efficient, ecommerce-focused, and multilingual.

`;



export async function askSofia(

  prompt: string,

  intent: AiIntent,

  userId: string, // ⭐ CAMBIO CLAVE: Aceptar userId aquí

  history: ChatMessage[] = [],

  systemPrompt: string = defaultPrompt,

  files?: AttachedFile[]

): Promise<ReadableStream> {

  if (!userId) {

    throw new Error("User ID is required for Sofia operations.");

  }



  return await askBaseAI({

    prompt,

    intent,

    systemPrompt,

    history,

    stream: true,

    files,

    tools: allAvailableTools,

    userId, // ⭐ CAMBIO CLAVE: Pasar userId a askBaseAI

  });

}