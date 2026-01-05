import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

export async function POST(req: NextRequest) {
  try {
    const { prompt, history } = await req.json();

    if (!prompt) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });
    }

    /**
     * 🚀 MIGRACIÓN A GEMINI 2.0
     * Usamos 'gemini-2.0-flash' para una respuesta instantánea y multimodal.
     */
    const model = genAI.getGenerativeModel({ 
      model: "gemini-2.0-flash", 
      systemInstruction: "Eres Ciro, un asistente de IA avanzado. Proporcionas respuestas largas, detalladas y profundamente razonadas. Responde siempre en el idioma que hable el usuario."
    });

    const formattedHistory = history.map((msg: any) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    }));

    const chat = model.startChat({
      history: formattedHistory,
      generationConfig: {
        maxOutputTokens: 4000,
        temperature: 0.7,
      },
    });

    const result = await chat.sendMessageStream(prompt);

    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        try {
          for await (const chunk of result.stream) {
            const text = chunk.text();
            if (text) {
              controller.enqueue(encoder.encode(text));
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache',
      },
    });

  } catch (error: any) {
    console.error('❌ Error en API Chat:', error);
    // Devolvemos el mensaje de error específico para depuración
    return NextResponse.json({ 
      error: 'Error en el modelo Gemini 2.0', 
      details: error.message 
    }, { status: 500 });
  }
}