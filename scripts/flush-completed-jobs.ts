/**
 * 🧹 SELECTIVE FLUSH SCRIPT
 * Limpia la memoria de Redis eliminando solo los jobs completados y fallidos antiguos.
 * Mantiene a salvo los jobs en 'delay' (ventana de 20m) y los 'waiting'.
 */

import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';

async function selectiveFlush() {
    console.log('\n🧹 Iniciando limpieza selectiva de Redis...\n');
    
    const connection = getRedisConnection();
    const queues = Object.values(QUEUE_NAMES);

    try {
        for (const queueName of queues) {
            console.log(`🔍 Analizando cola: ${queueName}`);
            const queue = new Queue(queueName, { connection });

            // 1. Contar antes de borrar
            const completedCount = await queue.getCompletedCount();
            const failedCount = await queue.getFailedCount();
            const delayedCount = await queue.getDelayedCount(); // Estos NO se borran

            console.log(`   - Completados: ${completedCount}`);
            console.log(`   - Fallidos: ${failedCount}`);
            console.log(`   - 🛡️ En Delay (20m): ${delayedCount} (Protegidos)`);

            // 2. Limpieza de Jobs que ya cumplieron su ciclo (más de 1 min de antigüedad)
            // Borramos hasta 10,000 de golpe por seguridad
            await queue.clean(60000, 10000, 'completed');
            await queue.clean(60000, 10000, 'failed');

            console.log(`   ✅ Limpieza en ${queueName} realizada.\n`);
            
            await queue.close();
        }

        console.log('✨ Redis optimizado. La memoria RAM debería haber bajado.');

    } catch (error) {
        console.error('❌ Error durante la limpieza:', error);
    } finally {
        process.exit(0);
    }
}

selectiveFlush();