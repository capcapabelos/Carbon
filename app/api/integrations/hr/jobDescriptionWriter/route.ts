// app/api/integrations/hr/jobDescriptionWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { job_title, department, responsibilities, requirements, benefits } = await req.json();

  if (!job_title || !department || !responsibilities || responsibilities.length === 0 || !requirements || requirements.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: job_title, department, responsibilities, requirements.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea una descripción de puesto precisa y atractiva.
    // Esto implicaría usar un LLM para redactar el anuncio, destacando la cultura,
    // responsabilidades y requisitos de forma clara.
    console.log(`JobDescriptionWriter: Creando descripción de puesto para "${job_title}" en el departamento de ${department} para el usuario ${userId}.`);

    const jobDescriptionContent = {
      title: `Descripción de Puesto: ${job_title}`,
      department: department,
      overview: `Buscamos un/a talentoso/a ${job_title} para unirse a nuestro equipo de ${department}.`,
      responsibilities_list: responsibilities.map((res: string) => `- ${res}`),
      requirements_list: requirements.map((req: string) => `- ${req}`),
      benefits_list: benefits && benefits.length > 0 ? benefits.map((ben: string) => `- ${ben}`) : ['Ambiente de trabajo colaborativo', 'Oportunidades de crecimiento profesional'],
      call_to_action: "¡Aplica hoy y forma parte de nuestro equipo!",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Descripción de puesto para "${job_title}" generada con éxito.`,
      action_details: {
        job_title,
        generated_job_description: jobDescriptionContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in jobDescriptionWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear la descripción del puesto: ${errorMessage}` }, { status: 200 });
  }
}