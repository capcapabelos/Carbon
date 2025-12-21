import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
import { google } from 'googleapis';

const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID; 
const GMAIL_PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC;

export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId || !GCP_PROJECT_ID || !GMAIL_PUBSUB_TOPIC) {
        return NextResponse.json(
            { message: 'User ID or environment configuration missing' }, 
            { status: 400 }
        );
    }

    try {
        const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'gmail');
        
        if (tokenError || !accessToken) {
            return NextResponse.json(
                { message: 'Failed to obtain Gmail access token', error: tokenError }, 
                { status: 401 }
            );
        }

        const authClient = new google.auth.OAuth2();
        authClient.setCredentials({ access_token: accessToken });
        const gmail = google.gmail({ version: 'v1', auth: authClient });
        
        const topicName = `projects/${GCP_PROJECT_ID}/topics/${GMAIL_PUBSUB_TOPIC}`;
        
        const response = await gmail.users.watch({
            userId: 'me',
            requestBody: {
                topicName: topicName,
                labelIds: ['INBOX'], 
            },
        });
        
        const historyId = response.data.historyId; 
        
        if (!historyId) {
             throw new Error("Gmail watch response did not contain a historyId.");
        }

        const { data: connectionData } = await supabaseAdmin
            .from('api_connections')
            .select('profile_email')
            .eq('user_id', userId)
            .eq('service_type', 'gmail')
            .single();

        const userEmail = connectionData?.profile_email;

        if (!userEmail) {
            throw new Error(`Profile email not found for user ${userId}`);
        }

        // 🚀 MEJORA: Eliminamos 'client_token' para evitar el error PGRST204
        // Solo enviamos las columnas que confirmamos que existen en tu esquema
        const { error: dbError } = await supabaseAdmin
            .from('gmail_watch_channels') 
            .upsert(
                {
                    user_id: userId,
                    email_address: userEmail,
                    history_id: historyId,
                    last_updated: new Date().toISOString(),
                    watch_status: 'active' // Asegúrate que esta columna exista, si no, quítala también
                },
                { onConflict: 'user_id' }
            );

        if (dbError) {
            console.error(`[Gmail Watch] DB Error:`, dbError);
            throw new Error(`Failed to save watch data: ${dbError.message}`);
        }

        console.log(`[Gmail Watch] Successfully established for ${userEmail}`);

        return NextResponse.json({ 
            success: true, 
            historyId: historyId
        });

    } catch (error) {
        console.error(`[Gmail Watch] Critical error:`, error);
        return NextResponse.json(
            { success: false, error: error instanceof Error ? error.message : 'Unknown error' }, 
            { status: 500 }
        );
    }
}