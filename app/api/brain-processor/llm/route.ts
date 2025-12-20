import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';

const openai = new OpenAI();

export async function POST(req: NextRequest) {
    try {
        const { question, answer } = await req.json();

        if (!question || !answer) {
            return NextResponse.json({ success: false, error: 'Question and answer are required' }, { status: 400 });
        }

        const prompt = `Crea un resumen en tercera persona de la siguiente pregunta y respuesta. Extrae los puntos clave y reformúlalo en un texto narrativo, interpretando la información para formar un bloque de conocimiento coherente.

Pares de ejemplo:
Pregunta: ¿Cuál es tu público objetivo y cómo segmentas el marketing?
Respuesta: Son jóvenes de 25-35 años, interesados en diseño y sostenibilidad. Segmentamos con datos de compra y navegación, haciendo anuncios personalizados en Instagram y TikTok.
Salida deseada: El usuario indica que su público objetivo son jóvenes de 25-35 años, interesados en diseño y sostenibilidad. También menciona que segmenta su marketing usando datos de compra y navegación para crear anuncios personalizados en Instagram y TikTok.

Pregunta: ${question}
Respuesta: ${answer}
Salida deseada:`;

        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 500,
            temperature: 0.3,
        });

        const processedContent = response.choices[0].message.content?.trim() || null;

        if (!processedContent) {
            return NextResponse.json({ success: false, error: 'Failed to process content with LLM' }, { status: 500 });
        }

        return NextResponse.json({ success: true, processedContent });

    } catch (error) {
        console.error('❌ Error en el endpoint de procesamiento del LLM:', error);
        return NextResponse.json({ success: false, error: 'Failed to process the content.' }, { status: 500 });
    }
}