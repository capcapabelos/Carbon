// flush.js
const Redis = require('ioredis');

// Ajusta la URL si usas una remota (Upstash), si no, por defecto es localhost
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

const redis = new Redis(redisUrl);

async function cleanRedis() {
    console.log('⏳ Conectando a Redis...');
    try {
        await redis.flushall();
        console.log('✅ ¡Idempotencia reseteada! Redis está limpio.');
    } catch (err) {
        console.error('❌ Error:', err);
    } finally {
        redis.disconnect();
        process.exit(0);
    }
}

cleanRedis();
