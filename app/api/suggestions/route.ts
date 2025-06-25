// app/api/suggestions/route.ts
import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';

export async function POST(request: Request) {
  try {
    const { name, email, category, suggestion } = await request.json();

    console.log('1. Iniciando el proceso de envío de sugerencia...');
    console.log('   Datos recibidos:', { name, email, category, suggestion });

    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port: parseInt(process.env.EMAIL_PORT || '587'),
      secure: process.env.EMAIL_SECURE === 'true',
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    console.log('2. Transportador de Nodemailer configurado.');
    console.log('   Host:', process.env.EMAIL_HOST);
    console.log('   User:', process.env.EMAIL_USER);
    // No loguees la contraseña por seguridad en producción, pero para depuración local extrema podrías hacerlo:
    // console.log('   Pass:', process.env.EMAIL_PASS ? '******' : 'No set'); 

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: 'support@storelyai.com',
      subject: `[SUGERENCIA TEST - ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}] ${category}`,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
          <h2 style="color: #6f3ff5; text-align: center;">¡Nueva Sugerencia Recibida!</h2>
          <p style="text-align: center; color: #555;">Se ha enviado una nueva sugerencia a través del formulario de tu sitio web.</p>
          
          <hr style="border: 0; border-top: 1px solid #eee; margin: 30px 0;">
          
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
            <tr>
              <td style="padding: 8px 0; font-weight: bold; width: 30%;">Nombre:</td>
              <td style="padding: 8px 0;">${name || 'No proporcionado'}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; font-weight: bold;">Correo Electrónico:</td>
              <td style="padding: 8px 0;">${email || 'No proporcionado'}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; font-weight: bold;">Tipo de Sugerencia:</td>
              <td style="padding: 8px 0;"><span style="font-weight: bold; color: #007bff;">${category}</span></td>
            </tr>
          </table>

          <h3>Sugerencia:</h3>
          <div style="background-color: #f9f9f9; padding: 15px; border-radius: 8px; border: 1px solid #ddd; font-style: italic;">
            ${suggestion}
          </div>
          
          <hr style="border: 0; border-top: 1px solid #eee; margin: 30px 0;">
          
          <p style="font-size: 0.8em; color: #777; text-align: center;">Este correo fue generado automáticamente. Por favor, no respondas a esta dirección.</p>
        </div>
      `,
    };

    console.log('3. Opciones de correo preparadas.');
    console.log('   Remitente (From):', mailOptions.from);
    console.log('   Destinatario (To):', mailOptions.to);
    console.log('   Asunto (Subject):', mailOptions.subject);

    const info = await transporter.sendMail(mailOptions);
    console.log('4. Correo enviado con éxito.');
    console.log('   ID del mensaje:', info.messageId);
    console.log('   Respuesta del servidor:', info.response);

    return NextResponse.json(
      { message: 'Sugerencia enviada y correo electrónico enviado con éxito.' },
      { status: 200 }
    );

  } catch (error) {
    console.error('ERROR CRÍTICO: Fallo al procesar la sugerencia o enviar correo.');
    if (error instanceof Error) {
        console.error('   Mensaje de error:', error.message);
        console.error('   Stack trace:', error.stack);
    } else {
        console.error('   Error desconocido:', error);
    }
    
    return NextResponse.json(
      { message: 'Error interno del servidor al procesar la sugerencia.' },
      { status: 500 }
    );
  }
}