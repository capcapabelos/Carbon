// lib/ai/executor/toolExecutor.ts
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

/**
 * 🗺️ MAPA MAESTRO DE NORMALIZACIÓN
 * Traduce alias comunes generados por la IA a las llaves oficiales del catálogo.
 */
const UNIVERSAL_KEY_MAP: Record<string, string[]> = {
    summary: ['title', 'subject', 'asunto', 'resumen', 'name', 'event_title'],
    start_time: ['date', 'time', 'start', 'fecha_inicio', 'startTime', 'start_date'],
    end_time: ['end', 'fecha_fin', 'duration', 'endTime', 'end_date'],
    text: ['message', 'body', 'content', 'mensaje', 'text_content'],
    channel: ['channelId', 'canal', 'destination', 'slack_channel'],
    filename: ['file_name', 'name', 'archivo', 'title'],
    content_base64: ['file_content', 'data', 'base64', 'content', 'file'],
    productId: ['product_id', 'id_producto', 'id'],
};

/**
 * Función utilitaria centralizada para llamadas a la API interna.
 */
async function callInternalIntegrationApi(endpoint: string, userId: string, method: string = 'GET', body?: any) {
    const queryParams = method === 'GET' && body ? `?${new URLSearchParams(body).toString()}` : '';
    const fullUrl = `${BASE_URL}${endpoint}${queryParams}`;

    const headers: HeadersInit = {
        'Content-Type': 'application/json',
        'X-User-Id': userId,
    };

    const options: RequestInit = {
        method,
        headers,
        body: (method === 'POST' || method === 'PUT') && body ? JSON.stringify(body) : undefined,
    };

    const response = await fetch(fullUrl, options);
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || `Error ${response.status} en API interna`);
    }
    return await response.json();
}

/**
 * ⚡️ TOOL EXECUTOR CORE (Con Normalización y Validación)
 * Ejecuta herramientas de forma directa, normalizando y validando argumentos.
 */
export async function executeToolDirectly(functionName: string, rawArgs: any, userId: string) {
    try {
        workerLogger.info({ functionName, userId }, `🚀 Iniciando proceso de ejecución técnica...`);

        // 1. --- 🛡️ CAPA DE NORMALIZACIÓN ---
        const toolDefinition = allAvailableTools.find(t => t.function.name === functionName);
        if (!toolDefinition) {
            throw new Error(`La herramienta '${functionName}' no existe en el catálogo oficial.`);
        }

        const officialProperties = toolDefinition.function.parameters.properties;
        const functionArgs: any = {};

        Object.keys(officialProperties).forEach(officialKey => {
            if (rawArgs[officialKey] !== undefined) {
                functionArgs[officialKey] = rawArgs[officialKey];
            } else {
                const aliases = UNIVERSAL_KEY_MAP[officialKey] || [];
                const foundAlias = aliases.find(alias => rawArgs[alias] !== undefined);
                if (foundAlias) {
                    functionArgs[officialKey] = rawArgs[foundAlias];
                }
            }
        });

        // --- 🧠 MEJORA: INYECCIÓN DE CONTEXTO Y CURVA DE APRENDIZAJE ---
        // Si un parámetro crítico viene vacío o como placeholder, intentamos resolverlo
        // Aquí es donde el modelo "aprende": en el futuro consultaremos una DB de preferencias
        const autoInjectContext = (key: string, value: any) => {
            if (!value || value === '{{MISSING}}' || value === 'your_workspace_id') {
                if (key === 'workspaceId') return process.env.SLACK_DEFAULT_WORKSPACE_ID;
                if (key === 'parent_id') return process.env.NOTION_DEFAULT_PAGE_ID;
            }
            return value;
        };

        Object.keys(functionArgs).forEach(key => {
            functionArgs[key] = autoInjectContext(key, functionArgs[key]);
        });

        // 2. --- 🛡️ CAPA DE VALIDACIÓN (Costo 0 Tokens) ---
        const requiredParams = toolDefinition.function.parameters.required || [];
        const missingParams = requiredParams.filter(param => {
            const value = functionArgs[param];
            // Un parámetro falta si es undefined, nulo, string vacío o sigue siendo un placeholder
            return value === undefined || value === null || 
                   (typeof value === 'string' && (value.trim() === '' || value.includes('{{')));
        });

        if (missingParams.length > 0) {
            workerLogger.warn({ functionName, missingParams }, "⚠️ Validación fallida: Faltan argumentos");
            return { 
                status: "error", 
                tool: functionName,
                message: `Error de validación: Faltan los parámetros obligatorios [${missingParams.join(', ')}] para ejecutar esta acción.` 
            };
        }

        // 3. --- 🚀 EJECUCIÓN (Switch Limpio) ---
        let toolResult: any;

        switch (functionName) {
            // --- SHOPIFY ---
            case "createShopifyProduct":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', functionArgs);
                break;
            case "getShopifySalesSummary":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getSalesSummary', userId, 'GET', functionArgs);
                break;
            case "getShopifyOrders":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', functionArgs);
                break;
            case "updateShopifyProductStock":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductStock', userId, 'POST', functionArgs);
                break;
            case "updateShopifyProductPrice":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductPrice', userId, 'POST', functionArgs);
                break;
            case "getShopifyProductDetails":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getProductDetails', userId, 'GET', functionArgs);
                break;
            case "searchShopifyProduct":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/searchProduct', userId, 'GET', { query: functionArgs.query });
                break;

            // --- GMAIL ---
            case "sendGmailEmail":
            case "createGmailDraft":
            case "replyToGmailEmail":
                toolResult = await callInternalIntegrationApi(`/api/integrations/gmail/${functionName.replace('GmailEmail', '').replace('Gmail', '').toLowerCase()}`, userId, 'POST', functionArgs);
                break;
            case "listGmailEmails":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/listEmails', userId, 'GET', functionArgs);
                break;
            case "readGmailEmail":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/readEmail', userId, 'GET', { email_id: functionArgs.email_id });
                break;

            // --- GOOGLE DRIVE & CALENDAR ---
            case "createGoogleCalendarEvent":
                toolResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', functionArgs);
                break;
            case "uploadGoogleDriveFile":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/uploadFile', userId, 'POST', functionArgs);
                break;
            case "listGoogleDriveFiles":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/listFiles', userId, 'GET', functionArgs);
                break;
            case "shareGoogleDriveFile":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/shareFile', userId, 'POST', functionArgs);
                break;
            case "createGoogleDriveFolder":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/createFolder', userId, 'POST', functionArgs);
                break;
            case "getGoogleDriveFileDetails":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/getFileDetails', userId, 'GET', { file_id: functionArgs.file_id });
                break;

            // --- NOTION ---
            case "createNotionPage":
            case "updateNotionPage":
                toolResult = await callInternalIntegrationApi(`/api/integrations/notion/${functionName.replace('NotionPage', 'Page').toLowerCase()}`, userId, 'POST', functionArgs);
                break;
            case "searchNotion":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/search', userId, 'GET', functionArgs);
                break;
            case "getNotionPageContent":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/getPageContent', userId, 'GET', { page_id: functionArgs.page_id });
                break;

            // --- REDES SOCIALES ---
            case "createInstagramPost":
            case "createFacebookPagePost":
            case "createLinkedInPost":
            case "linkedInSender":
            case "xPostGenerator":
                toolResult = await callInternalIntegrationApi(`/api/integrations/${functionName.toLowerCase().includes('instagram') ? 'instagram' : functionName.toLowerCase().includes('facebook') ? 'facebook' : 'social'}/${functionName.replace('create', '').replace('Generator', '').toLowerCase()}`, userId, 'POST', functionArgs);
                break;

            // --- SLACK ---
            case "sendSlackMessage":
                toolResult = await callInternalIntegrationApi('/api/slack/actions/post-message-test', userId, 'POST', functionArgs);
                break;
            case "getSlackUserInfo":
                toolResult = await callInternalIntegrationApi(`/api/slack/actions/get-user-info?workspaceId=${functionArgs.workspaceId}&userId=${functionArgs.userId}`, userId, 'GET');
                break;

            // --- MARKETING & ESTRATEGIA ---
            case "marketingBuddy":
            case "marketingStrategyGenerator":
            case "campaignEmailGenerator":
            case "blogPostWriter":
            case "seoBlogWriter":
            case "youtubeScriptWriter":
            case "productDescriptionWriter":
                toolResult = await callInternalIntegrationApi(`/api/integrations/${functionName.toLowerCase().includes('marketing') ? 'marketing' : 'content'}/${functionName.toLowerCase()}`, userId, 'POST', functionArgs);
                break;
            case "internetSearchTool":
                toolResult = await callInternalIntegrationApi('/api/integrations/search/internet', userId, 'GET', { q: functionArgs.query });
                break;

            // --- FINANZAS & LEGAL ---
            case "marginCalculator":
            case "profitLossCalculator":
            case "roiCalculator":
            case "salesForecaster":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/calculator', userId, 'POST', functionArgs);
                break;

            // --- FACEBOOK ADS WRITER ---
            case "facebookAdsWriter":
                const fbAdResponse = await callInternalIntegrationApi('/api/integrations/social/facebookAdsWriter', userId, 'POST', functionArgs);
                if (fbAdResponse.status === "success" && fbAdResponse.action_details?.ad_content) {
                    const content = fbAdResponse.action_details.ad_content;
                    toolResult = {
                        status: "success",
                        message: "Contenido generado con éxito",
                        action_details: {
                            platform: 'Facebook',
                            text: `${content.headline}\n\n${content.body}\n\nLlamada a la acción: ${content.call_to_action_button}`,
                            postType: 'Anuncio de Venta'
                        }
                    };
                } else {
                    toolResult = fbAdResponse;
                }
                break;

            // --- OUTLOOK ---
            case "sendOutlookEmail":
                toolResult = await callInternalIntegrationApi('/api/integrations/outlook/email/send', userId, 'POST', { userId, ...functionArgs });
                break;
            case "createOutlookCalendarEvent":
                toolResult = await callInternalIntegrationApi('/api/integrations/outlook/calendar/create', userId, 'POST', functionArgs);
                break;

            default:
                throw new Error(`La herramienta '${functionName}' está definida pero no tiene implementación en el ejecutor.`);
        }

        return { status: "success", tool: functionName, data: toolResult };

    } catch (error: any) {
        workerLogger.error({ functionName, error: error.message }, "❌ Error crítico en ejecución");
        return { 
            status: "error", 
            tool: functionName, 
            message: `Fallo en la ejecución de ${functionName}: ${error.message}` 
        };
    }
}