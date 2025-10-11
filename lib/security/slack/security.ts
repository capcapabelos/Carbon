// lib/slack/security.ts

/**
 * PLACEHOLDER: Función que, en su implementación final, verifica que la solicitud 
 * POST de Slack es auténtica usando el "Signing Secret" de tu App.
 * * @param request El objeto Request de Next.js.
 * @returns true (Temporalmente)
 */
export function verifySlackRequest(request: Request): boolean {
    // ⚠️ IMPLEMENTACIÓN PENDIENTE: Por motivos de seguridad real, esta función
    // debe verificar las cabeceras 'X-Slack-Signature' y 'X-Slack-Request-Timestamp'
    // contra tu SLACK_SIGNING_SECRET.

    // Devuelve TRUE temporalmente para permitir la compilación y pruebas locales.
    return true; 
}