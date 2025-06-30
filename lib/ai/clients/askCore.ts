import OpenAI from 'openai';

// Asegúrate de que OPENAI_API_KEY esté correctamente configurada en tu .env.local y en producción.
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

type Role = 'system' | 'user' | 'assistant';

type AskCoreInput = {
  messages: { role: Role; content: string }[];
  model?: string;
  temperature?: number;
  max_tokens?: number; // El `max_tokens` que se pasa desde askBaseAI (ej. 200)
  debug?: boolean;
};

export async function askCoreAI({
  messages,
  model = 'gpt-3.5-turbo',
  temperature = 0.7,
  max_tokens, // `max_tokens` recibido (ej. 200 desde askBaseAI)
  debug = true, // ✅ CAMBIO: Poner debug a true por defecto para tener siempre los logs
}: AskCoreInput): Promise<string> {
  try {
    // Estas estimaciones son para tu información de depuración, no afectan el uso real de tokens por OpenAI.
    const estimatedPromptTokens = Math.ceil(
        messages.reduce((acc, msg) => acc + msg.content.length, 0) / 4
    );

    // ✅ VALOR FINAL PARA EL `max_tokens` DE LA RESPUESTA DEL LLM.
    // Si `askBaseAI` pasa un `max_tokens` (que es lo que queremos), se usará ese valor.
    // Si no se pasa, usará 600 como fallback.
    // Este valor determina el límite superior de los `completion_tokens`.
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    const completion = await openai.chat.completions.create({
      model,
      messages,
      temperature,
      max_tokens: COMPLETION_MAX_TOKENS, // ✅ Este es el que realmente limita la longitud de la respuesta del LLM
    });

    const content = completion.choices[0]?.message?.content?.trim() ?? '';

    if (debug) {
      console.log(`🧠 [${model}]`);
      console.log(`Prompt tokens: ${completion.usage?.prompt_tokens}`);
      console.log(`Completion tokens: ${completion.usage?.completion_tokens}`);
      console.log(`Total tokens: ${completion.usage?.total_tokens}`);
      console.log(`Debug message length: ${content.length} chars`);
      console.log(`Debug max_tokens_for_completion (set by your code): ${COMPLETION_MAX_TOKENS}`); // ✅ Muy útil para verificar
    }

    return content;
  } catch (err: any) {
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    // Puedes ajustar el mensaje de error aquí si lo deseas
    return 'Lo siento, ocurrió un error al procesar tu solicitud.';
  }
}