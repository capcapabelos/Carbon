import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function POST(req: NextRequest) {
    const { textToSummarize } = await req.json();

    if (!textToSummarize) {
        return NextResponse.json({ error: 'Falta el texto para procesar.' }, { status: 400 });
    }

    // ⭐ Prompt modificado para usar el idioma de entrada
    const summaryPrompt = `
        The following is a response that a virtual assistant just gave. Your sole task is to describe your action literally and in the first person, using the SAME language as the assistant's response.

        The description must start with one of the following phrases, translated to the corresponding language:
        - "Acabo de decir..." / "I just said..." / "Я только что сказал..."
        - "He dicho..." / "I said..." / "Я сказал..."
        - "He preguntado..." / "I asked..." / "Я спросил..."

        Example format (language must match the response):
        If the response is: "Hello!", the description should be: "I said Hello!".
        If the response is: "¡Hola! ¿En qué puedo ayudarte hoy?", the description should be: "Acabo de preguntarle al usuario en qué puedo ayudarle hoy.".
        If the response is: "Here is the report", the description should be: "I provided the report.".

        Assistant's Response: "${textToSummarize}"
        
        Action Description:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.2, // Mantener la temperatura baja para ser más determinista
            max_tokens: 50, 
        });

        const summary = response.choices[0]?.message?.content?.trim() || 'Could not generate action description.';
        
        return NextResponse.json({ summary });
    } catch (error) {
        console.error('Error al generar la descripción de la acción:', error);
        return NextResponse.json({ summary: '' }, { status: 500 });
    }
}