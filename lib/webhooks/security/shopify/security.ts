// ./lib/webhooks/security/shopify/security.ts

import * as crypto from 'crypto';
// 🚨 CORRECCIÓN: Importamos el tipo NextRequest, que sí es exportado por 'next/server'.
// Si solo usas las propiedades estándar, podrías no importar nada y usar el tipo global 'Request',
// pero NextRequest es más preciso en el contexto de la App Router.
import { NextRequest } from 'next/server'; 

// Obtenemos la clave secreta de las variables de entorno
const SHOPIFY_WEBHOOK_SECRET = process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * @param request El objeto Request (usamos NextRequest para tipado).
 * @param rawBody El cuerpo RAW (String) de la petición HTTP.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
export function verifyShopifyWebhook(request: NextRequest, rawBody: string): boolean {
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

    // 2. Crear el Buffer del cuerpo crudo
    const bodyBuffer = Buffer.from(rawBody, 'utf8'); 

    // 3. Crear el hash esperado (HMAC-SHA256)
    const expectedBuffer = crypto
        .createHmac('sha256', SHOPIFY_WEBHOOK_SECRET)
        .update(bodyBuffer) // Usamos el buffer del cuerpo RAW
        .digest(); 

    // 4. Crear el Buffer del hash recibido
    const receivedBuffer = Buffer.from(hmacHeader, 'base64'); 

    // 5. Comparar de forma segura (timing-safe)
    
    if (receivedBuffer.length !== expectedBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        return false;
    }

    try {
        const isValid = crypto.timingSafeEqual(receivedBuffer, expectedBuffer); 
        
        if (!isValid) {
            console.warn('❌ [SHOPIFY_SECURITY] FALLO DE FIRMA. El hash calculado NO coincide con el recibido.');
            
            // DEBUG TEMPORAL (Mantener solo si es necesario para el error 401)
            // console.log('HMAC Recibido (Shopify, Hex):', receivedBuffer.toString('hex'));
            // console.log('HMAC Calculado (Tu Código, Hex):', expectedBuffer.toString('hex'));a
        }
        
        return isValid;
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        return false;
    }
}