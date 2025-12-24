/**
 * Business Profile Sync Worker
 * Responsable de mantener el 'business_profiles_summary' actualizado.
 * Estrategia: Consolidación incremental para evitar el ruido de miles de items.
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import OpenAI from 'openai';

// Importación opcional de métricas - Solo si el archivo existe y la función está exportada
// import { updateWorkerHealth } from '@/lib/monitoring/metrics'; 

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY!,
});

interface ProfileSyncData {
    userId: string;
    newItemContent?: string;
}

/**
 * 🧠 CORE LOGIC: Consolidación del Perfil de Negocio
 */
async function processProfileUpdate(job: Job<ProfileSyncData>): Promise<void> {
    const { userId } = job.data;
    const startTime = Date.now();

    try {
        workerLogger.info({ userId, jobId: job.id }, 'Starting Business Profile consolidation');

        // 1. OBTENER ESTADO ACTUAL
        const { data: currentSummary } = await supabaseAdmin
            .from('business_profiles_summary')
            .select('*')
            .eq('user_id', userId)
            .single();

        // 2. OBTENER ÚLTIMOS HECHOS VITALES
        const { data: recentItems } = await supabaseAdmin
            .from('brain_items')
            .select('content, created_at')
            .eq('user_id', userId)
            .in('store_key', ['blue', 'purple'])
            .order('created_at', { ascending: false })
            .limit(20);

        if (!recentItems || recentItems.length === 0) {
            workerLogger.info({ userId }, 'No vital items found.');
            return;
        }

        const factsString = recentItems.map(i => `- ${i.content}`).join('\n');

        // 3. LLM: DESTILACIÓN OPERATIVA (CORREGIDO PARA OPENAI JSON)
        const response = await openai.chat.completions.create({
            model: 'gpt-4o-mini',
            messages: [
                {
                    role: 'system',
                    content: `Eres el Estratega Jefe de StorelyAI. Tu misión es redactar el ADN operativo de la empresa en un formato JSON estructurado.
                    
                    INSTRUCCIONES DE CALIDAD:
                    1. CORE_IDENTITY: Redacta un párrafo profesional que resuma quién es el usuario, su oficio principal y su alcance.
                    2. CONTRADICCIONES: Si los hechos nuevos contradicen el perfil anterior, prioriza lo más reciente.
                    3. RIQUEZA: Incluye materiales, herramientas y ubicaciones específicas.
                    4. IDIOMA: Responde siempre en el mismo idioma en el que recibas la información.
                    
                    Debes devolver obligatoriamente un objeto JSON con esta estructura exacta:
                    {
                      "core_identity": "string",
                      "active_context": {},
                      "operational_rules": []
                    }`
                },
                {
                    role: 'user',
                    content: `
                    PERFIL ACTUAL:
                    ${currentSummary?.core_identity || 'No definido'}
                    
                    CONTEXTO ACTUAL:
                    ${JSON.stringify(currentSummary?.active_context || {})}
                    
                    NUEVOS HECHOS RECIENTES:
                    ${factsString}
                    
                    Basado en esto, genera el nuevo JSON de perfil actualizado.`
                }
            ],
            response_format: { type: 'json_object' }, // Obliga a que el prompt contenga la palabra 'json'
            temperature: 0.3
        });

        const result = JSON.parse(response.choices[0].message?.content || '{}');

        // 4. PERSISTENCIA
        const { error: upsertError } = await supabaseAdmin
            .from('business_profiles_summary')
            .upsert({
                user_id: userId,
                core_identity: result.core_identity,
                active_context: result.active_context,
                operational_rules: result.operational_rules,
                last_brain_sync: new Date().toISOString(),
                updated_at: new Date().toISOString()
            });

        if (upsertError) throw upsertError;

        workerLogger.info({ userId }, 'Business Profile consolidated successfully in JSON format');

    } catch (error) {
        workerLogger.error({ error, userId }, 'Error in Business Profile Sync Worker');
        throw error;
    }
}
/**
 * Worker Setup
 */
const workerOptions: WorkerOptions = {
    connection: createRedisConnection(),
    concurrency: parseInt(process.env.PROFILE_WORKER_CONCURRENCY || '5', 10),
    limiter: {
        max: 100,
        duration: 1000,
    },
};

export const createBusinessProfileWorker = (): Worker => {
    const worker = new Worker(
        QUEUE_NAMES.PROFILE_SYNC, 
        processProfileUpdate, 
        workerOptions
    );

    // Eliminamos la llamada que causaba el ReferenceError
    // updateWorkerHealth('business-profile-worker', QUEUE_NAMES.PROFILE_SYNC, true);
    
    worker.on('failed', (job, err) => {
        workerLogger.error({ jobId: job?.id, err }, 'Business Profile Job failed');
    });

    workerLogger.info({ queue: QUEUE_NAMES.PROFILE_SYNC }, 'Business Profile Sync Worker initialized');

    return worker;
};

export default createBusinessProfileWorker;