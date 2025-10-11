// app/api/integrations/slack/checkConnection/route.ts

import { NextResponse } from 'next/server';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

// Asumimos que NEXT_PUBLIC_BASE_URL está definido
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL;

// Endpoint opcional para probar el token de bot (auth.test)
const SLACK_API_AUTH_TEST = 'https://slack.com/api/auth.test';


/**
 * Endpoint para verificar si la integración de Slack está activa y si el Bot Token es válido.
 * * Este endpoint realiza una llamada a una ruta auxiliar interna para obtener el Workspace ID, 
 * y luego usa ese ID para obtener el Bot Token (xoxb).
 */
export async function GET(request: Request) {
    const userId = request.headers.get('X-User-Id');
    
    if (!userId) {
        return NextResponse.json({ connected: false, message: 'Falta la ID del usuario para la verificación.' }, { status: 400 });
    }

    try {
        // 1. Llamar a la ruta auxiliar interna para obtener el Workspace ID.
        // La ruta auxiliar (getWorkspaceId) maneja la lógica de Supabase.
        const fetchResponse = await fetch(`${BASE_URL}/api/integrations/slack/getWorkspaceId`, {
             method: 'GET',
             headers: { 'X-User-Id': userId },
        });

        // 🔑 MEJORA APLICADA: Si la ruta auxiliar falla (ej: 404), no intenta leer como JSON.
        if (!fetchResponse.ok) {
            // Lee el error para el log, pero no para devolver al cliente (es error interno)
            const errorText = await fetchResponse.text();
            console.error(`🚨 Error al obtener Workspace ID (${fetchResponse.status}):`, errorText);
            
            return NextResponse.json({ 
                connected: false, 
                message: 'Conexión de Slack no encontrada. Por favor, instale la aplicación.' 
            }, { status: 404 });
        }

        // Si es 200 OK, analizamos el JSON para obtener el Workspace ID.
        const connectionData = await fetchResponse.json();
        
        if (!connectionData || !connectionData.workspaceId) {
            return NextResponse.json({ 
                connected: false, 
                message: 'Datos de conexión de Slack incompletos. Por favor, instale la aplicación.' 
            }, { status: 404 });
        }

        const workspaceId = connectionData.workspaceId;
        
        // 2. Obtener el Bot Token (xoxb) usando el ID del Workspace
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            return NextResponse.json({ 
                connected: false, 
                message: `El token de Slack no pudo ser recuperado. Reinstale la aplicación. Razón: ${tokenError}` 
            }, { status: 401 });
        }
        
        // 3. (Opcional) Prueba final: Verificar que el token funcione realmente con auth.test
        /*
        const testResponse = await fetch(SLACK_API_AUTH_TEST, {
             headers: { 'Authorization': `Bearer ${botToken}` }
        });
        const testData = await testResponse.json();

        if (!testData.ok) {
            return NextResponse.json({ 
                connected: false, 
                message: 'Conexión fallida: El token de Slack no pasó la prueba de autenticación (auth.test).' 
            }, { status: 401 });
        }
        */

        // 4. ¡Éxito!
        return NextResponse.json({ 
            connected: true, 
            message: 'Slack está conectado. Bot listo para operar.',
            workspaceId: workspaceId
        }, { status: 200 });
        
    } catch (e: any) {
        console.error('Error FATAL durante la verificación de Slack:', e.message);
        return NextResponse.json({ connected: false, message: `Error interno del servidor: ${e.message}` }, { status: 500 });
    }
}

export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}