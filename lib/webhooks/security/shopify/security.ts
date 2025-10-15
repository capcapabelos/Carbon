// ./lib/webhooks/security/shopify/security.ts

import * as crypto from 'crypto';
// Ya no necesitamos la importación de NextRequest, el tipo global 'Request' funciona.

const SHOPIFY_WEBHOOK_SECRET = process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * @param request El objeto Request (para la cabecera).
 * @param rawBody El cuerpo RAW (String) de la petición.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
export function verifyShopifyWebhook(request: Request, rawBody: string): boolean {
    if (!SHOPIFY_WEBHOOK_SECRET) {
        console.error('🚨 [SHOPIFY_SECURITY] ERROR: SHOPIFY_API_SECRET no configurado para la verificación del webhook.');
        return false; 
    }

    // 1. Obtener la firma enviada por Shopify
    const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
    if (!hmacHeader) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Advertencia: Falta la cabecera X-Shopify-Hmac-Sha256.');
        return false;
    }

    // 2. Crear el Buffer del cuerpo crudo (sin intentar eliminar el whitespace aquí)
    // Usamos el Buffer del cuerpo RAW que recibimos de request.text().
    const bodyBuffer = Buffer.from(rawBody, 'utf8'); 

    // 3. Crear el hash esperado (HMAC-SHA256)
    const expectedBuffer = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        .update(bodyBuffer) // Usamos el buffer directamente
        .digest(); 

    // 4. Crear el Buffer del hash recibido
    // Decodifica la cadena Base64 recibida de Shopify a su Buffer binario
    const receivedBuffer = Buffer.from(hmacHeader, 'base64'); 

    // 5. Comparar de forma segura (timing-safe)
    
    if (receivedBuffer.length !== expectedBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        return false;
    }

    try {
        const isValid = crypto.timingSafeEqual(receivedBuffer, expectedBuffer); 
        
        if (!isValid) {
             // 🚨 DEBUG CRÍTICO: Si el secreto es correcto, el problema está aquí.
             console.warn('❌ [SHOPIFY_SECURITY] FALLO DE FIRMA. El hash calculado NO coincide con el recibido.');
        }
        
        return isValid;
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        return false;
    }
}