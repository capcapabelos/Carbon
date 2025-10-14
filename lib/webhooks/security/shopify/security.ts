// lib/shopify/security.ts
import * as crypto from 'crypto';
import { Request } from 'next/server';

// 🔑 CLAVE: Ahora usamos SHOPIFY_API_SECRET para la verificación del webhook.
// Este valor debe ser el "Client Secret" de tu aplicación.
const SHOPIFY_WEBHOOK_SECRET = process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * ESTA FUNCIÓN ES CRÍTICA PARA LA SEGURIDAD DE SUS WEBHOOKS.
 * @param request El objeto Request de Next.js.
 * @param rawBody El cuerpo RAW (String) de la petición, necesario para la verificación del hash.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
export function verifyShopifyWebhook(request: Request, rawBody: string): boolean {
    if (!SHOPIFY_WEBHOOK_SECRET) {
        console.error('🚨 [SHOPIFY_SECURITY] ERROR: SHOPIFY_API_SECRET no configurado para la verificación del webhook.');
        // Fallo de seguridad si el secreto falta
        return false; 
    }

    // 1. Obtener la firma enviada por Shopify
    const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
    if (!hmacHeader) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Advertencia: Falta la cabecera X-Shopify-Hmac-Sha256.');
        return false;
    }

    // 2. Crear el hash esperado (HMAC-SHA256) usando el cuerpo crudo (rawBody)
    const generatedHash = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        .update(rawBody)
        .digest('base64');

    // 3. Comparar de forma segura (timing-safe)
    
    // Convertimos ambos a Buffer para usar la función segura.
    // Shopify envía el hash en Base64
    const receivedBuffer = Buffer.from(hmacHeader, 'base64'); 
    const expectedBuffer = Buffer.from(generatedHash, 'base64');

    // Se recomienda comparar los buffers usando timingSafeEqual para prevenir ataques de tiempo.
    if (receivedBuffer.length !== expectedBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        return false;
    }

    try {
        // La comparación segura es la única forma de garantizar la autenticidad
        return crypto.timingSafeEqual(receivedBuffer, expectedBuffer); 
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        // Fallar de forma segura si hay un error en la comparación.
        return false;
    }
}