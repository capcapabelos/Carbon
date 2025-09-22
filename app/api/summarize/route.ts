import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function POST(req: NextRequest) {
    const { textToSummarize } = await req.json();

    if (!textToSummarize) {
        return NextResponse.json({ error: 'Falta el texto para procesar.' }, { status: 400 });
    }

    const summaryPrompt = `
        La siguiente es una respuesta que un asistente virtual acaba de dar. Tu única tarea es describir tu acción de forma literal y en primera persona.

        La descripción debe empezar con una de las siguientes frases:
        - "Acabo de decir..."
        - "He dicho..."
        - "He preguntado..."

        Ejemplo de formato:
        Si la respuesta es: "¡Hola!", la descripción debe ser: "He dicho ¡Hola!".
        Si la respuesta es: "¡Hola! ¿En qué puedo ayudarte hoy?", la descripción debe ser: "Acabo de preguntarle al usuario en qué puedo ayudarle hoy.".
        Si la respuesta es: "Aquí tienes el informe", la descripción debe ser: "He proporcionado el informe.".

        Respuesta del asistente: "${textToSummarize}"
        
        Descripción de mi acción:
    `;

    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [{ role: 'user', content: summaryPrompt }],
            temperature: 0.2, // Mantener la temperatura baja para ser más determinista
            max_tokens: 50, 
        });

        const summary = response.choices[0]?.message?.content?.trim() || 'No se pudo generar la descripción de la acción.';
        
        return NextResponse.json({ summary });
    } catch (error) {
        console.error('Error al generar la descripción de la acción:', error);
        return NextResponse.json({ summary: '' }, { status: 500 });
    }
}