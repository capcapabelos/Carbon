// lib/shopify/security.ts
import * as crypto from 'crypto';
import { NextRequest } from 'next/server';

// 🔑 CLAVE: Usamos SHOPIFY_WEBHOOK_SECRET para la verificación del webhook.
// Este es el secreto específico que Shopify proporciona cuando creas un webhook.
// IMPORTANTE: Este es DIFERENTE del SHOPIFY_API_SECRET (Client Secret usado para OAuth).
// Si no tienes SHOPIFY_WEBHOOK_SECRET configurado, fallback a SHOPIFY_API_SECRET (para compatibilidad).
const SHOPIFY_WEBHOOK_SECRET = process.env.SHOPIFY_WEBHOOK_SECRET || process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * @param request El objeto Request (para la cabecera).
 * @param rawBody El cuerpo RAW (String) de la petición.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
export function verifyShopifyWebhook(request: NextRequest, rawBody: string): boolean {
    if (!SHOPIFY_WEBHOOK_SECRET) {
        console.error('🚨 [SHOPIFY_SECURITY] ERROR: SHOPIFY_WEBHOOK_SECRET (or SHOPIFY_API_SECRET) no configurado para la verificación del webhook.');
        console.error('   Configura SHOPIFY_WEBHOOK_SECRET en tu archivo .env con el secreto del webhook de Shopify.');
        // Fallo de seguridad si el secreto falta
        return false; 
    }
    
    // console.log(`🔐 [SHOPIFY_SECURITY] Using webhook secret (${SHOPIFY_WEBHOOK_SECRET.substring(0, 8)}...) for verification`);
    // console.log(`🔐 [SHOPIFY_SECURITY] Raw body length: ${rawBody.length} bytes`);
    // console.log(`🔐 [SHOPIFY_SECURITY] Raw body first 100 chars: ${rawBody.substring(0, 100)}`);


    // 1. Obtener la firma enviada por Shopify
    const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
    if (!hmacHeader) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Advertencia: Falta la cabecera X-Shopify-Hmac-Sha256.');
        return false;
    }

    // 2. Crear el hash esperado (HMAC-SHA256) usando el cuerpo crudo (rawBody)
    // CRITICAL: The body must be used exactly as received (raw bytes), not parsed JSON
    // Generamos el hash como Buffer primero
    // Try creating the HMAC with the raw body as-is (most reliable method)
    const generatedHashBuffer = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        .update(rawBody, 'utf8')
        .digest();

    // Alternative approach using Buffer (try both to be safe)
    const generatedHashBufferAlt = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        .update(Buffer.from(rawBody, 'utf8'))
        .digest();

    // 4. Crear el Buffer del hash recibido
    // Decodifica la cadena Base64 recibida de Shopify a su Buffer binario
    // Shopify envía el hash en Base64, lo decodificamos a Buffer
    const receivedBuffer = Buffer.from(hmacHeader, 'base64');

    // 5. Comparar de forma segura (timing-safe) 

    // Se recomienda comparar los buffers usando timingSafeEqual para prevenir ataques de tiempo.
    if (receivedBuffer.length !== generatedHashBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        console.warn(`   Recibido: ${receivedBuffer.length} bytes, Esperado: ${generatedHashBuffer.length} bytes`);
        console.warn(`   HMAC recibido (base64): ${hmacHeader}`);
        console.warn(`   HMAC calculado (base64): ${generatedHashBuffer.toString('base64')}`);
        return false;
    }

    try {
        // Try the primary method first
        let isValid = crypto.timingSafeEqual(receivedBuffer, generatedHashBuffer);
        
        // If primary fails, try alternative buffer method
        if (!isValid) {
            console.warn('⚠️ [SHOPIFY_SECURITY] Primary verification failed, trying alternative method...');
            try {
                isValid = crypto.timingSafeEqual(receivedBuffer, generatedHashBufferAlt);
                if (isValid) {
                    console.log('✅ [SHOPIFY_SECURITY] Signature verified using alternative method.');
                }
            } catch (altError) {
                console.error('⚠️ [SHOPIFY_SECURITY] Alternative method also failed.');
            }
        }
        
        if (!isValid) {
            console.error('❌ [SHOPIFY_SECURITY] SIGNATURE FAILURE. Calculated hash does NOT match the received one.');
            console.error(`   HMAC recibido (base64): ${hmacHeader}`);
            console.error(`   HMAC calculado (base64): ${generatedHashBuffer.toString('base64')}`);
            console.error(`   HMAC calculado ALT (base64): ${generatedHashBufferAlt.toString('base64')}`);
            console.error(`   Body length: ${rawBody.length} bytes`);
            console.error(`   ⚠️ MOST LIKELY CAUSE: You are using SHOPIFY_API_SECRET instead of SHOPIFY_WEBHOOK_SECRET`);
            console.error(`   📖 See SHOPIFY_WEBHOOK_FIX.md for instructions on getting the correct secret`);
        } else {
            console.log('✅ [SHOPIFY_SECURITY] Signature verified successfully.');
        }
        
        return isValid;
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        return false;
    }
}