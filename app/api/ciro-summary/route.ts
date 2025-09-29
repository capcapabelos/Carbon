import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function POST(req: NextRequest) {
  try {
    const { prompt } = await req.json();

    if (!prompt) {
      return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
    }

    const summaryPrompt = `
     You are a conversation title creator. Your task is to generate a short title, no more than five words, that captures the main topic or keywords of the conversation. The title must be easily recognizable to the user. Do not add any preambles.

Example 1: "I want to sell my products on my web store. How can I optimize the user experience to maximize sales?"
Title: "E-commerce sales optimization"

Example 2: "I want to know the difference between an 'array' and an 'object' in JavaScript. Could you give me examples of their usage?"
Title: "JavaScript arrays and objects"
**CRITICAL LANGUAGE RULE: Your response MUST be in the language of the prompt you receive.**
Conversation: "${prompt}"
Title:
    `;

    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo', // Usamos un modelo más rápido y económico
      messages: [{ role: 'user', content: summaryPrompt }],
      temperature: 0.3,
      max_tokens: 30, // Un número bajo para forzar la concisión
    });

    const summary = response.choices[0]?.message?.content?.trim() || 'Conversación sin título';
    
    return NextResponse.json({ summary });
  } catch (error) {
    console.error('❌ Error en el endpoint de resumen:', error);
    return NextResponse.json({ error: 'Error al generar el resumen' }, { status: 500 });
  }
}