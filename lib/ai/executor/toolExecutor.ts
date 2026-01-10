// lib/ai/executor/toolExecutor.ts
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

/**
 * 🗺️ MAPA MAESTRO DE NORMALIZACIÓN
 * Traduce alias comunes generados por la IA a las llaves oficiales del catálogo.
 * Se han reforzado los alias para archivos y contenido para asegurar la compatibilidad con Drive.
 */
const UNIVERSAL_KEY_MAP: Record<string, string[]> = {
    summary: ['title', 'subject', 'asunto', 'resumen', 'name', 'event_title'],
    start_time: ['date', 'time', 'start', 'fecha_inicio', 'startTime', 'start_date'],
    end_time: ['end', 'fecha_fin', 'duration', 'endTime', 'end_date'],
    text: ['message', 'body', 'content', 'mensaje', 'text_content'],
    channel: ['channelId', 'canal', 'destination', 'slack_channel'],
    filename: ['file_name', 'name', 'archivo', 'title'],
    // 🟢 Mejora crítica: Agregados alias 'body_base64' y 'file_data' para capturar salidas de otros pasos
    content_base64: ['file_content', 'data', 'base64', 'content', 'file', 'body_base64', 'file_data'],
    productId: ['product_id', 'id_producto', 'id'],
    // 🟢 Mejora crítica: Normalización para MIME types
    mime_type: ['type', 'contentType', 'file_type', 'extension']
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

        // --- 🧠 MEJORA: INYECCIÓN DE CONTEXTO ---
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

        // 2. --- 🛡️ CAPA DE VALIDACIÓN ---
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

        // 3. --- 🚀 EJECUCIÓN (Switch Desglosado) ---
        let toolResult: any;

        try {
            switch (functionName) {
                case "createShopifyProduct": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', functionArgs); break;
                case "getShopifySalesSummary": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getSalesSummary', userId, 'GET', functionArgs); break;
                case "getShopifyOrders": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', functionArgs); break;
                case "updateShopifyProductStock": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductStock', userId, 'POST', functionArgs); break;
                case "updateShopifyProductPrice": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductPrice', userId, 'POST', functionArgs); break;
                case "getShopifyProductDetails": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getProductDetails', userId, 'GET', functionArgs); break;
                case "searchShopifyProduct": toolResult = await callInternalIntegrationApi('/api/integrations/shopify/searchProduct', userId, 'GET', functionArgs); break;
                case "sendGmailEmail": toolResult = await callInternalIntegrationApi('/api/integrations/gmail/sendEmail', userId, 'POST', functionArgs); break;
                case "listGmailEmails": toolResult = await callInternalIntegrationApi('/api/integrations/gmail/listEmails', userId, 'GET', functionArgs); break;
                case "readGmailEmail": toolResult = await callInternalIntegrationApi('/api/integrations/gmail/readEmail', userId, 'GET', functionArgs); break;
                case "createGmailDraft": toolResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', functionArgs); break;
                case "replyToGmailEmail": toolResult = await callInternalIntegrationApi('/api/integrations/gmail/replyToEmail', userId, 'POST', functionArgs); break;
                case "createGoogleCalendarEvent": toolResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', functionArgs); break;
                case "uploadGoogleDriveFile": toolResult = await callInternalIntegrationApi('/api/integrations/drive/uploadFile', userId, 'POST', functionArgs); break;
                case "listGoogleDriveFiles": toolResult = await callInternalIntegrationApi('/api/integrations/drive/listFiles', userId, 'GET', functionArgs); break;
                case "shareGoogleDriveFile": toolResult = await callInternalIntegrationApi('/api/integrations/drive/shareFile', userId, 'POST', functionArgs); break;
                case "createGoogleDriveFolder": toolResult = await callInternalIntegrationApi('/api/integrations/drive/createFolder', userId, 'POST', functionArgs); break;
                case "getGoogleDriveFileDetails": toolResult = await callInternalIntegrationApi('/api/integrations/drive/getFileDetails', userId, 'GET', functionArgs); break;
                case "createNotionPage": toolResult = await callInternalIntegrationApi('/api/integrations/notion/createPage', userId, 'POST', functionArgs); break;
                case "updateNotionPage": toolResult = await callInternalIntegrationApi('/api/integrations/notion/updatePage', userId, 'POST', functionArgs); break;
                case "searchNotion": toolResult = await callInternalIntegrationApi('/api/integrations/notion/search', userId, 'GET', functionArgs); break;
                case "getNotionPageContent": toolResult = await callInternalIntegrationApi('/api/integrations/notion/getPageContent', userId, 'GET', functionArgs); break;
                case "createInstagramPost": toolResult = await callInternalIntegrationApi('/api/integrations/instagram/createPost', userId, 'POST', functionArgs); break;
                case "getInstagramPostInsights": toolResult = await callInternalIntegrationApi('/api/integrations/instagram/getPostInsights', userId, 'GET', functionArgs); break;
                case "createFacebookPagePost": toolResult = await callInternalIntegrationApi('/api/integrations/facebook/createPagePost', userId, 'POST', functionArgs); break;
                case "getFacebookPageInsights": toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getFacebookPageInsights', userId, 'GET', functionArgs); break;
                case "getFacebookPageDetails": toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageDetails', userId, 'GET', functionArgs); break;
                case "listFacebookManagedPages": toolResult = await callInternalIntegrationApi('/api/integrations/facebook/listManagedPages', userId, 'GET'); break;
                case "createLinkedInPost": toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/createPost', userId, 'POST', functionArgs); break;
                case "getLinkedInPersonalProfile": toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getPersonalProfile', userId, 'GET'); break;
                case "getLinkedInOrganizationDetails": toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getOrganizationDetails', userId, 'GET', functionArgs); break;
                case "listLinkedInManagedOrganizations": toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/listManagedOrganizations', userId, 'GET'); break;
                case "customerChatResponder": toolResult = await callInternalIntegrationApi('/api/integrations/customer/chatResponder', userId, 'POST', functionArgs); break;
                case "customerEmailResponder": toolResult = await callInternalIntegrationApi('/api/integrations/customer/emailResponder', userId, 'POST', functionArgs); break;
                case "sendSlackMessage": toolResult = await callInternalIntegrationApi('/api/slack/actions/post-message-test', userId, 'POST', functionArgs); break;
                case "getSlackUserInfo": toolResult = await callInternalIntegrationApi(`/api/slack/actions/get-user-info?workspaceId=${functionArgs.workspaceId}&userId=${functionArgs.userId}`, userId, 'GET'); break;
                case "getSlackFileInfo": toolResult = await callInternalIntegrationApi(`/api/integrations/slack/actions/get-file-info?userId=${functionArgs.userId}&fileId=${functionArgs.fileId}`, userId, 'GET'); break;
                case "supportReportCreator": toolResult = await callInternalIntegrationApi('/api/integrations/support/reportCreator', userId, 'POST', functionArgs); break;
                case "faqGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/content/faqGenerator', userId, 'POST', functionArgs); break;
                case "productManualGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/product/manualGenerator', userId, 'POST', functionArgs); break;
                case "scheduleCreator": toolResult = await callInternalIntegrationApi('/api/integrations/productivity/scheduleCreator', userId, 'POST', functionArgs); break;
                case "imageGeneration": toolResult = await callInternalIntegrationApi('/api/integrations/image/generate', userId, 'POST', functionArgs); break;
                case "marketingBuddy": toolResult = await callInternalIntegrationApi('/api/integrations/marketing/marketingBuddy', userId, 'POST', functionArgs); break;
                case "productPageOptimizer": toolResult = await callInternalIntegrationApi('/api/integrations/ecommerce/productPageOptimizer', userId, 'POST', functionArgs); break;
                case "seoAuditor": toolResult = await callInternalIntegrationApi('/api/integrations/seo/auditor', userId, 'POST', functionArgs); break;
                case "brandGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/marketing/brandGenerator', userId, 'POST', functionArgs); break;
                case "marketingStrategyGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/marketing/marketingStrategyGenerator', userId, 'POST', functionArgs); break;
                case "campaignEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/campaignEmailGenerator', userId, 'POST', functionArgs); break;
                case "internetSearchTool": toolResult = await callInternalIntegrationApi('/api/integrations/search/internet', userId, 'GET', { q: functionArgs.query }); break;
                case "contentEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/contentEmailGenerator', userId, 'POST', functionArgs); break;
                case "welcomeFlowEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/welcomeFlowEmailGenerator', userId, 'POST', functionArgs); break;
                case "postPurchaseFlowEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator', userId, 'POST', functionArgs); break;
                case "abandonedCartEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/abandonedCartEmailGenerator', userId, 'POST', functionArgs); break;
                case "winBackFlowEmailGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/winBackFlowEmailGenerator', userId, 'POST', functionArgs); break;
                case "facebookAdsWriter": 
                    const fbRes = await callInternalIntegrationApi('/api/integrations/social/facebookAdsWriter', userId, 'POST', functionArgs);
                    if (fbRes.status === "success") return { type: 'modal_action', functionName, arguments: functionArgs, result: fbRes };
                    toolResult = fbRes; break;
                case "xPostGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/social/xPostGenerator', userId, 'POST', functionArgs); break;
                case "tikTokWriter": toolResult = await callInternalIntegrationApi('/api/integrations/social/tikTokWriter', userId, 'POST', functionArgs); break;
                case "socialMediaStrategy": toolResult = await callInternalIntegrationApi('/api/integrations/social/socialMediaStrategy', userId, 'POST', functionArgs); break;
                case "viralTrendFinder": toolResult = await callInternalIntegrationApi('/api/integrations/marketing/viralTrendFinder', userId, 'POST', functionArgs); break;
                case "blogPostWriter": toolResult = await callInternalIntegrationApi('/api/integrations/content/blogPostWriter', userId, 'POST', functionArgs); break;
                case "seoBlogWriter": toolResult = await callInternalIntegrationApi('/api/integrations/seo/seoBlogWriter', userId, 'POST', functionArgs); break;
                case "youtubeScriptWriter": toolResult = await callInternalIntegrationApi('/api/integrations/content/youtubeScriptWriter', userId, 'POST', functionArgs); break;
                case "productDescriptionWriter": toolResult = await callInternalIntegrationApi('/api/integrations/product/productDescriptionWriter', userId, 'POST', functionArgs); break;
                case "productLauncher": toolResult = await callInternalIntegrationApi('/api/integrations/product/productLauncher', userId, 'POST', functionArgs); break;
                case "targetAudienceAnalyzer": toolResult = await callInternalIntegrationApi('/api/integrations/marketing/targetAudienceAnalyzer', userId, 'POST', functionArgs); break;
                case "salesContractGenerator": toolResult = await callInternalIntegrationApi('/api/integrations/sales/salesContractGenerator', userId, 'POST', functionArgs); break;
                case "investorUpdatesEmailWriter": toolResult = await callInternalIntegrationApi('/api/integrations/investor/investorUpdatesEmailWriter', userId, 'POST', functionArgs); break;
                case "reelsScriptWriter": toolResult = await callInternalIntegrationApi('/api/integrations/social/reelsScriptWriter', userId, 'POST', functionArgs); break;
                case "marginCalculator": toolResult = await callInternalIntegrationApi('/api/integrations/finance/marginCalculator', userId, 'POST', functionArgs); break;
                case "sendOutlookEmail": toolResult = await callInternalIntegrationApi('/api/integrations/microsoft/email/send', userId, 'POST', { userId, ...functionArgs }); break;
                case "createOutlookCalendarEvent": toolResult = await callInternalIntegrationApi('/api/integrations/microsoft/calendar/create', userId, 'POST', functionArgs); break;
                case "listOutlookEmails": toolResult = await callInternalIntegrationApi(`/api/integrations/microsoft/email/list?userId=${userId}&filter=${functionArgs.filter || ''}`, userId, 'GET'); break;
                case "profitLossCalculator": toolResult = await callInternalIntegrationApi('/api/integrations/finance/profitLossCalculator', userId, 'POST', functionArgs); break;
                case "roiCalculator": toolResult = await callInternalIntegrationApi('/api/integrations/finance/roiCalculator', userId, 'POST', functionArgs); break;
                case "salesForecaster": toolResult = await callInternalIntegrationApi('/api/integrations/finance/salesForecaster', userId, 'POST', functionArgs); break;
                case "financialReporter": toolResult = await callInternalIntegrationApi('/api/integrations/finance/financialReporter', userId, 'POST', functionArgs); break;
                default: toolResult = { status: "error", message: `Herramienta desconocida.` };
            }
        } catch (apiError: any) {
            throw apiError;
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