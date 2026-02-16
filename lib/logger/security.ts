import * as crypto from 'crypto';
import { NextRequest } from 'next/server';

// 🔑 CLAVE: Usamos SHOPIFY_API_SECRET (Client Secret) para la verificación del webhook.
const SHOPIFY_SECRET = process.env.SHOPIFY_API_SECRET; 

/**
 * Verifica la firma HMAC-SHA256 de Shopify contenida en la cabecera 'x-shopify-hmac-sha256'.
 * @param request El objeto Request (para la cabecera).
 * @param rawBody El cuerpo RAW (String) de la petición.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
export function verifyShopifyWebhook(request: NextRequest, rawBody: string): boolean {
    // 🚨 Verificación de que el secreto está configurado.
    if (!SHOPIFY_SECRET) {
        console.error('🚨 [SHOPIFY_SECURITY] ERROR: SHOPIFY_API_SECRET no configurado. Necesario para la verificación del webhook.');
        return false; 
    }
    
    // --- REGISTROS DE DEPURACIÓN (Añadidos para diagnóstico) ---
    console.log(`🔐 [SHOPIFY_SECURITY] Using secret: ${SHOPIFY_SECRET.substring(0, 4)}...${SHOPIFY_SECRET.slice(-4)}`);
    console.log(`🔐 [SHOPIFY_SECURITY] Initial Raw body length: ${rawBody.length} bytes`);
    
    // 1. Obtener la firma enviada por Shopify
    const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
    if (!hmacHeader) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Advertencia: Falta la cabecera X-Shopify-Hmac-Sha256.');
        return false;
    }

    // ⭐ PASO CRÍTICO: Limpieza del cuerpo RAW (rawBody)
    // 1. Quitar el carácter BOM (Byte Order Mark), que a veces se añade
    // 2. Usar trim() para asegurar que no hay espacios en blanco iniciales o finales invisibles.
    let cleanRawBody = rawBody;
    if (cleanRawBody.charCodeAt(0) === 0xFEFF) { 
        cleanRawBody = cleanRawBody.substring(1);
        console.warn('⚠️ [SHOPIFY_SECURITY] BOM character detected and removed.');
    }
    // NOTA: No hacemos .trim() aquí para no romper el HMAC si Shopify incluyó intencionalmente newlines.
    // Usaremos el cuerpo sin el posible BOM.

    // 2. Crear el hash esperado (HMAC-SHA256) usando el cuerpo crudo limpio
    // CRÍTICO: El cuerpo debe usarse exactamente como se recibe, con codificación UTF-8.
    const generatedHashBuffer = crypto
        .createHmac('sha256', SHOPIFY_SECRET) 
        .update(cleanRawBody, 'utf8') // Usamos cleanRawBody
        .digest();

    // 3. Crear el Buffer del hash recibido
    // Decodifica la cadena Base64 recibida de Shopify a su Buffer binario.
    const receivedBuffer = Buffer.from(hmacHeader, 'base64');

    // 4. Comparar de forma segura (timing-safe) 
    if (receivedBuffer.length !== generatedHashBuffer.length) {
        console.warn('⚠️ [SHOPIFY_SECURITY] Longitud de la firma no coincide.');
        console.warn(`  Recibido: ${receivedBuffer.length} bytes, Esperado: ${generatedHashBuffer.length} bytes`);
        console.error(`  HMAC recibido (base64): ${hmacHeader}`);
        console.error(`  HMAC calculado (base64): ${generatedHashBuffer.toString('base64')}`);
        return false;
    }

    try {
        const isValid = crypto.timingSafeEqual(receivedBuffer, generatedHashBuffer);
        
        if (!isValid) {
            console.error('❌ [SHOPIFY_SECURITY] SIGNATURE FAILURE. Calculated hash does NOT match the received one.');
            console.error(`  HMAC recibido (base64): ${hmacHeader}`);
            console.error(`  HMAC calculado (base64): ${generatedHashBuffer.toString('base64')}`);
        } else {
            console.log('✅ [SHOPIFY_SECURITY] Signature verified successfully.');
        }
        
        return isValid;
    } catch (e) {
        console.error('🚨 [SHOPIFY_SECURITY] Error al comparar firmas (timingSafeEqual falló).', e);
        return false;
    }
}