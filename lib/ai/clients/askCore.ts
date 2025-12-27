import { GoogleGenerativeAI, Part } from "@google/generative-ai";
import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

// Inicialización de Google Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
const DEFAULT_MAX_TOKENS = 4019; 

// --- FUNCIONES AUXILIARES ---

async function callInternalIntegrationApi(endpoint: string, userId: string, method: string = 'GET', body?: any) {
    const queryParams = method === 'GET' && body ? `?${new URLSearchParams(body).toString()}` : '';
    const fullUrl = `${BASE_URL}${endpoint}${queryParams}`;

    console.log(`🚀 Realizando petición a tu API interna: ${fullUrl} para userId: ${userId}`);

    const headers: HeadersInit = {
        'Content-Type': 'application/json',
        'X-User-Id': userId,
    };

    const options: RequestInit = {
        method,
        headers,
        body: (method === 'POST' || method === 'PUT') && body ? JSON.stringify(body) : undefined,
    };

    try {
        const response = await fetch(fullUrl, options);
        const clonedResponse = response.clone(); 
        
        if (!response.ok) {
            let errorData;
            try {
                errorData = await response.json(); 
            } catch (parseError) {
                errorData = await clonedResponse.text();
            }
            console.error(`🚨 Error en la API interna ${fullUrl} (${response.status}):`, errorData);
            throw new Error(typeof errorData === 'object' && errorData.message ? errorData.message : `Error desconocido (${response.status})`);
        }
        
        const data = await response.json(); 
        console.log(`✅ Respuesta de la API interna ${fullUrl}:`, data);
        return data;

    } catch (fetchError: any) {
        console.error(`❌ Fallo en la llamada fetch a ${fullUrl}:`, fetchError);
        throw fetchError;
    }
}

const TOOLS_REQUIRING_MODAL: string[] = [
    "createGoogleCalendarEvent", "sendGmailEmail", "createGmailDraft", "createShopifyProduct",
    "createInstagramPost", "createFacebookPagePost", "createLinkedInPost", "uploadGoogleDriveFile",
    "createNotionPage", "updateShopifyProductStock", "updateShopifyProductPrice", "shareGoogleDriveFile",
    "createGoogleDriveFolder", "updateNotionPage", "customerChatResponder", "customerEmailResponder",
    "supportReportCreator", "faqGenerator", "productManualGenerator", "scheduleCreator",
    "marketingBuddy", "productPageOptimizer", "seoAuditor", "brandGenerator",
    "marketingStrategyGenerator", "campaignEmailGenerator", "contentEmailGenerator", "welcomeFlowEmailGenerator",
    "postPurchaseFlowEmailGenerator", "abandonedCartEmailGenerator", "winBackFlowEmailGenerator", "facebookAdsWriter",
    "xPostGenerator", "socialMediaStrategy", "viralTrendFinder", "blogPostWriter",
    "seoBlogWriter", "youtubeScriptWriter", "productDescriptionWriter", "productLauncher",
    "targetAudienceAnalyzer", "salesContractGenerator", "investorUpdatesEmailWriter", "marginCalculator",
    "profitLossCalculator", "roiCalculator", "salesForecaster", "financialReporter",
    "linkedInSender", "reelsScriptWriter", "tikTokWriter",
];

// --- SOBRECARGAS ---

export async function askCoreAI(input: {
    messages: ChatMessage[];
    model: string;
    max_tokens: number;
    stream: true;
    tools?: Tool[];
    userId: string;
    files?: { base64: string; name: string; type: string; }[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: { functionName: string; arguments: any; };
}): Promise<ReadableStream | { type: 'modal_action'; functionName: string; arguments: any; result?: any; }>;

export async function askCoreAI(input: {
    messages: ChatMessage[];
    model: string;
    max_tokens: number;
    stream?: false;
    tools?: Tool[];
    userId: string;
    files?: { base64: string; name: string; type: string; }[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: { functionName: string; arguments: any; };
}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result?: any; }>;

// --- IMPLEMENTACIÓN PRINCIPAL ---

export async function askCoreAI({
    messages,
    model,
    max_tokens,
    stream = false,
    tools,
    userId,
    files,
    isModalConfirmation = false,
    isModalCancelled = false,
    confirmedAction,
}: {
    messages: ChatMessage[];
    model: string;
    max_tokens: number;
    stream?: boolean;
    tools?: Tool[];
    userId: string;
    files?: { base64: string; name: string; type: string; }[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: { functionName: string; arguments: any; };
}) {
    try {
        const COMPLETION_MAX_TOKENS = max_tokens ?? DEFAULT_MAX_TOKENS;
        const cleanModelName = model.includes('pro') ? 'gemini-2.5-pro' : 'gemini-2.0-flash';
        
        // 1. Configuración de Herramientas
        const googleTools = (tools && tools.length > 0) ? [{
            functionDeclarations: tools.map(t => ({
                name: t.function.name,
                description: t.function.description,
                parameters: t.function.parameters as any
            }))
        }] : [];

        const systemMessage = messages.find(m => m.role === 'system');
        const systemInstruction = typeof systemMessage?.content === 'string' 
            ? systemMessage.content 
            : (systemMessage?.content?.[0] as any)?.text || 'You are Ciro, a helpful AI assistant.';

        const generativeModel = genAI.getGenerativeModel({ 
            model: cleanModelName, 
            systemInstruction: systemInstruction,
            tools: googleTools as any 
        });

        // 2. Formateo de historial para Gemini
        const chatHistory = messages
            .filter(m => m.role !== 'system')
            .map(msg => {
                const parts: Part[] = [];
                if (Array.isArray(msg.content)) {
                    msg.content.forEach(part => {
                        if (part.type === 'text') parts.push({ text: part.text });
                        if (part.type === 'image_url' && part.image_url.url.includes('base64,')) {
                            const [header, data] = part.image_url.url.split('base64,');
                            const mimeType = header.match(/:(.*?);/)?.[1] || 'image/png';
                            parts.push({ inlineData: { data, mimeType } });
                        }
                    });
                } else {
                    parts.push({ text: msg.content as string });
                }
                return { role: msg.role === 'assistant' ? 'model' : 'user', parts };
            });

        const lastMessage = chatHistory.pop();
        if (!lastMessage) throw new Error("No hay mensajes.");

        // Manejo de archivos
        if (files && files.length > 0) {
            const nonImageFiles = files.filter(f => !f.type.startsWith('image/'));
            if (nonImageFiles.length > 0) {
                const fileDescriptions = nonImageFiles.map(f => `[Archivo: ${f.name}]`).join('; ');
                const textPart = lastMessage.parts.find(p => 'text' in p) as { text: string };
                if (textPart) textPart.text += `\n\nAdjuntos: ${fileDescriptions}`;
            }
        }

        // 3. Lógica de Cancelación
        if (isModalCancelled) {
            const result = await generativeModel.generateContentStream("El usuario canceló la acción. Responde amablemente.");
            return new ReadableStream({
                async start(controller) {
                    for await (const chunk of result.stream) controller.enqueue(chunk.text());
                    controller.close();
                },
            });
        }

        const hasTools = tools && tools.length > 0;

        // ---------------------------------------------------------------------------
        // ⚡️ FAST PATH: STREAM DIRECTO SI NO HAY HERRAMIENTAS
        // ---------------------------------------------------------------------------
        if (!hasTools && !isModalConfirmation && stream) {
            console.log("⚡ Fast Path: Stream directo Gemini (sin tools).");
            const chat = generativeModel.startChat({ history: chatHistory });
            const result = await chat.sendMessageStream(lastMessage.parts);
            return new ReadableStream({
                async start(controller) {
                    for await (const chunk of result.stream) controller.enqueue(chunk.text());
                    controller.close();
                }
            });
        }

        // 4. Lógica de Herramientas y Modales
        let toolResult: any;
        let functionCallResult: any;

        // 🛡️ CONFIGURACIÓN DE FUERZA PARA TOOLS
        const toolConfig = {
            functionCallingConfig: {
                // Si hay herramientas y es la primera petición, forzamos modo ANY para capturar el modal
                mode: (hasTools && !isModalConfirmation) ? "ANY" : "AUTO",
            },
        };

        const chat = generativeModel.startChat({ 
            history: chatHistory,
            tools: googleTools as any,
            // @ts-ignore - Forzamos el comportamiento de herramientas
            toolConfig: toolConfig,
            generationConfig: { 
                maxOutputTokens: COMPLETION_MAX_TOKENS,
                temperature: 0 // Temperatura 0 para evitar que el modelo divague
            }
        });

        if (isModalConfirmation && confirmedAction) {
            functionCallResult = { name: confirmedAction.functionName, args: confirmedAction.arguments };
        } else {
            // Llamada síncrona obligatoria para detectar Function Calling antes de streamear
            const result = await chat.sendMessage(lastMessage.parts);
            const response = await result.response;
            const functionCalls = response.functionCalls();

            if (!functionCalls || functionCalls.length === 0) {
                const text = response.text();
                if (stream) {
                    return new ReadableStream({
                        async start(controller) {
                            controller.enqueue(text);
                            controller.close();
                        }
                    });
                }
                return text;
            }
            functionCallResult = functionCalls[0];
        }

        // Procesamiento del Tool Call
        const functionName = functionCallResult.name;
        const functionArgs = functionCallResult.args as any;

        // Inyección de Base64
        if (files && files.length > 0) {
            const firstAttachedFile = files[0];
            const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
            if (functionName === 'uploadGoogleDriveFile') {
                functionArgs.content_base64 = firstAttachedFile.base64; functionArgs.filename = firstAttachedFile.name; functionArgs.mime_type = firstAttachedFile.type;
            }
            if (functionName === 'createInstagramPost' && firstAttachedImage) {
                functionArgs.image_base64 = firstAttachedImage.base64; functionArgs.is_video = firstAttachedImage.type.startsWith('video/');
            }
            if (functionName === 'createFacebookPagePost' && firstAttachedImage) functionArgs.image_base64 = firstAttachedImage.base64;
            if (functionName === 'createLinkedInPost' && firstAttachedImage) functionArgs.image_base64 = firstAttachedImage.base64;
        }

        // Validación de Parámetros
        const toolDef = allAvailableTools.find(t => t.function.name === functionName);
        if (toolDef?.function.parameters?.required) {
            const missing = toolDef.function.parameters.required.filter(p => !functionArgs[p]);
            if (missing.length > 0) {
                return { 
                    type: 'modal_action', functionName, arguments: functionArgs, 
                    result: { status: "pending_info", message: `Faltan parámetros obligatorios: ${missing.join(', ')}` } 
                };
            }
        }

        // 🚨 DISPARO DE MODAL
        if (TOOLS_REQUIRING_MODAL.includes(functionName) && !isModalConfirmation) {
            console.log(`✨ Modal disparado para: ${functionName}`);
            return { type: 'modal_action', functionName, arguments: functionArgs };
        }

        // 5. Switch de Herramientas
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
                case "checkSlackConnection": toolResult = await callInternalIntegrationApi('/api/integrations/slack/checkConnection', userId); break;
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
                case "sendOutlookEmail": toolResult = await callInternalIntegrationApi('/api/integrations/outlook/email/send', userId, 'POST', { userId, ...functionArgs }); break;
                case "createOutlookCalendarEvent": toolResult = await callInternalIntegrationApi('/api/integrations/outlook/calendar/create', userId, 'POST', functionArgs); break;
                case "listOutlookEmails": toolResult = await callInternalIntegrationApi(`/api/integrations/outlook/email/list?userId=${userId}&filter=${functionArgs.filter || ''}`, userId, 'GET'); break;
                case "profitLossCalculator": toolResult = await callInternalIntegrationApi('/api/integrations/finance/profitLossCalculator', userId, 'POST', functionArgs); break;
                case "roiCalculator": toolResult = await callInternalIntegrationApi('/api/integrations/finance/roiCalculator', userId, 'POST', functionArgs); break;
                case "salesForecaster": toolResult = await callInternalIntegrationApi('/api/integrations/finance/salesForecaster', userId, 'POST', functionArgs); break;
                case "financialReporter": toolResult = await callInternalIntegrationApi('/api/integrations/finance/financialReporter', userId, 'POST', functionArgs); break;
                default: toolResult = { status: "error", message: `Herramienta desconocida.` };
            }
        } catch (apiError: any) {
            toolResult = { status: "error", message: apiError.message };
        }

        // 6. Respuesta Final (Tras Tool)
        const chatFinal = generativeModel.startChat({ 
            history: [...chatHistory, lastMessage],
            tools: googleTools as any
        });

        const toolPart = { functionResponse: { name: functionName, response: { content: JSON.stringify(toolResult) } } };

        if (stream) {
            const finalStream = await chatFinal.sendMessageStream([toolPart]);
            return new ReadableStream({
                async start(controller) {
                    for await (const chunk of finalStream.stream) controller.enqueue(chunk.text());
                    controller.close();
                }
            });
        }

        const finalResult = await chatFinal.sendMessage([toolPart]);
        return finalResult.response.text();

    } catch (err: any) {
        console.error(`❌ [askCoreAI] Error:`, err);
        const errorMsg = `Error: ${err?.message || 'Error desconocido'}`;
        return stream ? new ReadableStream({ start(controller) { controller.enqueue(errorMsg); controller.close(); } }) : errorMsg;
    }
}