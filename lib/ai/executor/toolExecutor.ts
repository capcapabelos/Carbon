// lib/ai/executor/toolExecutor.ts
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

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
 * ⚡️ TOOL EXECUTOR CORE (Con Validación Programática)
 * Ejecuta herramientas de forma directa, validando los argumentos antes del disparo.
 */
export async function executeToolDirectly(functionName: string, functionArgs: any, userId: string) {
    try {
        workerLogger.info({ functionName, userId }, `🚀 Validando y ejecutando herramienta`);

        // --- 🛡️ CAPA DE VALIDACIÓN (Costo 0 Tokens) ---
        const toolDefinition = allAvailableTools.find(t => t.function.name === functionName);

        if (!toolDefinition) {
            throw new Error(`La herramienta '${functionName}' no existe en el catálogo oficial.`);
        }

        const requiredParams = toolDefinition.function.parameters.required || [];
        const missingParams = requiredParams.filter(param => {
            const value = functionArgs[param];
            // Verifica si es undefined, null o un string vacío
            return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
        });

        if (missingParams.length > 0) {
            workerLogger.warn({ functionName, missingParams }, "⚠️ Validación fallida: Faltan argumentos");
            return { 
                status: "error", 
                tool: functionName,
                message: `Error de validación: Faltan los parámetros obligatorios [${missingParams.join(', ')}] para ejecutar esta acción.` 
            };
        }

        // --- 🚀 EJECUCIÓN (Switch Gigante) ---
        let toolResult: any;

        switch (functionName) {
            // --- SHOPIFY ---
            case "createShopifyProduct":
                const { name, price, description, image_base64 } = functionArgs;
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', { name, price, description, image_base64 });
                break;
            case "getShopifySalesSummary":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getSalesSummary', userId, 'GET', { period: functionArgs.period });
                break;
            case "getShopifyOrders":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', { status: functionArgs.status, limit: functionArgs.limit });
                break;
            case "updateShopifyProductStock":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductStock', userId, 'POST', { productId: functionArgs.productId, newStock: functionArgs.newStock });
                break;
            case "updateShopifyProductPrice":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductPrice', userId, 'POST', { productId: functionArgs.productId, newPrice: functionArgs.newPrice });
                break;
            case "getShopifyProductDetails":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getProductDetails', userId, 'GET', { productId: functionArgs.productId });
                break;
            case "searchShopifyProduct":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/searchProduct', userId, 'GET', { query: functionArgs.query });
                break;

            // --- GMAIL ---
            case "sendGmailEmail":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/sendEmail', userId, 'POST', functionArgs);
                break;
            case "listGmailEmails":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/listEmails', userId, 'GET', functionArgs);
                break;
            case "readGmailEmail":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/readEmail', userId, 'GET', { email_id: functionArgs.email_id });
                break;
            case "createGmailDraft":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', functionArgs);
                break;
            case "replyToGmailEmail":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/replyToEmail', userId, 'POST', functionArgs);
                break;

            // --- GOOGLE DRIVE & CALENDAR ---
            case "createGoogleCalendarEvent":
                toolResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', functionArgs);
                break;
           case "uploadGoogleDriveFile":
    // Normalizamos los nombres de los parámetros para que coincidan con lo que espera tu API de Drive
    const driveArgs = {
        filename: functionArgs.filename || functionArgs.file_name,
        // Buscamos el contenido en las posibles llaves que el modal o la IA puedan usar
        content_base64: functionArgs.content_base64 || functionArgs.file_content || functionArgs.file,
        mime_type: functionArgs.mime_type || functionArgs.file_type || 'application/pdf',
        parent_folder_id: functionArgs.parent_folder_id || null
    };

    workerLogger.info({ filename: driveArgs.filename }, "📤 Enviando binario a Google Drive API");
    toolResult = await callInternalIntegrationApi('/api/integrations/drive/uploadFile', userId, 'POST', driveArgs);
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
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/createPage', userId, 'POST', functionArgs);
                break;
            case "updateNotionPage":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/updatePage', userId, 'POST', functionArgs);
                break;
            case "searchNotion":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/search', userId, 'GET', functionArgs);
                break;
            case "getNotionPageContent":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/getPageContent', userId, 'GET', { page_id: functionArgs.page_id });
                break;

            // --- REDES SOCIALES ---
            case "createInstagramPost":
                toolResult = await callInternalIntegrationApi('/api/integrations/instagram/createPost', userId, 'POST', functionArgs);
                break;
            case "getInstagramPostInsights":
                toolResult = await callInternalIntegrationApi('/api/integrations/instagram/getPostInsights', userId, 'GET', functionArgs);
                break;
            case "createFacebookPagePost":
                toolResult = await callInternalIntegrationApi('/api/integrations/facebook/createPagePost', userId, 'POST', functionArgs);
                break;
            case "getFacebookPageInsights":
                toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getFacebookPageInsights', userId, 'GET', functionArgs);
                break;
            case "getFacebookPageDetails":
                toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageDetails', userId, 'GET', { page_id: functionArgs.page_id });
                break;
            case "listFacebookManagedPages":
                toolResult = await callInternalIntegrationApi('/api/integrations/facebook/listManagedPages', userId, 'GET');
                break;
            case "linkedInSender":
                toolResult = await callInternalIntegrationApi('/api/integrations/social/linkedInSender', userId, 'POST', functionArgs);
                break;
            case "createLinkedInPost":
                toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/createPost', userId, 'POST', functionArgs);
                break;
            case "getLinkedInPersonalProfile":
                toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getPersonalProfile', userId, 'GET');
                break;
            case "getLinkedInOrganizationDetails":
                toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getOrganizationDetails', userId, 'GET', { organization_urn: functionArgs.organization_urn });
                break;
            case "listLinkedInManagedOrganizations":
                toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/listManagedOrganizations', userId, 'GET');
                break;

            // --- SOPORTE Y CLIENTES ---
            case "customerChatResponder":
                toolResult = await callInternalIntegrationApi('/api/integrations/customer/chatResponder', userId, 'POST', functionArgs);
                break;
            case "customerEmailResponder":
                toolResult = await callInternalIntegrationApi('/api/integrations/customer/emailResponder', userId, 'POST', functionArgs);
                break;
            case "supportReportCreator":
                toolResult = await callInternalIntegrationApi('/api/integrations/support/reportCreator', userId, 'POST', functionArgs);
                break;
            case "faqGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/content/faqGenerator', userId, 'POST', functionArgs);
                break;
            case "productManualGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/product/manualGenerator', userId, 'POST', functionArgs);
                break;

            // --- SLACK ---
           case "sendSlackMessage":
    // Aseguramos que Slack reciba los IDs correctos incluso si la IA los llamó de forma distinta
    const slackArgs = {
        channel: functionArgs.channel || functionArgs.channelId,
        text: functionArgs.text || functionArgs.message,
        workspaceId: functionArgs.workspaceId
    };
    toolResult = await callInternalIntegrationApi('/api/slack/actions/post-message-test', userId, 'POST', slackArgs);
    break;
            case "getSlackUserInfo":
                toolResult = await callInternalIntegrationApi(`/api/slack/actions/get-user-info?workspaceId=${functionArgs.workspaceId}&userId=${functionArgs.userId}`, userId, 'GET');
                break;
            case "getSlackFileInfo":
                toolResult = await callInternalIntegrationApi(`/api/integrations/slack/actions/get-file-info?userId=${functionArgs.userId}&fileId=${functionArgs.fileId}`, userId, 'GET');
                break;

            // --- MARKETING & ESTRATEGIA ---
            case "marketingBuddy":
                toolResult = await callInternalIntegrationApi('/api/integrations/marketing/marketingBuddy', userId, 'POST', functionArgs);
                break;
            case "productPageOptimizer":
                toolResult = await callInternalIntegrationApi('/api/integrations/ecommerce/productPageOptimizer', userId, 'POST', functionArgs);
                break;
            case "seoAuditor":
                toolResult = await callInternalIntegrationApi('/api/integrations/seo/auditor', userId, 'POST', functionArgs);
                break;
            case "brandGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/marketing/brandGenerator', userId, 'POST', functionArgs);
                break;
            case "marketingStrategyGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/marketing/marketingStrategyGenerator', userId, 'POST', functionArgs);
                break;
            case "campaignEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/campaignEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "internetSearchTool":
                toolResult = await callInternalIntegrationApi('/api/integrations/search/internet', userId, 'GET', { q: functionArgs.query });
                break;
            case "contentEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/contentEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "welcomeFlowEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/welcomeFlowEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "postPurchaseFlowEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "abandonedCartEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/abandonedCartEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "winBackFlowEmailGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/emailMarketing/winBackFlowEmailGenerator', userId, 'POST', functionArgs);
                break;
            case "xPostGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/social/xPostGenerator', userId, 'POST', functionArgs);
                break;
            case "socialMediaStrategy":
                toolResult = await callInternalIntegrationApi('/api/integrations/social/socialMediaStrategy', userId, 'POST', functionArgs);
                break;
            case "viralTrendFinder":
                toolResult = await callInternalIntegrationApi('/api/integrations/marketing/viralTrendFinder', userId, 'POST', functionArgs);
                break;
            case "blogPostWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/content/blogPostWriter', userId, 'POST', functionArgs);
                break;
            case "seoBlogWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/seo/seoBlogWriter', userId, 'POST', functionArgs);
                break;
            case "youtubeScriptWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/content/youtubeScriptWriter', userId, 'POST', functionArgs);
                break;
            case "productDescriptionWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/product/productDescriptionWriter', userId, 'POST', functionArgs);
                break;
            case "productLauncher":
                toolResult = await callInternalIntegrationApi('/api/integrations/product/productLauncher', userId, 'POST', functionArgs);
                break;
            case "targetAudienceAnalyzer":
                toolResult = await callInternalIntegrationApi('/api/integrations/marketing/targetAudienceAnalyzer', userId, 'POST', functionArgs);
                break;
            case "reelsScriptWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/social/reelsScriptWriter', userId, 'POST', functionArgs);
                break;
            case "tikTokWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/social/tikTokWriter', userId, 'POST', functionArgs);
                break;

            // --- FINANZAS & LEGAL ---
            case "salesContractGenerator":
                toolResult = await callInternalIntegrationApi('/api/integrations/sales/salesContractGenerator', userId, 'POST', functionArgs);
                break;
            case "investorUpdatesEmailWriter":
                toolResult = await callInternalIntegrationApi('/api/integrations/investor/investorUpdatesEmailWriter', userId, 'POST', functionArgs);
                break;
            case "marginCalculator":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/marginCalculator', userId, 'POST', functionArgs);
                break;
            case "profitLossCalculator":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/profitLossCalculator', userId, 'POST', functionArgs);
                break;
            case "roiCalculator":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/roiCalculator', userId, 'POST', functionArgs);
                break;
            case "salesForecaster":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/salesForecaster', userId, 'POST', functionArgs);
                break;
            case "financialReporter":
                toolResult = await callInternalIntegrationApi('/api/integrations/finance/financialReporter', userId, 'POST', functionArgs);
                break;

            // --- PRODUCTIVIDAD ---
            case "scheduleCreator":
                toolResult = await callInternalIntegrationApi('/api/integrations/productivity/scheduleCreator', userId, 'POST', functionArgs);
                break;
            case "imageGeneration":
                toolResult = await callInternalIntegrationApi('/api/integrations/image/generate', userId, 'POST', functionArgs);
                break;

            // --- FACEBOOK ADS WRITER (CASO ESPECIAL) ---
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
            case "listOutlookEmails":
                toolResult = await callInternalIntegrationApi(`/api/integrations/outlook/email/list?userId=${userId}&filter=${functionArgs.filter || ''}&top=${functionArgs.top || ''}`, userId, 'GET');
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