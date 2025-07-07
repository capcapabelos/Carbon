// lib/integrations/tools/googleCalendar/route.ts
// Este endpoint maneja la ejecución de tool_calls para Google Calendar.

import { NextResponse, NextRequest } from 'next/server';
import { createCalendarEvent, CreateCalendarEventParams } from '@/lib/integrations/googleCalendarService'; // Importa el servicio real

export async function POST(req: NextRequest) {
  try {
    const { userId, functionName, functionArgs } = await req.json();

    if (!userId || !functionName || !functionArgs) {
      return NextResponse.json({ error: 'Missing userId, functionName, or functionArgs' }, { status: 400 });
    }

    let result: any;

    // ⭐ Aquí es donde despachas las funciones basadas en functionName
    switch (functionName) {
      case 'createCalendarEvent':
        const params: CreateCalendarEventParams = JSON.parse(functionArgs); // Los argumentos vienen como string JSON del LLM
        // Asegúrate de pasar el userId desde el request, no desde los argumentos del LLM si no viene ahí.
        result = await createCalendarEvent({ userId, ...params });
        break;
      // Añade más casos para otras funciones de Google Calendar (ej. 'getUpcomingEvents')
      // case 'getUpcomingEvents':
      //   const getParams = JSON.parse(functionArgs);
      //   result = await getUpcomingEvents({ userId, ...getParams });
      //   break;
      default:
        return NextResponse.json({ error: `Function '${functionName}' not found or not supported.` }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: result });

  } catch (error: any) {
    console.error(`❌ Error executing Google Calendar tool: ${error.message}`);
    return NextResponse.json({ success: false, error: error.message || 'Failed to execute calendar tool.' }, { status: 500 });
  }
}