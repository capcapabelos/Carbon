import { NextResponse } from 'next/server';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL;

// Endpoint de Slack para obtener información de un archivo
const SLACK_API_GET_FILE_INFO = 'https://slack.com/api/files.info';

/**
 * Endpoint para obtener información detallada de un archivo de Slack.
 * Espera { fileId: string } como query param.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const userId = request.headers.get('X-User-Id');
    const fileId = searchParams.get('fileId');

    if (!userId || !fileId) {
        return NextResponse.json(
            { success: false, message: 'Faltan parámetros: X-User-Id y/o fileId (query param).' },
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
        
        // 2. Llamar a la API de files.info de Slack
        const url = new URL(SLACK_API_GET_FILE_INFO);
        url.searchParams.append('file', fileId);

        const slackResponse = await fetch(url.toString(), {
            method: 'GET',
            headers: { 
                'Authorization': `Bearer ${botToken}` 
            },
        });

        const slackData = await slackResponse.json();

        if (!slackData.ok || !slackData.file) {
            console.error('🚨 Error de Slack (files.info):', slackData.error);
            return NextResponse.json(
                { success: false, message: `Fallo al obtener información del archivo: ${slackData.error}` },
                { status: 404 }
            );
        }

        // 3. Éxito
        const { name, filetype, size, url_private_download, permalink } = slackData.file;
        return NextResponse.json(
            { 
                success: true, 
                message: 'Información de archivo obtenida correctamente.',
                file: {
                    name, 
                    filetype, 
                    size, 
                    url_download: url_private_download, // URL para descargar con el token
                    url_public: permalink
                }
            },
            { status: 200 }
        );

    } catch (e: any) {
        console.error('Error FATAL en get-file-info:', e.message);
        return NextResponse.json(
            { success: false, message: `Error interno del servidor: ${e.message}` },
            { status: 500 }
        );
    }
}

export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}