import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const initialOnboardingQuestions = [
  '¿Cuál es tu nicho de mercado y a qué tipo de clientes te diriges?',
  '¿Qué productos o servicios ofreces principalmente en tu tienda online?',
  'Describe tu principal desafío actual en el negocio. ¿Es marketing, logística o algo más?',
];

// ✅ Lista de temas amplios para guiar a la IA
const businessTopics = [
    'Estrategias de Marketing y Adquisición de Clientes',
    'Optimización de la Tasa de Conversión y UX',
    'Retención y Fidelización de Clientes',
    'Gestión de Inventario y Cadena de Suministro',
    'Servicio al Cliente y Procesos de Devolución',
    'Análisis de Datos y Métricas Clave (KPIs)',
    'Finanzas y Flujo de Caja',
    'Expansión de Mercado y Crecimiento',
    'Personalización y Experiencia de Compra',
    'Gestión de Equipo y Operaciones Internas'
];

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const excludedQuestionsRaw = searchParams.get('exclude');
    const excludedQuestions = excludedQuestionsRaw ? JSON.parse(decodeURIComponent(excludedQuestionsRaw)) : [];

    if (!userId) {
      return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
    }

    const { data: userKnowledgeResponses, error: knowledgeError } = await supabaseAdmin
      .from('brain_items')
      .select('content, title, category')
      .eq('user_id', userId)
      .eq('store_key', 'blue')
      .order('created_at', { ascending: false });

    if (knowledgeError) {
      console.error('Error fetching user knowledge data:', knowledgeError);
    }
    
    const hasOnboardingData = userKnowledgeResponses?.some(item => item.category === 'onboarding-general');

    let question = '';

    if (!hasOnboardingData) {
      const availableOnboarding = initialOnboardingQuestions.filter(q => !excludedQuestions.includes(q));
      if (availableOnboarding.length > 0) {
        const randomIndex = Math.floor(Math.random() * availableOnboarding.length);
        question = availableOnboarding[randomIndex];
      } else {
        question = '¡Has respondido todas las preguntas de onboarding! Continúa mañana.';
      }
    } else {
      const userContext = userKnowledgeResponses
        ?.filter(item => item.content && item.content.trim().length > 0)
        .map(item => `Pregunta: "${item.title}"\nRespuesta del usuario: "${item.content}"`)
        .join('\n\n');

      const personalizedPrompt = `
        Eres un asistente experto en e-commerce. Tu tarea es generar una pregunta corta y concisa, de no más de 20 palabras. La pregunta debe ser altamente personalizada y basarse en el historial de conocimiento del negocio del usuario.

        INSTRUCCIÓN CLAVE: El objetivo es generar preguntas que ayuden a la IA a entender el negocio de forma profunda. No te limites a preguntar "qué haces", en lugar de eso, indaga sobre **"por qué lo haces"**, **"qué desafíos enfrentas"** y **"qué métricas usas o te gustaría usar"**.

        Temas a considerar:
        - El usuario ya ha mencionado algo sobre: ${userKnowledgeResponses?.map(item => item.title).join(', ') || 'ningún tema.'}
        - Temas proactivos que necesitamos explorar:
        ${businessTopics.map(topic => `- ${topic}`).join('\n')}

        ---
        Conocimiento acumulado sobre el negocio del usuario:
        ${userContext || 'No hay conocimiento previo disponible.'}
        ---

        Genera una pregunta original, sin preámbulos, para entender mejor el negocio del usuario. La pregunta debe ser específica, orientada a la acción y evitar los temas que ya se han tocado.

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