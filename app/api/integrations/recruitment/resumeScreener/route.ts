// app/api/integrations/recruitment/resumeScreener/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { job_title, key_requirements, red_flags } = await req.json();

  if (!job_title || !key_requirements || key_requirements.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: job_title, key_requirements.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea una herramienta para filtrar currículums.
    // Esto implicaría procesar currículums (probablemente externos a esta API)
    // y evaluarlos contra los requisitos y banderas rojas.
    console.log(`ResumeScreener: Creando herramienta de cribado para el puesto "${job_title}".`);

    const screenerDetails = {
      job_title: job_title,
      key_requirements_to_check: key_requirements,
      red_flags_to_avoid: red_flags || [],
      screening_criteria_example: `Para el puesto de ${job_title}, buscaremos candidatos que demuestren: ${key_requirements.join(', ')}. Evitaremos CVs con: ${red_flags ? red_flags.join(', ') : 'ninguna bandera roja específica'}.`,
      next_steps: "Utiliza estos criterios para evaluar los currículums de forma eficiente.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Herramienta de cribado de currículums creada con éxito para el puesto de "${job_title}".`,
      action_details: {
        job_title,
        screener_configuration: screenerDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in resumeScreener:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear la herramienta de cribado de currículums: ${errorMessage}` }, { status: 200 });
  }
}