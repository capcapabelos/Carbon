// app/api/integrations/content/emailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { recipient, purpose, details, tone, call_to_action } = await req.json();

  if (!recipient || !purpose || !details) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: recipient, purpose, details.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Escribe un correo electrónico simple.
    // Esto implicaría usar un LLM para redactar el email basándose en el propósito, detalles y tono.
    console.log(`EmailGenerator: Generando correo para "${recipient}" con propósito "${purpose}" para el usuario ${userId}.`);

    let generatedSubject = `Asunto: ${purpose}`;
    let generatedBody = `Hola ${recipient},\n\n`;

    if (tone === 'formal') {
      generatedBody += `Me dirijo a usted con el propósito de ${purpose}.`;
      generatedBody += `\n\n${details}`;
      if (call_to_action) generatedBody += `\n\nPor favor, ${call_to_action}.`;
      generatedBody += `\n\nAtentamente,\n[Tu Nombre]`;
    } else if (tone === 'amigable') {
      generatedSubject = `¡Hola! Un mensaje sobre ${purpose}`;
      generatedBody += `Espero que estés muy bien. Quería contarte algo sobre ${purpose}.`;
      generatedBody += `\n\n${details}`;
      if (call_to_action) generatedBody += `\n\n¿Podrías ${call_to_action}?`;
      generatedBody += `\n\nSaludos,\n[Tu Nombre]`;
    } else { // Default or 'urgente'
      generatedBody += `Mensaje URGENTE sobre ${purpose}.`;
      generatedBody += `\n\n${details}`;
      if (call_to_action) generatedBody += `\n\n¡Por favor, ${call_to_action} lo antes posible!`;
      generatedBody += `\n\nGracias,\n[Tu Nombre]`;
    }

    const emailContent = {
      subject: generatedSubject,
      body: generatedBody,
    };

    return NextResponse.json({
      status: "success",
      message: `Correo electrónico generado con éxito.`,
      action_details: {
        recipient,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in emailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el correo electrónico: ${errorMessage}` }, { status: 200 });
  }
}