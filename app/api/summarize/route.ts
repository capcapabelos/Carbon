import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from "@google/generative-ai";

// Inicialización fuera del handler para optimizar Cold Starts
const apiKey = process.env.GEMINI_API_KEY;
// ✅ MIGRACIÓN: El SDK por defecto usará la versión v1 estable si no se especifica otra
const genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;

export async function POST(req: NextRequest) {
    // 1. Verificación de la API KEY
    if (!genAI) {
        console.error("❌ Configuración de API KEY ausente.");
        return NextResponse.json({ error: 'Configuración del servidor incompleta.' }, { status: 500 });
    }

    try {
        const body = await req.json();
        const { textToSummarize } = body;

        // 2. Validación de entrada
        if (!textToSummarize || typeof textToSummarize !== 'string') {
            return NextResponse.json({ error: 'Se requiere un texto válido para procesar.' }, { status: 400 });
        }

        // 3. Prompt Optimizado para Gemini 2.0
        const summaryPrompt = `
            Task: Describe the following assistant response literally and in the first person.
            Constraint: Use the SAME language as the response provided.
            Required Starting Phrases (translated): "I just said...", "I said...", or "I asked...".

            Response to process: "${textToSummarize}"

            Action Description (direct output only):
        `;

        /**
         * 4. Configuración del modelo
         * ✅ MIGRACIÓN CRÍTICA: Cambiamos "gemini-1.5-flash" por "gemini-2.0-flash"
         * Esto elimina el error 404 reportado en tus logs de diciembre de 2025.
         */
        const model = genAI.getGenerativeModel({ 
            model: "gemini-2.0-flash", 
            generationConfig: {
                temperature: 0.1, // Baja para evitar alucinaciones en el resumen literal
                maxOutputTokens: 200, // Margen suficiente para respuestas elaboradas
                topP: 0.8,
                topK: 40,
            }
        });

        // 5. Generación de contenido
        const result = await model.generateContent(summaryPrompt);
        const response = result.response;
        const summary = response.text().trim();

        if (!summary) {
            throw new Error('Empty response from Gemini');
        }
        
        return NextResponse.json({ summary });

    } catch (error: any) {
        console.error('❌ Error en el proceso de Gemini (Summarize):', error.message);
        
        // Manejo específico del error 404 que tenías
        if (error.message?.includes('404')) {
            return NextResponse.json({ 
                error: 'Modelo no encontrado. Asegúrate de usar gemini-2.0-flash.' 
            }, { status: 404 });
        }

        // Manejo de cuota
        if (error.message?.includes('429')) {
            return NextResponse.json({ error: 'Límite de cuota excedido.' }, { status: 429 });
        }

        return NextResponse.json({ 
            summary: 'Lo siento, no pude procesar la descripción de la acción.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined 
        }, { status: 500 });
    }
}