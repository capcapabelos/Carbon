import { NextResponse, NextRequest } from 'next/server';

const initialOnboardingQuestions = [
  '¿Cuál es tu nicho de mercado y a qué tipo de clientes te diriges?',
  '¿Qué productos o servicios ofreces principalmente en tu tienda online?',
  'Describe tu principal desafío actual en el negocio. ¿Es marketing, logística o algo más?',
];

export async function GET(req: NextRequest) {
  try {
    const randomIndex = Math.floor(Math.random() * initialOnboardingQuestions.length);
    const question = initialOnboardingQuestions[randomIndex];
    
    return NextResponse.json({ question });
  } catch (error) {
    console.error('❌ Error en el endpoint de la pregunta diaria:', error);
    return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
  }
}