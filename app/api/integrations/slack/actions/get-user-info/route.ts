import { NextResponse } from 'next/server';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL;

// Endpoint de Slack para obtener información de un usuario
const SLACK_API_GET_USER_INFO = 'https://slack.com/api/users.info';

/**
 * Endpoint para obtener información detallada de un usuario de Slack.
 * Espera { slackUserId: string } como query param o en el cuerpo.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const userId = request.headers.get('X-User-Id');
    const slackUserId = searchParams.get('slackUserId');

    if (!userId || !slackUserId) {
        return NextResponse.json(
            { success: false, message: 'Faltan parámetros: X-User-Id y/o slackUserId (query param).' },
            { status: 400 }
        );
    }

    try {
        // 1. Obtener Workspace ID y Bot Token
        const workspaceIdResponse = await fetch(`${BASE_URL}/api/integrations/slack/getWorkspaceId`, {
            method: 'GET',
            headers: { 'X-User-Id': userId },
        });

        if (!workspaceIdResponse.ok) {
             return NextResponse.json(
                { success: false, message: 'Conexión de Slack no encontrada o inválida.' },
                { status: 404 }
            );
        }

        const { workspaceId } = await workspaceIdResponse.json();
        
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            return NextResponse.json(
                { success: false, message: `Token de Slack no disponible. ${tokenError}` },
                { status: 401 }
            );
        }
        
        // 2. Llamar a la API de users.info de Slack
        const url = new URL(SLACK_API_GET_USER_INFO);
        url.searchParams.append('user', slackUserId);

        const slackResponse = await fetch(url.toString(), {
            method: 'GET',
            headers: { 
                'Authorization': `Bearer ${botToken}` 
            },
        });

        const slackData = await slackResponse.json();

        if (!slackData.ok || !slackData.user) {
            console.error('🚨 Error de Slack (users.info):', slackData.error);
            return NextResponse.json(
                { success: false, message: `Fallo al obtener información del usuario: ${slackData.error}` },
                { status: 404 }
            );
        }

        // 3. Éxito
        // Se devuelve un subconjunto del usuario para mayor seguridad/control
        const { id, name, real_name, profile } = slackData.user;
        return NextResponse.json(
            { 
                success: true, 
                message: 'Información de usuario obtenida correctamente.',
                user: {
                    id, 
                    name, 
                    real_name,
                    email: profile?.email, // Acceso opcional a email si el scope lo permite
                    display_name: profile?.display_name,
                }
            },
            { status: 200 }
        );

    } catch (e: any) {
        console.error('Error FATAL en get-user-info:', e.message);
        return NextResponse.json(
            { success: false, message: `Error interno del servidor: ${e.message}` },
            { status: 500 }
        );
    }
}

export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}