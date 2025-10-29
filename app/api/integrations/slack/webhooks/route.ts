// app/api/slack/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSlackWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';

// --- CONFIGURACIÓN PARA EVITAR 404 ---
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// ------------------------------------

if (!process.env.SLACK_SIGNING_SECRET) { 
    throw new Error('Missing SLACK_SIGNING_SECRET environment variable.'); 
}
const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;


function verifySlackSignature(request: Request, body: string): boolean {
    const signature = request.headers.get('x-slack-signature');
    const timestamp = request.headers.get('x-slack-request-timestamp');

    if (!signature || !timestamp) {
        webhookLogger.error('Slack security check failed: Missing signature or timestamp.');
        return false;
    }

    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
    if (parseInt(timestamp, 10) < fiveMinutesAgo) {
        webhookLogger.error('Slack security check failed: Timestamp too old.');
        return false;
    }

    const base = `v0:${timestamp}:${body}`;
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    const expectedSignature = `v0=${hmac.digest('hex')}`;

    try {
        const received = Buffer.from(signature);
        const expected = Buffer.from(expectedSignature);
        
        return crypto.timingSafeEqual(received, expected);
    } catch (e) {
        webhookLogger.error('Slack security check failed: Signature comparison error.');
        return false;
    }
}

export async function POST(request: Request) {
    const requestStartTime = Date.now();
    
    webhookLogger.info(
        {
            url: request.url,
            headers: {
                signature: request.headers.get('x-slack-signature'),
                timestamp: request.headers.get('x-slack-request-timestamp'),
                contentType: request.headers.get('content-type'),
            },
        },
        'Slack webhook received'
    );
    
    const requestCloneForSecurity = request.clone();
    const bodyText = await requestCloneForSecurity.text();
    
    try {
        // 1. VALIDACIÓN DE SEGURIDAD
        if (!verifySlackSignature(request, bodyText)) {
            webhookLogger.warn('Solicitud rechazada por firma de Slack inválida.');
            return new NextResponse(null, { status: 403 });
        }

        const data = JSON.parse(bodyText);
        
        webhookLogger.info({ eventType: data.type }, 'Slack event type received');

        // 2. MANEJO DE LA VERIFICACIÓN DE URL
        if (data.type === 'url_verification') {
            webhookLogger.info({ challenge: data.challenge }, 'URL verification challenge');
            return NextResponse.json({ challenge: data.challenge }, { status: 200 });
        }

        // 3. ENQUEUE EVENT FOR BACKGROUND PROCESSING
        if (data.type === 'event_callback') {
            const event = data.event;
            const teamId = data.team_id;
            const eventType = event.type;
            
            webhookLogger.info(
                {
                    teamId,
                    eventType,
                    eventSubtype: event.subtype,
                    channel: event.channel,
                    user: event.user,
                },
                'Event callback details'
            );

            // Enqueue the webhook for background processing
            const queue = getSlackWebhooksQueue();
            
            const job = await queue.add(
                `slack-webhook-${eventType}`,
                {
                    type: data.type,
                    eventType: eventType,
                    teamId: teamId,
                    eventId: data.event_id || `${Date.now()}`,
                    event: event,
                    receivedAt: new Date().toISOString(),
                    headers: {
                        signature: request.headers.get('x-slack-signature') || '',
                        timestamp: request.headers.get('x-slack-request-timestamp') || '',
                    },
                },
                {
                    jobId: `slack-${teamId}-${eventType}-${data.event_id || Date.now()}`,
                    attempts: 3,
                    backoff: {
                        type: 'exponential',
                        delay: 2000,
                    },
                    removeOnComplete: {
                        age: 3600, // Keep completed jobs for 1 hour
                        count: 100, // Keep last 100 completed jobs
                    },
                    removeOnFail: {
                        age: 86400, // Keep failed jobs for 24 hours
                        count: 1000,
                    },
                }
            );

            webhookLogger.info(
                {
                    jobId: job.id,
                    eventType,
                    teamId,
                },
                'Slack webhook enqueued'
            );
        }

        // 4. RESPUESTA RÁPIDA CRÍTICA
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.info({ responseTime }, 'Responding 200 OK');
        return new NextResponse(null, { status: 200 });
        
    } catch (error) {
        const responseTime = Date.now() - requestStartTime;
        
        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                responseTime,
            },
            'Error handling Slack webhook'
        );
        
        return new NextResponse(null, { status: 200 }); 
    }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }