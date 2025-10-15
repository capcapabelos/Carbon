import * as crypto from 'crypto';
import { Request } from 'next/server';

const SHOPIFY_WEBHOOK_SECRET = process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * @param request El objeto Request de Next.js (para la cabecera).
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

    // 💡 MEJORA 1: Eliminar posibles whitespace (espacios, saltos de línea) invisibles al inicio/final.
    // Shopify no debería enviarlos, pero el entorno de la request puede agregarlos.
    const cleanedRawBody = rawBody.trim();

    // 2. Crear el hash esperado (HMAC-SHA256) usando el cuerpo crudo limpio
    const expectedBuffer = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        // 💡 MEJORA 2: Especificar explícitamente la codificación 'utf8' para consistencia
        .update(cleanedRawBody, 'utf8') 
        .digest(); // ⬅️ Obtener el Buffer binario (Raw Buffer)

    // 3. Crear el Buffer del hash recibido
    // Decodifica la cadena Base64 recibida de Shopify a su Buffer binario correspondiente
    const receivedBuffer = Buffer.from(hmacHeader, 'base64'); 

    // 4. Comparar de forma segura (timing-safe)
    
    if (receivedBuffer.length !== expectedBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        return false;
    }

    try {
        const isValid = crypto.timingSafeEqual(receivedBuffer, expectedBuffer); 
        
        if (!isValid) {
            console.warn('❌ [SHOPIFY_SECURITY] FALLO DE FIRMA. El hash calculado no coincide con el recibido.');
        }
        
        return isValid;
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        return false;
    }
}