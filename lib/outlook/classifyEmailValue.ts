// @/lib/ai/clients/classifyEmailValue.ts (SIN LISTA NEGRA DE DOMINIOS)

import { askCoreAI } from '@/lib/ai/clients/askCore'; 

// Definición de tipos para la salida del LLM
interface ClassificationResult {
    classification: 'ALTO_VALOR: FACTURACION' | 'ALTO_VALOR: SOPORTE' | 'ALTO_VALOR: VENTAS' | 'ALTO_VALOR: PROCESOS' | 'SPAM' | 'BANAL';
    keywords: string;
}

// 🚨 MEJORA: PROMPT DE SISTEMA CONCISO Y ESTRICTO (Énfasis en BANAL)
const CLASSIFICATION_SYSTEM_PROMPT = `
You are a highly specialized and fast email classification engine. Your only output must be a single JSON object.

Objective: Classify the email's content based on its **immediate business actionability**.

Categories:
1. ALTO_VALOR: FACTURACION (Invoices, payments, contracts, financial deadlines.)
2. ALTO_VALOR: SOPORTE (Bugs, critical client problems, urgent access.)
3. ALTO_VALOR: VENTAS (New leads, pricing, quotations, orders, high-value sales follow-up.)
4. ALTO_VALOR: PROCESOS (Scheduling, data analysis, document review, tool execution requests.)
5. SPAM (Junk, phishing, suspicious requests.)
6. BANAL (Newsletters, automatic notifications, marketing emails, job alerts, simple internal chatter, and general mass mailings without a direct call to business action.)

JSON Format (DO NOT include any other text):
{"classification": "YOUR_CATEGORY", "keywords": "3-5 concise, comma-separated keywords (e.g., client name, product, deadline)."}
`;

/**
 * Utiliza un LLM para clasificar el valor de un email y extraer keywords para workflows.
 * 🚨 Nota: La criba de dominios manual ha sido ELIMINADA. La IA ahora es responsable de clasificar el ruido.
 * @param subject Asunto del correo.
 * @param from Remitente del correo (No se usa en la criba rápida, solo en el LLM implícitamente).
 * @param body Cuerpo del correo.
 * @returns Un objeto JSON con la clasificación y palabras clave.
 */
export async function classifyEmailValue(subject: string, from: string, body: string): Promise<ClassificationResult> {
    const subjectLower = subject.toLowerCase();
    
    // 🛑 ETAPA 1: CRIBA RÁPIDA (Solo por Asunto - Mínima interferencia)
    // Mantenemos esta criba trivial, ya que es la más rápida para descartar promos evidentes.
    if (subjectLower.includes('newsletter') || subjectLower.includes('promoción') || subjectLower.includes('oferta')) {
         return { 
            classification: 'BANAL', 
            keywords: 'subject_filtered_promo' 
        };
    }

    // 🚀 ETAPA 2: CLASIFICACIÓN POR LLM (Ahora maneja todo el ruido por patrón de contenido)
    const userPrompt = `From: ${from}\nSubject: "${subject}"\n\nBody Preview: ${body.substring(0, 1000)}`;
    
    try {
        const responseText = await askCoreAI({
            messages: [
                { role: 'system', content: CLASSIFICATION_SYSTEM_PROMPT },
                { role: 'user', content: userPrompt }
            ],
            model: 'gpt-3.5-turbo', // Puedes considerar un modelo más rápido y pequeño si la precisión es suficiente
            max_tokens: 150,
            stream: false,
            tools: [],
            userId: 'system-classifier'
        }) as string;

        // Limpiar y parsear la respuesta JSON
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
             throw new Error("AI response was not valid JSON.");
        }
        
        const classificationData = JSON.parse(jsonMatch[0].trim());
        
        return {
            classification: classificationData.classification as ClassificationResult['classification'],
            keywords: classificationData.keywords
        };

    } catch (error) {
        // En caso de error del LLM (ej. JSON inválido o timeout), asumimos BANAL.
        console.error('❌ Error in AI classification. Assuming BANAL.', error);
        return {
            classification: 'BANAL',
            keywords: 'Error de clasificación AI'
        };
    }
}