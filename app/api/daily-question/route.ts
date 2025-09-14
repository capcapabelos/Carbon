import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Preguntas de onboarding de Nivel 1 (predefinidas para los nuevos usuarios)
const initialOnboardingQuestions = [
  '¿Cuál es tu nicho de mercado y a qué tipo de clientes te diriges?',
  '¿Qué productos o servicios ofreces principalmente en tu tienda online?',
  'Describe tu principal desafío actual en el negocio. ¿Es marketing, logística o algo más?',
];

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
    }

    // ✅ Paso 1: Filtramos estrictamente por user_id y store_key 'blue'
    const { data: userKnowledgeResponses, error: knowledgeError } = await supabaseAdmin
      .from('brain_items')
      .select('content, title, category')
      .eq('user_id', userId)
      .eq('store_key', 'blue')
      .order('created_at', { ascending: false });

    if (knowledgeError) {
      console.error('Error fetching user knowledge data:', knowledgeError);
    }
    
    // ✅ Paso 2: Construimos un contexto acumulado solo con los datos del usuario actual
    const hasOnboardingData = userKnowledgeResponses?.some(item => item.category === 'onboarding-general');

    let question = '';

    if (!hasOnboardingData) {
      // Si el onboarding no está completo, devolvemos una de las preguntas iniciales
      const randomIndex = Math.floor(Math.random() * initialOnboardingQuestions.length);
      question = initialOnboardingQuestions[randomIndex];
    } else {
      // Si ya hay respuestas, usamos TODO el conocimiento del usuario actual como contexto
      const userContext = userKnowledgeResponses
        ?.filter(item => item.content && item.content.trim().length > 0) // Filtramos cualquier contenido vacío
        .map(item => `Pregunta: "${item.title}"\nRespuesta del usuario: "${item.content}"`)
        .join('\n\n');

      const personalizedPrompt = `
        Eres un asistente experto en e-commerce. Tu tarea es generar una pregunta corta y concisa, de no más de 20 palabras. La pregunta debe ser altamente personalizada y basarse en TODO el historial de conocimiento del negocio del usuario que te proporcionaré.

        INSTRUCCIÓN CLAVE: Usa el conocimiento previo para generar una pregunta de seguimiento que añada más valor y detalle al perfil del negocio. Identifica áreas donde falte información y pregunta por ellas. No te limites a preguntar por lo mismo.

        ---
        Conocimiento acumulado sobre el negocio del usuario:
        ${userContext || 'No hay conocimiento previo disponible.'}
        ---

        Genera una pregunta original, sin preámbulos, para entender mejor el negocio del usuario.

        Pregunta:
      `;

      const response = await openai.chat.completions.create({
        model: 'gpt-3.5-turbo',
        messages: [{ role: 'user', content: personalizedPrompt }],
        temperature: 0.8,
        max_tokens: 50,
      });

      question = response.choices[0]?.message?.content?.trim() || 'No se pudo generar la pregunta. Inténtalo de nuevo.';
    }

    return NextResponse.json({ question });
  } catch (error) {
    console.error('❌ Error en el endpoint de la pregunta diaria:', error);
    return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
  }
}