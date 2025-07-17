// lib/ai/clients/askSofia.ts
import { askCoreAI } from '@/lib/ai/clients/askCore'; // Assumed to be the correct core AI client
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools'; // Import the Tool type

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.
Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.
Be clear, efficient, ecommerce-focused, and multilingual.
`;

export async function askSofia(
  prompt: string,
  intent: AiIntent,
  userId: string, 
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[] // <--- THIS IS THE CRITICAL ADDITION (7th argument)
): Promise<ReadableStream> {
  if (!userId) {
    throw new Error("User ID is required for Sofia operations.");
  }

  // Prepare messages for askCoreAI, ensuring the correct format (ContentPart[])
  const messagesForCoreAI: ChatMessage[] = [
    { role: 'system', content: [{ type: 'text', text: systemPrompt }] },
    ...history.map(msg => ({
      role: msg.role,
      // Ensure content is an array of ContentPart
      content: Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: msg.content as string }]
    })),
    { role: 'user', content: [{ type: 'text', text: prompt }] }
  ];

  // Call askCoreAI with the prepared messages and the filtered tools
  return await askCoreAI({
    messages: messagesForCoreAI, 
    model: 'gpt-4o', // Ensure this is the LLM model you want Sofia to use
    max_tokens: 2000, // Adjust this value as needed for longer responses or contexts
    stream: true,
    files,
    tools: tools, // <--- PASS THE 'TOOLS' PARAMETER TO askCoreAI!
    userId, 
  });
}