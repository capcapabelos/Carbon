import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function POST(req: NextRequest) {
    try {
        const { prompt, userId, workflow, history } = await req.json();

        if (!workflow) {
            return NextResponse.json({ error: "No workflow data provided" }, { status: 400 });
        }

        console.log(`🚀 [WORKFLOW EXECUTOR]: Procesando "${workflow.title}" para usuario ${userId}`);

        // 1. Configurar Gemini 2.0 Flash
        const model = genAI.getGenerativeModel({ 
            model: "gemini-2.0-flash",
            generationConfig: {
                temperature: 0.2, // Menor temperatura para mayor precisión en ejecución de pasos
                topP: 0.8,
            }
        });

        // 2. Preparar el contexto específico del Workflow
        const workflowStepsContext = workflow.steps.map((s: any, idx: number) => (
            `${idx + 1}. ${s.display_title} (Acción Técnica: ${s.technical_action})`
        )).join('\n');

        const systemInstruction = `
            Eres el motor de ejecución de Ciro. Tu tarea es procesar el siguiente Workflow Estratégico.
            
            DATOS DEL WORKFLOW:
            - Título: ${workflow.title}
            - Análisis previo: ${workflow.reasoning}
            - Pasos a seguir:
            ${workflowStepsContext}

            INSTRUCCIONES:
            1. Analiza el contenido del usuario y los archivos si los hay.
            2. Ejecuta mentalmente cada paso del workflow.
            3. Responde de forma extremadamente detallada, confirmando qué pasos has completado basándote en la información disponible.
            4. Si falta información para completar un paso técnico, indícalo claramente.
            5. Mantén el tono profesional de Ciro: respuestas largas, elaboradas y razonadas.
        `.trim();

        // 3. Iniciar Chat con Gemini
        const chat = model.startChat({
            history: history.slice(-5).map((m: any) => ({
                role: m.role === 'user' ? 'user' : 'model',
                parts: [{ text: m.content }],
            })),
        });

        // 4. Streaming suave
        const result = await chat.sendMessageStream([
            { text: systemInstruction },
            { text: `SOLICITUD DE EJECUCIÓN ACTUAL: ${prompt}` }
        ]);

        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            async start(controller) {
                for await (const chunk of result.stream) {
                    const chunkText = chunk.text();
                    controller.enqueue(encoder.encode(chunkText));
                }
                controller.close();
            },
        });

        return new NextResponse(stream, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Transfer-Encoding': 'chunked',
            },
        });

    } catch (err) {
        console.error('❌ [WORKFLOW EXECUTOR ERROR]:', err);
        return NextResponse.json({ error: "Workflow Execution Failed" }, { status: 500 });
    }
}