import { askCoreAI } from '@/lib/ai/clients/askCore'; 

// Definición de tipos para la salida del LLM
interface ClassificationResult {
    classification: 'ALTO_VALOR: FACTURACION' | 'ALTO_VALOR: SOPORTE' | 'ALTO_VALOR: VENTAS' | 'SPAM' | 'BANAL';
    keywords: string;
}

const CLASSIFICATION_SYSTEM_PROMPT = `
You are an extremely fast, strict, and action-oriented email classifier for a business. Your sole function is to determine if an email has **immediate business value or requires a workflow action**.

CRITICAL GOAL: Classify content based on its **actionability** and **relevance** for the user's business workflows.

Categories for Classification:
- ALTO_VALOR: FACTURACION (Invoices, payments, contracts, legal, financial inquiries, deadlines.)
- ALTO_VALOR: SOPORTE (Bugs, critical client problems, technical issues, urgent account access requests.)
- ALTO_VALOR: VENTAS (New leads, pricing requests, demo requests, high-value sales follow-up. 🔑 CRITICAL: Includes any query mentioning volume, quotation, purchase, or order of product units.)
- ALTO_VALOR: PROCESOS (Requests for scheduling, data analysis, content creation, document review, or any query that requires executing a structured tool or workflow.)

- SPAM (Obvious junk mail, phishing.)
- BANAL (Newsletters, simple greetings, internal team chatter/memos without action.)

CRITICAL RULE: Based on the content, output a single JSON object. DO NOT output any other text or explanation.

JSON Format:
{
  "classification": "YOUR_CATEGORY",
  "keywords": "A concise list of 3-5 keywords or entities (e.g., product units, client email, quotation deadline) found in the email, separated by commas."
}
`;


/**
 * Utiliza un LLM para clasificar el valor de un email y extraer keywords para workflows.
 * @param subject Asunto del correo.
 * @param body Cuerpo del correo.
 * @returns Un objeto JSON con la clasificación y palabras clave.
 */
export async function classifyEmailValue(subject: string, body: string): Promise<ClassificationResult> {
    const userPrompt = `Subject: "${subject}"\n\nBody Preview: ${body.substring(0, 1000)}`; // Limita el cuerpo para ser eficiente

    try {
        const responseText = await askCoreAI({
            messages: [
                { role: 'system', content: CLASSIFICATION_SYSTEM_PROMPT },
                { role: 'user', content: userPrompt }
            ],
            model: 'gpt-3.5-turbo', // Usamos un modelo rápido para la clasificación
            max_tokens: 150,
            stream: false,
            tools: [],
            response_format: { type: "json_object" }, // Solicitamos la respuesta en JSON
            userId: 'system-classifier'
        }) as string;

        // Parseamos la respuesta JSON
        const classificationData = JSON.parse(responseText.trim());
        
        return {
            classification: classificationData.classification as ClassificationResult['classification'],
            keywords: classificationData.keywords
        };

    } catch (error) {
        console.error('❌ Error in AI classification. Assuming BANAL.', error);
        // Fallback seguro: Si la IA falla o la respuesta no es JSON, asumimos que no es urgente.
        return {
            classification: 'BANAL',
            keywords: 'Error de clasificación AI'
        };
    }
}