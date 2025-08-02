// app/api/integrations/investor/investorUpdatesEmailWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { company_name, key_achievements, future_plans, request_or_next_steps } = await req.json();

  if (!company_name || !key_achievements || key_achievements.length === 0 || !future_plans) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: company_name, key_achievements, future_plans.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Redacta un correo profesional para actualizar inversores.
    // Esto implicaría el uso de un LLM para generar un email formal y estructurado
    // que resalte los logros y los planes futuros de la empresa.
    console.log(`InvestorUpdatesEmailWriter: Redactando email de actualización para inversores de "${company_name}" para el usuario ${userId}.`);

    const emailContent = {
      subject: `Actualización para Inversores de ${company_name}: Hitos y Futuro`,
      body: `Estimados Inversores,\n\nEsperamos que este correo les encuentre bien.\n\nNos complace compartir las últimas noticias y progresos de ${company_name}. En el último período, hemos logrado hitos significativos como:\n\n` +
            key_achievements.map((ach: string) => `- ${ach}`).join('\n') +
            `\n\nDe cara al futuro, nuestros planes clave incluyen: ${future_plans}. Estamos entusiasmados con lo que está por venir.\n\n` +
            (request_or_next_steps ? `Nos gustaría ${request_or_next_steps}.` : 'Agradecemos su continuo apoyo e inversión en nuestro crecimiento.') +
            `\n\nSaludos cordiales,\nEl equipo de ${company_name}`,
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Correo de actualización para inversores de "${company_name}" generado con éxito.`,
      action_details: {
        company_name,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in investorUpdatesEmailWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al redactar el email para inversores: ${errorMessage}` }, { status: 200 });
  }
}