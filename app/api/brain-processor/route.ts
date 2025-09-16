import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const { userId, storeKey, question, answer } = await req.json();

    if (!userId || !storeKey || !question || !answer) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }
    
    // En su forma más básica, no hace nada más que confirmar la recepción de los datos
    console.log('Datos recibidos y validados:', { userId, storeKey, question, answer });

    return NextResponse.json({ success: true, message: 'Answer received successfully.' });
  } catch (error) {
    console.error('❌ Error en el endpoint de procesamiento del brain:', error);
    return NextResponse.json({ success: false, error: 'Failed to process the answer.' }, { status: 500 });
  }
}