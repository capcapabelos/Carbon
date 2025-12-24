/**
 * Gmail Webhook Processor (The Sensor Prism)
 * Orchestrates:
 * 1. Data Ingestion
 * 2. Markdown Transformation
 * 3. Intelligent Signal Enqueuing
 */

import { google } from 'googleapis';
import supabaseAdmin from '@/lib/db/client'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
import { cleanHtmlForLLM } from '@/lib/utils/llm-cleaner';
import { getOpportunityQueue, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';

/**
 * Utility to extract the body content from Gmail's complex structure
 */
function extractEmailBody(payload: any): string {
    if (!payload) return '';
    if (payload.body?.data) {
        return Buffer.from(payload.body.data, 'base64').toString('utf8');
    }
    if (payload.parts) {
        const textPart = payload.parts.find((part: any) => part.mimeType === 'text/plain');
        if (textPart && textPart.body?.data) {
            return Buffer.from(textPart.body.data, 'base64').toString('utf8');
        }
        const htmlPart = payload.parts.find((part: any) => part.mimeType === 'text/html');
        if (htmlPart && htmlPart.body?.data) {
            return Buffer.from(htmlPart.body.data, 'base64').toString('utf8');
        }
        for (const part of payload.parts) {
            const nestedBody = extractEmailBody(part);
            if (nestedBody) return nestedBody;
        }
    }
    return '';
}

/**
 * Quick heuristic to drop absolute zero-value noise before any processing
 */
function isAbsoluteNoise(subject: string): boolean {
    const noiseWords = ['security alert', 'código de verificación', 'confirm your email', 'sign-in attempt'];
    const lowerSubject = subject.toLowerCase();
    return noiseWords.some(word => lowerSubject.includes(word));
}

/**
 * Processes a single message under the new Intelligence Prism
 */
async function processSingleMessage(gmailClient: any, messageId: string, userId: string) {
    try {
        // 1. Fetch message details
        const messageDetails = await gmailClient.users.messages.get({
            userId: 'me',
            id: messageId,
            format: 'full', 
        });

        const headers = messageDetails.data.payload?.headers || [];
        const getHeaderValue = (name: string) => headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

        const subject = getHeaderValue('Subject');
        const from = getHeaderValue('From');
        const threadId = messageDetails.data.threadId;

        // 2. Early exit for absolute noise (Security alerts, etc.)
        if (isAbsoluteNoise(subject)) {
            workerLogger.debug({ messageId, subject }, 'Dropped absolute noise message');
            return;
        }

        // 3. Transformation to Clean Markdown
        const rawBody = extractEmailBody(messageDetails.data.payload);
        const cleanBody = cleanHtmlForLLM(rawBody);

        // 4. Persistence Enqueueing (Async)
        await getPersistenceQueue().add('persist', {
            table: 'gmail_messages',
            record: {
                id: messageId,
                message_id: messageId,
                user_id: userId,
                thread_id: threadId,
                subject,
                sender: from,
                body_content: cleanBody,
                received_at: new Date().toISOString()
            },
            upsertKeys: ['id']
        });

        // 5. 🚀 THE BRAIN TRIGGER: Send to Opportunity Evaluator
        // No filtramos por Regex; dejamos que el Triage de Nivel 1 (Brain) decida.
        await getOpportunityQueue().add('evaluate', {
            userId,
            sourceTable: 'gmail_messages',
            sourceId: messageId,
            content: `Subject: ${subject}\nFrom: ${from}\n\n${cleanBody}`
        });

        workerLogger.info({ messageId }, 'Message ingested and sent to Signal Brain');

    } catch (error: any) {
        if (error.code === 404) return;
        workerLogger.error({ error, messageId }, 'Error in Gmail single message processing');
    }
}

/**
 * Main Webhook Entry Point
 */
export async function processGmailWebhookAsync(emailAddress: string, newHistoryId: string) {
    try {
        const { data: watchData, error: watchError } = await supabaseAdmin
            .from('gmail_watch_channels')
            .select('user_id, history_id')
            .eq('email_address', emailAddress)
            .single();

        if (watchError || !watchData) return;

        const userId = watchData.user_id;
        const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'gmail');
        if (tokenError || !accessToken) return;

        const authClient = new google.auth.OAuth2();
        authClient.setCredentials({ access_token: accessToken });
        const gmail = google.gmail({ version: 'v1', auth: authClient });
        
        const historyResponse = await gmail.users.history.list({
            userId: 'me',
            startHistoryId: watchData.history_id,
            historyTypes: ['messageAdded'], 
        });

        const history = historyResponse.data.history || [];

        for (const record of history) {
            const addedMessages = record.messagesAdded || []; 
            for (const { message } of addedMessages) {
                if (message?.id) {
                    await processSingleMessage(gmail, message.id, userId);
                }
            }
        }

        // Update history ID for next call
        const latestHistoryId = historyResponse.data.historyId || newHistoryId;
        await getPersistenceQueue().add('persist', {
            table: 'gmail_watch_channels',
            record: { user_id: userId, history_id: latestHistoryId, last_updated: new Date().toISOString() },
            upsertKeys: ['user_id']
        });

    } catch (error) {
        workerLogger.error({ error }, 'Fatal error in processGmailWebhookAsync');
    }
}