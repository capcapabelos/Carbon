// lib/ai/clients/askCore.ts

import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

const DEFAULT_MAX_TOKENS = 4019;

// Función utilitaria para la llamada a la API interna, ahora más robusta.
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
        
        // 🔑 CORRECCIÓN QUIRÚRGICA: Clonar la respuesta para permitir múltiples lecturas de stream
        const clonedResponse = response.clone();
        
        if (!response.ok) {
            let errorData;
            try {
                // Intento 1: Leer el cuerpo de la respuesta clonada como JSON
                errorData = await response.json();
            } catch (parseError) {
                // Intento 2: Si el JSON falla (ej: la respuesta es HTML/texto), leer el cuerpo original como texto
                // Usamos la respuesta ORIGINAL (response) para la lectura de texto porque la clonada podría ser innecesaria si JSON falla.
                errorData = await clonedResponse.text();
            }
            console.error(`🚨 Error en la API interna ${fullUrl} (${response.status}):`, errorData);
            throw new Error(typeof errorData === 'object' && errorData.message ? errorData.message : `Error desconocido (${response.status}) de la API interna: ${JSON.stringify(errorData)}`);
        }
        // Si la respuesta es OK, leemos el cuerpo como JSON
        const data = await response.json();
        console.log(`✅ Respuesta de la API interna ${fullUrl}:`, data);
        return data;
      } catch (fetchError: any) {
        console.error(`❌ Fallo en la llamada fetch a ${fullUrl}:`, fetchError);
        throw fetchError;
    }
}

// Actualizado: Lista de herramientas que requieren una confirmación de modal del usuario antes de ejecutarse.
const TOOLS_REQUIRING_MODAL: string[] = [
    "createGoogleCalendarEvent",
    "sendGmailEmail",
    "createGmailDraft",
    "createShopifyProduct",
    "createInstagramPost",
    "createFacebookPagePost",
    "createLinkedInPost",
    "uploadGoogleDriveFile",
    "createNotionPage",
    "updateShopifyProductStock",
    "updateShopifyProductPrice",
    "shareGoogleDriveFile",
    "createGoogleDriveFolder",
    "updateNotionPage",
    "customerChatResponder",
    "customerEmailResponder",
    "supportReportCreator",
    "faqGenerator",
    "productManualGenerator",
    "scheduleCreator",
    "marketingBuddy",
    "productPageOptimizer",
    "seoAuditor",
    "brandGenerator",
    "marketingStrategyGenerator",
    "campaignEmailGenerator",
    "contentEmailGenerator",
    "welcomeFlowEmailGenerator",
    "postPurchaseFlowEmailGenerator",
    "abandonedCartEmailGenerator",
    "winBackFlowEmailGenerator",
    "facebookAdsWriter",
    "xPostGenerator",
    "socialMediaStrategy",
    "viralTrendFinder",
    "blogPostWriter",
    "seoBlogWriter",
    "youtubeScriptWriter",
    "productDescriptionWriter",
    "productLauncher",
    "targetAudienceAnalyzer",
    "salesContractGenerator",
    "investorUpdatesEmailWriter",
    "marginCalculator",
    "profitLossCalculator",
    "roiCalculator",
    "salesForecaster",
    "financialReporter",
    "linkedInSender",
    "reelsScriptWriter",
    "tikTokWriter",
];

// Definiciones de sobrecarga (sin cambios)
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


// Implementación principal (con mejoras de latencia)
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

        // --- 1. Preparación de Mensajes (sin cambios) ---
        const openaiMessages = messages.map(msg => {
            if (Array.isArray(msg.content)) {
                const filteredContent = msg.content.filter(part => {
                    return (part as ContentPart).type && ['text', 'image_url'].includes((part as ContentPart).type);
                });
                return {
                    role: msg.role,
                    content: filteredContent.length > 0 ? filteredContent : [{ type: 'text', text: '' }],
                };
            } else {
                return {
                    role: msg.role,
                    content: [{ type: 'text', text: msg.content as string }],
                };
            }
        });

        // ... (Lógica de inyección de archivos no imagen en el mensaje de usuario, sin cambios)
        if (!openaiMessages.some(m => m.role === 'system')) {
            openaiMessages.unshift({
                role: 'system',
                content: [{ type: 'text', text: 'You are a helpful AI assistant.' }],
            });
        }

        const lastUserMsgIndex = openaiMessages.slice().reverse().findIndex(m => m.role === 'user');
        if (lastUserMsgIndex !== -1) {
            const actualLastUserMsgIndex = openaiMessages.length - 1 - lastUserMsgIndex;
            const lastUserMessage = openaiMessages[actualLastUserMsgIndex];

            if (files && files.length > 0) {
                const nonImageFiles = files.filter(f => !f.type.startsWith('image/'));
                if (nonImageFiles.length > 0) {
                    const fileDescriptions = nonImageFiles.map(f => `[Archivo: ${f.name}, Tipo: ${f.type}]`).join('; ');
                    let currentContent = Array.isArray(lastUserMessage.content) ? lastUserMessage.content : [{ type: 'text', text: lastUserMessage.content as string }];

                    const lastTextPart = currentContent.find(part => part.type === 'text' && (part as { text: string }).text);
                    if (lastTextPart) {
                        (lastTextPart as { text: string }).text += `\n\nContenido relevante adjunto: ${fileDescriptions}`;
                    } else {
                        currentContent.push({ type: 'text', text: `Archivos adjuntos: ${fileDescriptions}` });
                    }
                    lastUserMessage.content = currentContent;
                }
            }
        }

        // --- 2. Manejo de Cancelación (sin cambios) ---
        if (isModalCancelled) {
            // ... (Tu lógica de cancelación de modal, que ya usa stream: true)
            console.log("ℹ️ Modal cancelado por el usuario. Generando respuesta de reacción.");
            const cancellationPrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una breve y empática respuesta reconociendo la cancelación. Por ejemplo, 'Entendido, he cancelado la operación' o 'No hay problema, la acción ha sido deshecha'.";

            const cancellationMessages = [
                ...openaiMessages, // Incluye el historial de la conversación
                {
                    role: 'user',
                    content: [{ type: 'text', text: cancellationPrompt }],
                },
            ];

            const cancelledCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                model: model,
                messages: cancellationMessages as any,
                temperature: 0.7,
                max_tokens: COMPLETION_MAX_TOKENS,
                stream: true,
            });

            return new ReadableStream({
                async start(controller) {
                    for await (const chunk of cancelledCompletionStream) {
                        const content = chunk.choices[0]?.delta?.content || '';
                        if (content) {
                            controller.enqueue(content);
                        }
                    }
                    controller.close();
                },
            });
        }


        // --- 3. Determinación de Parámetros Comunes ---
        const hasTools = tools && tools.length > 0;
        const commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: model,
            messages: openaiMessages as any,
            temperature: 0.7,
            max_tokens: COMPLETION_MAX_TOKENS,
        };

        if (hasTools) {
            (commonParams as any).tools = tools;
            (commonParams as any).tool_choice = isModalConfirmation ? "none" : "auto";
        }

        // 🔑 CAMBIO CLAVE DE LATENCIA: Flujo de Streaming sin Tool-Call (Fast Path)
        // Si pedimos streaming y NO es una confirmación de modal, lanzamos la llamada streameada.
        if (stream === true && !isModalConfirmation) {
            console.log("🚀 FAST PATH: Iniciando Stream para posible respuesta directa o Tool Call.");
            
            const streamingCompletion = await openai.chat.completions.create({
                ...commonParams,
                stream: true,
            });

            // ⭐ Llamamos a la función auxiliar que decidirá si retorna un stream o un modal.
            return handleStreamingToolCall(streamingCompletion, commonParams as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, {
                COMPLETION_MAX_TOKENS,
                userId,
                files,
                tools,
            });
            // El tipo de retorno está garantizado por la sobrecarga de la función askCoreAI.
        }

        // --- 4. Flujo de Confirmación de Modal o No-Streaming (Slow Path - Tool Call Bloqueante) ---
        //@ts-ignore
        let toolCalls: Array<OpenAI.Chat.Completions.ChatCompletionMessage.ToolCall> | undefined;
        let initialCompletion: OpenAI.Chat.Completions.ChatCompletion | undefined;


        if (isModalConfirmation) {
            console.log("ℹ️ Es una confirmación de modal. Forzando ejecución de herramienta.");
            // Crear una mock completion para simular la detección del tool call que se confirmó.
            if (confirmedAction && confirmedAction.functionName && confirmedAction.arguments) {
                toolCalls = [{
                    id: 'modal_confirmed_call',
                    type: 'function',
                    function: {
                        name: confirmedAction.functionName,
                        arguments: JSON.stringify(confirmedAction.arguments),
                    }
                }];
            }
            initialCompletion = {
                id: 'mock_completion_modal_confirm',
                choices: [{
                    finish_reason: 'tool_calls',
                    index: 0,
                    //@ts-ignore
                    message: { role: 'assistant', tool_calls: toolCalls || [] }
                }],
                created: Date.now(),
                model: model,
                object: 'chat.completion',
            };
        } else {
            // Si stream es false (el caso original de latencia)
            initialCompletion = await openai.chat.completions.create({
                ...commonParams,
                stream: false, // Llamada bloqueante si stream es false
            });
            toolCalls = initialCompletion.choices[0].message.tool_calls;
        }

        // --- 5. Lógica de Ejecución de Herramientas (Tool-Call Chain) ---
        if (toolCalls && toolCalls.length > 0) {
            const primaryToolCall = toolCalls[0];
            const functionName = primaryToolCall.function.name;
            let functionArgs: Record<string, any>;
            let toolResult: any = { status: "error", message: "Resultado de herramienta no inicializado o error en la llamada." };

            try {
                functionArgs = primaryToolCall.function.arguments ? JSON.parse(primaryToolCall.function.arguments) : {};
            } catch (parseError) {
                console.error(`❌ Error al parsear argumentos JSON para ${functionName} (del tool_call):`, parseError);
                toolResult = { status: "error", message: `Lo siento, hubo un problema al interpretar los argumentos para esta acción.` };
                functionArgs = {};
            }

            // --- Lógica de inyección de Base64 ---
            
            // Inyección de Base64 para archivos adjuntos
            if (functionName === 'uploadGoogleDriveFile' && files && files.length > 0) {
                console.log("DEBUG: Detectado tool call para uploadGoogleDriveFile. Inyectando Base64 real de archivos adjuntos.");
                const firstAttachedFile = files[0];
                functionArgs.content_base64 = firstAttachedFile.base64;
                functionArgs.filename = firstAttachedFile.name;
                functionArgs.mime_type = firstAttachedFile.type;
            }
            if (functionName === 'createInstagramPost' && files && files.length > 0) {
                console.log("DEBUG: Detectado tool call para createInstagramPost. Inyectando Base64 real de imágenes adjuntas.");
                const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
                if (firstAttachedImage) {
                    functionArgs.image_base64 = firstAttachedImage.base64;
                    functionArgs.is_video = firstAttachedImage.type.startsWith('video/');
                }
            }
            if (functionName === 'createFacebookPagePost' && files && files.length > 0) {
                console.log("DEBUG: Detectado tool call para createFacebookPagePost. Inyectando Base64 real de imágenes/videos adjuntos.");
                const firstAttachedMedia = files.find(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
                if (firstAttachedMedia) {
                    functionArgs.image_base64 = firstAttachedMedia.base64;
                }
            }
            if (functionName === 'createLinkedInPost' && files && files.length > 0) {
                console.log("DEBUG: Detectado tool call para createLinkedInPost. Inyectando Base64 real de imágenes adjuntas.");
                const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
                if (firstAttachedImage) {
                    functionArgs.image_base64 = firstAttachedImage.base64;
                }
            }
            
            // --- Lógica de Validación de Argumentos ---
            const toolDefinition = allAvailableTools.find(t => t.function.name === functionName);

            if (toolDefinition && toolDefinition.function.parameters && toolDefinition.function.parameters.required) {
                const missingParams = toolDefinition.function.parameters.required.filter(
                    param => {
                        const argValue = functionArgs[param];
                        if (typeof argValue === 'string') {
                            return argValue.trim() === '';
                        }
                        return argValue === undefined || argValue === null;
                    }
                );

                if (missingParams.length > 0) {
                    toolResult = {
                        status: "pending_info",
                        message: `Para poder ejecutar la acción de ${toolDefinition.function.description.split('.')[0].toLowerCase()}, necesito la siguiente información: ${missingParams.map(p => `"${p}"`).join(', ')}.`,
                        missing_parameters: missingParams,
                        action_details: functionArgs,
                    };
                    console.log(`⚠️ Faltan parámetros para ${functionName}:`, missingParams.map(p => `"${p}"`).join(', '), `Generando JSON de modal al usuario: "${toolResult.message}"`);

                    return {
                        type: 'modal_action',
                        functionName: functionName,
                        arguments: functionArgs,
                        result: toolResult
                    };
                }
            }

            if (TOOLS_REQUIRING_MODAL.includes(functionName) && !isModalConfirmation) {
                console.log(`✨ Herramienta '${functionName}' requiere modal. Devolviendo JSON al frontend para confirmación.`);
                return {
                    type: 'modal_action',
                    functionName: functionName,
                    arguments: functionArgs,
                };
            }

            // --- Ejecución Real de la Herramienta (CÓDIGO COPIADO EXACTAMENTE DE TU ENVÍO) ---
            console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

            try {
                switch (functionName) {
                    case "checkNotionConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/notion/checkConnection', userId);
                        break;
                    case "checkShopifyConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/shopify/checkConnection', userId);
                        break;
                    case "checkInstagramConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/instagram/checkConnection', userId);
                        break;
                    case "checkFacebookConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/facebook/checkConnection', userId);
                        break;
                    case "checkGoogleDriveConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/drive/checkConnection', userId);
                        break;
                    case "checkGoogleCalendarConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/calendar/checkConnection', userId);
                        break;
                    case "checkGmailConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/gmail/checkConnection', userId);
                        break;
                    case "checkLinkedInConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/checkConnection', userId);
                        break;
                    case "linkedInSender":
                        const { connection_name: senderConnectionName, message_body } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/linkedInSender',
                            userId,
                            'POST',
                            { connection_name: senderConnectionName, message_body }
                        );
                        break;
                    case "createShopifyProduct":
                        const { name, price, description, image_base64 } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/createProduct',
                            userId,
                            'POST',
                            { name, price, description, image_base64 }
                        );
                        break;
                    case "getShopifySalesSummary":
                        const { period } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/getSalesSummary',
                            userId,
                            'GET',
                            { period }
                        );
                        break;
                    case "getShopifyOrders":
                        const { status, limit } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/getOrders',
                            userId,
                            'GET',
                            { status, limit }
                        );
                        break;
                    case "updateShopifyProductStock":
                        const { productId: stockProductId, newStock } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/updateProductStock',
                            userId,
                            'POST',
                            { productId: stockProductId, newStock }
                        );
                        break;
                    case "updateShopifyProductPrice":
                        const { productId: priceProductId, newPrice } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/updateProductPrice',
                            userId,
                            'POST',
                            { productId: priceProductId, newPrice }
                        );
                        break;
                    case "getShopifyProductDetails":
                        const { productId: detailsProductId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/getProductDetails',
                            userId,
                            'GET',
                            { productId: detailsProductId }
                        );
                        break;
                    case "searchShopifyProduct":
                        const { query: searchQuery } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/shopify/searchProduct',
                            userId,
                            'GET',
                            { query: searchQuery }
                        );
                        break;
                    case "sendGmailEmail":
                        const { to, subject, body, cc, bcc, attachments } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/gmail/sendEmail',
                            userId,
                            'POST',
                            { to, subject, body, cc, bcc, attachments }
                        );
                        break;
                    case "listGmailEmails":
                        const { query: emailQuery, max_results: emailMaxResults, labels: emailLabels } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/gmail/listEmails',
                            userId,
                            'GET',
                            { query: emailQuery, max_results: emailMaxResults, labels: emailLabels }
                        );
                        break;
                    case "readGmailEmail":
                        const { email_id: readEmailId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/gmail/readEmail',
                            userId,
                            'GET',
                            { email_id: readEmailId }
                        );
                        break;
                    case "createGmailDraft":
                        const { to: draftTo, subject: draftSubject, body: draftBody, cc: draftCc, bcc: draftBcc, attachments: draftAttachments } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/gmail/createDraft',
                            userId,
                            'POST',
                            { to: draftTo, subject: draftSubject, body: draftBody, cc: draftCc, bcc: draftBcc, attachments: draftAttachments }
                        );
                        break;
                    case "replyToGmailEmail":
                        const { email_id: replyEmailId, body: replyBody, reply_all: replyAll } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/gmail/replyToEmail',
                            userId,
                            'POST',
                            { email_id: replyEmailId, body: replyBody, reply_all: replyAll }
                        );
                        break;
                    case "createGoogleCalendarEvent":
                        const { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/calendar/createEvent',
                            userId,
                            'POST',
                            { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees }
                        );
                        break;
                    case "uploadGoogleDriveFile":
                        const { filename: driveFilename, mime_type: driveMimeType, content_base64: finalDriveContentBase64, parent_folder_id: driveParentFolderId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/drive/uploadFile',
                            userId,
                            'POST',
                            { filename: driveFilename, mime_type: driveMimeType, content_base64: finalDriveContentBase64, parent_folder_id: driveParentFolderId }
                        );
                        break;
                    case "listGoogleDriveFiles":
                        const { query: driveQuery, mime_type: driveMimeTypeFilter, folder_id, max_results: driveMaxResults } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/drive/listFiles',
                            userId,
                            'GET',
                            { query: driveQuery, mime_type: driveMimeTypeFilter, folder_id, max_results: driveMaxResults }
                        );
                        break;
                    case "shareGoogleDriveFile":
                        const { file_id, recipient_email, role: sgdfRole } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/drive/shareFile',
                            userId,
                            'POST',
                            { file_id, recipient_email, role: sgdfRole }
                        );
                        break;
                    case "createGoogleDriveFolder":
                        const { folder_name, parent_folder_id: newFolderParentId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/drive/createFolder',
                            userId,
                            'POST',
                            { folder_name, parent_folder_id: newFolderParentId }
                        );
                        break;
                    case "getGoogleDriveFileDetails":
                        const { file_id: driveFileDetailsId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/drive/getFileDetails',
                            userId,
                            'GET',
                            { file_id: driveFileDetailsId }
                        );
                        break;
                    case "createNotionPage":
                        const { title, content, parent_id, is_database_item, properties } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/notion/createPage',
                            userId,
                            'POST',
                            { title, content, parent_id, is_database_item, properties }
                        );
                        break;
                    case "updateNotionPage":
                        const { page_id: notionPageId, new_content, properties_to_update } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/notion/updatePage',
                            userId,
                            'POST',
                            { page_id: notionPageId, new_content, properties_to_update }
                        );
                        break;
                    case "searchNotion":
                        const { query: notionSearchQuery, filter_property } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/notion/search',
                            userId,
                            'GET',
                            { query: notionSearchQuery, filter_property }
                        );
                        break;
                    case "getNotionPageContent":
                        const { page_id: notionContentPageId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/notion/getPageContent',
                            userId,
                            'GET',
                            { page_id: notionContentPageId }
                        );
                        break;
                    case "createInstagramPost":
                        const { facebook_page_id, media_url, caption, is_video, image_base64: instaImageBase64 } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/instagram/createPost',
                            userId,
                            'POST',
                            { facebook_page_id, media_url, caption, is_video, image_base64: instaImageBase64 }
                        );
                        break;
                    case "getInstagramPostInsights":
                        const { instagram_media_id, facebook_page_id: instaInsightsPageId, metric_types: instaMetricTypes } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/instagram/getPostInsights',
                            userId,
                            'GET',
                            { instagram_media_id, facebook_page_id: instaInsightsPageId, metric_types: instaMetricTypes }
                        );
                        break;
                    case "createFacebookPagePost":
                        const { page_id, message, link_url, image_url: fbImageUrl, video_url, image_base64: fbImageBase64 } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/facebook/createPagePost',
                            userId,
                            'POST',
                            { page_id, message, link_url, image_url: fbImageUrl, video_url, image_base64: fbImageBase64 }
                        );
                        break;
                    case "getFacebookPageInsights":
                        const { page_id: fbInsightsPageId, metric_types: fbMetricTypes, period: fbPeriod } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/facebook/getFacebookPageInsights',
                            userId,
                            'GET',
                            { page_id: fbInsightsPageId, metric_types: fbMetricTypes, period: fbPeriod }
                        );
                        break;
                    case "getFacebookPageDetails":
                        const { page_id: fbDetailsPageId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/facebook/getPageDetails',
                            userId,
                            'GET',
                            { page_id: fbDetailsPageId }
                        );
                        break;
                    case "listFacebookManagedPages":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/facebook/listManagedPages',
                            userId,
                            'GET'
                        );
                        break;
                    case "createLinkedInPost":
                        const { text_content, visibility, target_urn, share_url, image_url: liImageUrl, image_base64: liImageBase64 } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/linkedin/createPost',
                            userId,
                            'POST',
                            { text_content, visibility, target_urn, share_url, image_url: liImageUrl, image_base64: liImageBase64 }
                        );
                        break;
                    case "getLinkedInPersonalProfile":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/linkedin/getPersonalProfile',
                            userId,
                            'GET'
                        );
                        break;
                    case "getLinkedInOrganizationDetails":
                        const { organization_urn } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/linkedin/getOrganizationDetails',
                            userId,
                            'GET',
                            { organization_urn }
                        );
                        break;
                    case "listLinkedInManagedOrganizations":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/linkedin/listManagedOrganizations',
                            userId,
                            'GET'
                        );
                        break;
                    case "customerChatResponder":
                        const { message_context, response_style, additional_info } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/customer/chatResponder',
                            userId,
                            'POST',
                            { message_context, response_style, additional_info }
                        );
                        break;
                    case "customerEmailResponder":
                        const { email_content, response_tone, key_points_to_address } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/customer/emailResponder',
                            userId,
                            'POST',
                            { email_content, response_tone, key_points_to_address }
                        );
                        break;
                    case "checkSlackConnection":
                        toolResult = await callInternalIntegrationApi('/api/integrations/slack/checkConnection', userId);
                        break;
                    case "sendSlackMessage":
                        const { workspaceId: smWorkspaceId, channel, text, thread_ts } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/slack/actions/post-message-test', // <- Ruta del endpoint POST
                            userId,
                            'POST',
                            { workspaceId: smWorkspaceId, channel, text, thread_ts }
                        );
                        break;

                    case "getSlackUserInfo":
                        const { workspaceId: suiWorkspaceId, userId: slackUserId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            // Nota: El endpoint real necesita ambos IDs, aunque el userId en la URL sea redundante con la cabecera
                            `/api/slack/actions/get-user-info?workspaceId=${suiWorkspaceId}&userId=${slackUserId}`,
                            userId,
                            'GET'
                        );
                        break;

                    case "getSlackFileInfo":
                        const { userId: sfiUserId, fileId } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            // Este endpoint usa el token de usuario (xoxp), por eso pasamos el userId de la app
                            `/api/slack/actions/get-file-info?userId=${sfiUserId}&fileId=${fileId}`,
                            userId,
                            'GET'
                        );
                        break;
                    case "supportReportCreator":
                        const { feedback_data, report_period, focus_areas } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/support/reportCreator',
                            userId,
                            'POST',
                            { feedback_data, report_period, focus_areas }
                        );
                        break;
                    case "faqGenerator":
                        const { product_or_brand_name, common_questions, source_material, num_questions } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/content/faqGenerator',
                            userId,
                            'POST',
                            { product_or_brand_name, common_questions, source_material, num_questions }
                        );
                        break;
                    case "productManualGenerator":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/product/manualGenerator',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "scheduleCreator":
                        const { tasks, start_date, daily_work_hours } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/productivity/scheduleCreator',
                            userId,
                            'POST',
                            { tasks, start_date, daily_work_hours }
                        );
                        break;
                    case "imageGeneration":
                        const { prompt: imgGenPrompt, style: imgGenStyle, aspect_ratio: imgGenAspectRatio, num_images: imgGenNumImages } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/image/generate',
                            userId,
                            'POST',
                            { prompt: imgGenPrompt, style: imgGenStyle, aspect_ratio: imgGenAspectRatio, num_images: imgGenNumImages }
                        );
                        break;
                    case "marketingBuddy":
                        const { question, context: marketingContext } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/marketingBuddy',
                            userId,
                            'POST',
                            { question, context: marketingContext }
                        );
                        break;
                    case "productPageOptimizer":
                        const { product_page_url, optimization_focus } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/ecommerce/productPageOptimizer',
                            userId,
                            'POST',
                            { product_page_url, optimization_focus }
                        );
                        break;
                    case "seoAuditor":
                        const { website_url: seoWebsiteUrl, keywords_to_target } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/seo/auditor',
                            userId,
                            'POST',
                            { website_url: seoWebsiteUrl, keywords_to_target }
                        );
                        break;
                    case "brandGenerator":
                        const { product_service_description, target_audience: brandTargetAudience, desired_vibe } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/brandGenerator',
                            userId,
                            'POST',
                            { product_service_description, target_audience: brandTargetAudience, desired_vibe }
                        );
                        break;
                    case "marketingStrategyGenerator":
                        const {
                            business,
                            targetAudience,
                            objective,
                            budget_level: marketingBudgetLevel,
                            strategyType,
                        } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/marketingStrategyGenerator',
                            userId,
                            'POST',
                            {
                                business,
                                targetAudience,
                                objective,
                                budget_level: marketingBudgetLevel,
                                strategyType,
                            }
                        );
                        break;
                    case "campaignEmailGenerator":
                        const { campaign_goal, offer_details: ceOfferDetails, target_segment, num_emails } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/campaignEmailGenerator',
                            userId,
                            'POST',
                            { campaign_goal, offer_details: ceOfferDetails, target_segment, num_emails }
                        );
                        break;
                    case "internetSearchTool":
                        const { query } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/search/internet',
                            userId,
                            'GET',
                            // Cambia 'query' por 'q' aquí
                            { q: query }
                        );
                        break;
                    case "contentEmailGenerator":
                        const { topic: contentEmailTopic, key_learnings, call_to_action: contentEmailCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/contentEmailGenerator',
                            userId,
                            'POST',
                            { topic: contentEmailTopic, key_learnings, call_to_action: contentEmailCTA }
                        );
                        break;
                    case "welcomeFlowEmailGenerator":
                        const { company_name, product_service_overview, num_emails_in_flow, main_goal } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/welcomeFlowEmailGenerator',
                            userId,
                            'POST',
                            { company_name, product_service_overview, num_emails_in_flow, main_goal }
                        );
                        break;
                    case "postPurchaseFlowEmailGenerator":
                        const { product_purchased, flow_goal, num_emails_in_flow: ppNumEmails } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator',
                            userId,
                            'POST',
                            { product_purchased, flow_goal, num_emails_in_flow: ppNumEmails }
                        );
                        break;
                    case "abandonedCartEmailGenerator":
                        const { product_name: acProductName, discount_offer, urgency_factor: acUrgencyFactor } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/abandonedCartEmailGenerator',
                            userId,
                            'POST',
                            { product_name: acProductName, discount_offer, urgency_factor: acUrgencyFactor }
                        );
                        break;
                    case "winBackFlowEmailGenerator":
                        const { reason_for_inactivity, new_offer_or_feature, num_emails_in_flow: wbNumEmails } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/winBackFlowEmailGenerator',
                            userId,
                            'POST',
                            { reason_for_inactivity, new_offer_or_feature, num_emails_in_flow: wbNumEmails }
                        );
                        break;
                    case "facebookAdsWriter":
                        const {
                            product_service_name: adProductName,
                            target_audience: adTargetAudience,
                            key_benefit: adKeyBenefit,
                            call_to_action: fbAdCTA,
                            ad_objective,
                        } = functionArgs;
                        const apiResponse = await callInternalIntegrationApi(
                            '/api/integrations/social/facebookAdsWriter',
                            userId,
                            'POST',
                            {
                                product_service_name: adProductName,
                                target_audience: adTargetAudience,
                                key_benefit: adKeyBenefit,
                                call_to_action: fbAdCTA,
                                ad_objective: ad_objective,
                            }
                        );
                        if (apiResponse.status === "success" && apiResponse.action_details?.ad_content) {
                            const adContent = apiResponse.action_details.ad_content;
                            const adText =
                                `${adContent.headline}\n\n` +
                                `${adContent.body}\n\n` +
                                `Llamada a la acción: ${adContent.call_to_action_button}`;
                            const initialArgs = {
                                platform: 'Facebook',
                                text: adText,
                                mediaUrl: '',
                                postType: 'Anuncio de Venta',
                            };
                            const actionDetails = {
                                platform: 'Facebook',
                                text: adText,
                                mediaUrl: '',
                                postType: 'Anuncio de Venta',
                            };
                            toolResult = {
                                type: 'modal_action',
                                functionName: 'facebookAdsWriter',
                                arguments: functionArgs,
                                result: {
                                    status: "success",
                                    message: "Contenido de red social generado. Por favor, revisa y confirma.",
                                    initialArgs: initialArgs,
                                    actionDetails: actionDetails,
                                }
                            };
                        } else {
                            toolResult = {
                                type: 'modal_action',
                                functionName: 'facebookAdsWriter',
                                arguments: functionArgs,
                                result: {
                                    status: "error",
                                    message: apiResponse.message || "Error al generar el anuncio de Facebook.",
                                }
                            };
                        }
                        break;
                    case "xPostGenerator":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/xPostGenerator',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "tikTokWriter":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/tikTokWriter',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "socialMediaStrategy":
                        const { platforms, content_pillars, frequency_per_platform, target_audience: smTargetAudience } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/socialMediaStrategy',
                            userId,
                            'POST',
                            { platforms, content_pillars, frequency_per_platform, target_audience: smTargetAudience }
                        );
                        break;
                    case "viralTrendFinder":
                        const { industry, platform_focus } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/viralTrendFinder',
                            userId,
                            'POST',
                            { industry, platform_focus }
                        );
                        break;
                    case "blogPostWriter":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/content/blogPostWriter',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "seoBlogWriter":
                        const { main_keyword, secondary_keywords, topic_context, length: seoBlogLength } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/seo/seoBlogWriter',
                            userId,
                            'POST',
                            { main_keyword, secondary_keywords, topic_context, length: seoBlogLength }
                        );
                        break;
                    case "youtubeScriptWriter":
                        const { length, keywords, tone, details } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/content/youtubeScriptWriter',
                            userId,
                            'POST',
                            { topic: functionArgs.topic, length, keywords, tone, details }
                        );
                        break;
                    case "productDescriptionWriter":
                        const { product_name: pdwProductName, key_features, target_customer_benefits, tone: pdwTone } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/product/productDescriptionWriter',
                            userId,
                            'POST',
                            { product_name: pdwProductName, key_features, target_customer_benefits, tone: pdwTone }
                        );
                        break;
                    case "productLauncher":
                        const { product_name: plProductName, launch_date, target_market, marketing_channels } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/product/productLauncher',
                            userId,
                            'POST',
                            { product_name: plProductName, launch_date, target_market, marketing_channels }
                        );
                        break;
                    case "targetAudienceAnalyzer":
                        const { product_service_name: taaProductName, current_customer_description, industry_context: taaIndustryContext } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/targetAudienceAnalyzer',
                            userId,
                            'POST',
                            { product_service_name: taaProductName, current_customer_description, industry_context: taaIndustryContext }
                        );
                        break;
                    case "salesContractGenerator":
                        const { buyer_name, seller_name, item_description, sale_price, payment_terms, delivery_details } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/salesContractGenerator',
                            userId,
                            'POST',
                            { buyer_name, seller_name, item_description, sale_price, payment_terms, delivery_details }
                        );
                        break;
                    case "investorUpdatesEmailWriter":
                        const { company_name: iuCompany, key_achievements, future_plans, request_or_next_steps } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/investor/investorUpdatesEmailWriter',
                            userId,
                            'POST',
                            { company_name: iuCompany, key_achievements, future_plans, request_or_next_steps }
                        );
                        break;
                    case "reelsScriptWriter":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/reelsScriptWriter',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "marginCalculator":
                        const { cost_price, selling_price } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/marginCalculator',
                            userId,
                            'POST',
                            { cost_price, selling_price }
                        );
                        break;
                    case "sendOutlookEmail":
                        const { to: oeTo, subject: oeSubject, body: oeBody } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/outlook/email/send',
                            userId,
                            'POST',
                            { userId, to: oeTo, subject: oeSubject, body: oeBody }
                        );
                        break;

                    case "createOutlookCalendarEvent":
                        // 🔑 Fix: Rename the desctructured variable to 'ocAttendees' to ensure uniqueness.
                        const { subject: ocSubject, content: ocContent, startDateTime, endDateTime, attendees: ocAttendees = [] } = functionArgs;

                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/outlook/calendar/create',
                            userId,
                            'POST',
                            {
                                userId,
                                subject: ocSubject,
                                content: ocContent,
                                startDateTime,
                                endDateTime,
                                // Pass the uniquely named variable to the API call payload
                                attendees: ocAttendees
                            }
                        );
                        break;
                        
                    case "listOutlookEmails":
                        const { filter: olFilter, top: olTop } = functionArgs; // filter y top son opcionales
                        toolResult = await callInternalIntegrationApi(
                            // Nota: Usamos GET para listar datos y pasamos los argumentos como query params
                            `/api/integrations/outlook/email/list?userId=${userId}&filter=${olFilter || ''}&top=${olTop || ''}`,
                            userId,
                            'GET'
                        );
                        break;
                    case "profitLossCalculator":
                        const { total_revenue, total_expenses, period_description } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/profitLossCalculator',
                            userId,
                            'POST',
                            { total_revenue, total_expenses, period_description }
                        );
                        break;
                    case "roiCalculator":
                        const { net_profit, cost_of_investment, project_name } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/roiCalculator',
                            userId,
                            'POST',
                            { net_profit, cost_of_investment, project_name }
                        );
                        break;
                    case "salesForecaster":
                        const { historical_sales_data, forecast_period, growth_assumptions } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/salesForecaster',
                            userId,
                            'POST',
                            { historical_sales_data, forecast_period, growth_assumptions }
                        );
                        break;
                    case "financialReporter":
                        const { financial_data_source, report_type, start_date: frStartDate, end_date: frEndDate, key_metrics_to_highlight } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/financialReporter',
                            userId,
                            'POST',
                            { financial_data_source, report_type, start_date: frStartDate, end_date: frEndDate, key_metrics_to_highlight }
                        );
                        break;
                    case "tikTokWriter":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/tikTokWriter',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    default:
                        toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
                        break;
                }
                console.log(`Resultado de la función ${functionName}:`, toolResult);

            } catch (apiError: any) {
                console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
                toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}. Por favor, inténtalo de nuevo o contacta con soporte si el problema persiste.` };
            }

            // --- Segunda Llamada (Para interpretar el resultado de la herramienta) ---
            // El initialCompletion aquí se usó para determinar el tool_call, NO para el contenido.
            const secondResponseMessages = [
                ...openaiMessages,
                initialCompletion!.choices[0].message,
            ];

            // Aseguramos que la respuesta de la herramienta se inyecte en el historial
            if (toolResult && toolResult.status !== "pending_info") {
                secondResponseMessages.push({
                    //@ts-ignore
                    tool_call_id: primaryToolCall.id,
                    role: "tool",
                    name: functionName,
                    content: JSON.stringify(toolResult),
                });
            }

            const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
                model: model,
                messages: secondResponseMessages as any,
                temperature: 0.7,
                max_tokens: COMPLETION_MAX_TOKENS,
            };

            if (hasTools) {
                (finalCompletionParams as any).tools = tools;
                (finalCompletionParams as any).tool_choice = "auto";
            }


            if (stream) {
                const secondCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                    ...finalCompletionParams,
                    stream: true,
                });

                return new ReadableStream({
                    async start(controller) {
                        for await (const chunk of secondCompletionStream) {
                            const content = chunk.choices[0]?.delta?.content || '';
                            if (content) {
                                controller.enqueue(content);
                            }
                        }
                        controller.close();
                    },
                });
            } else {
                const secondCompletionNonStream: OpenAI.Chat.Completions.ChatCompletion = await openai.chat.completions.create({
                    ...finalCompletionParams,
                    stream: false,
                });
                const finalContent = secondCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
                console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
                return finalContent;
            }

        } else {
            // --- 6. Flujo No Tool-Call (Si stream es false) ---
            // Aquí caería el caso original de latencia: no tool call, no stream.
            // Si estamos aquí, `initialCompletion` ya contiene la respuesta final (no tool call).
            const finalContent = initialCompletion!.choices[0]?.message?.content?.trim() ?? '';
            console.log("✅ Normal LLM Response (NOT streamed - Final Fallback):", finalContent);
            return finalContent;
        }
    } catch (err: any) {
        console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
        if (stream) {
            return new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`));
                    controller.close();
                },
            });
        } else {
            return `Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`;
        }
    }
}


// --- NUEVA FUNCIÓN DE UTILERÍA PARA MANEJAR STREAMING DE TOOL CALLS (UNIFICADA) ---
// Esta función ahora contiene la lógica para detener el stream y procesar el Tool Call
// devolviendo un ReadableStream o el objeto ModalActionState según corresponda.
async function handleStreamingToolCall(
    streamingCompletion: Stream<OpenAI.Chat.Completions.ChatCompletionChunk>,
    commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
    context: { COMPLETION_MAX_TOKENS: number; userId: string; files: any; tools: any; }
): Promise<ReadableStream | { type: 'modal_action'; functionName: string; arguments: any; result?: any; }> {
//@ts-ignore
    let toolCalls: Array<OpenAI.Chat.Completions.ChatCompletionMessage.ToolCall> = [];
    let toolCallStarted = false;
    let functionName = '';
    let functionArgsString = '';
    let streamController: ReadableStreamDefaultController<any> | null = null;
    let finishReason = '';
    let streamClosed = false; // 🟢 NUEVA BANDERA: Para evitar llamar a close() dos veces.

    // 1. Crear un ReadableStream externo para enviar datos al cliente
    const outputStream = new ReadableStream({
        start(controller) {
            streamController = controller;
        },
        // Añadir lógica de pull/cancel si es necesario
    });

    // 2. Procesar el stream de OpenAI
    for await (const chunk of streamingCompletion) {
    const content = chunk.choices[0]?.delta?.content || '';
    const deltaToolCalls = chunk.choices[0]?.delta?.tool_calls;
    finishReason = chunk.choices[0]?.finish_reason || finishReason;

    // Detección de Tool Call
    if (deltaToolCalls && deltaToolCalls.length > 0) {
        
        // 🟢 CORRECCIÓN DEL LOG: Solo loguear si NO había empezado previamente.
        if (!toolCallStarted) {
            console.log("⚠️ Tool Call detectado durante el FAST PATH. Deteniendo envío al cliente.");
        }
        
        // El estado se actualiza después de la comprobación del log
        toolCallStarted = true;
        
        // 🐛 CORRECCIÓN CRÍTICA: Cerramos el stream SOLO UNA VEZ.
        if (streamController && !streamClosed) { 
            //@ts-ignore
            streamController.close();
            streamClosed = true; 
        }

        // Acumular los datos de la llamada de herramienta
        for (const call of deltaToolCalls) {
            // ... (el resto del código de acumulación se mantiene igual)
            if (call.id && call.function) {
                //@ts-ignore
                toolCalls.push(call as OpenAI.Chat.Completions.ChatCompletionMessage.ToolCall);
                functionName = call.function.name || functionName;
                functionArgsString += call.function.arguments || '';
            } else if (call.function?.arguments) {
                // Argumentos adicionales
                functionArgsString += call.function.arguments;
            }
        }
    }

    // Transmitir texto si aún NO ha empezado la tool call
    if (content && !toolCallStarted && streamController) {
        //@ts-ignore
        streamController.enqueue(new TextEncoder().encode(content));
    }

    // 3. Condición de salida si se detecta un Tool Call finalizado
    if (toolCallStarted && (finishReason === 'tool_calls' || finishReason === 'stop')) {
          break; // Salir del bucle for await para procesar el tool call
    } 
    
    // 4. Si el stream termina naturalmente sin un tool call, devolver el stream
    if (finishReason && !toolCallStarted) {
        // Asegurar que se cierra una vez en este camino si el stream termina naturalmente
        if (streamController && !streamClosed) { 
            //@ts-ignore
            streamController.close();
            streamClosed = true;
        }
        return outputStream; 
    }
}

    // --- Lógica post-stream: Si NO se detectó tool call, devolver el stream (fallo seguro) ---
    if (!toolCallStarted) {
        // En este punto, el stream ya se cerró si se llegó al final del bucle sin un toolCall.
        return outputStream;
    }

    // --- Lógica post-stream: SÍ se detectó un tool call (Tool Call Chain) ---

    // 5. Simular la initialCompletion (basada en los datos del stream)
    const initialCompletion: OpenAI.Chat.Completions.ChatCompletion = {
        id: 'streamed_tool_call',
        choices: [{
            finish_reason: 'tool_calls',
            index: 0,
            //@ts-ignore
            message: { role: 'assistant', tool_calls: toolCalls }
        }],
        created: Date.now(),
        model: commonParams.model,
        object: 'chat.completion',
    };
    
    const primaryToolCall = toolCalls[0];
    
    let functionArgs: Record<string, any>;
    let toolResult: any = { status: "error", message: "Resultado de herramienta no inicializado o error en la llamada." };

    try {
        functionArgs = functionArgsString ? JSON.parse(functionArgsString) : {};
    } catch (parseError) {
        console.error(`❌ Error al parsear argumentos JSON para ${functionName} (del tool_call reconstruido):`, parseError);
        toolResult = { status: "error", message: `Lo siento, hubo un problema al interpretar los argumentos para esta acción.` };
        functionArgs = {};
    }

    // --- 5.1 Replicar Lógica de Inyección de Base64 (usando context.files) ---
    
    if (functionName === 'uploadGoogleDriveFile' && context.files && context.files.length > 0) {
        const firstAttachedFile = context.files[0];
        functionArgs.content_base64 = firstAttachedFile.base64;
        functionArgs.filename = firstAttachedFile.name;
        functionArgs.mime_type = firstAttachedFile.type;
    }
    if (functionName === 'createInstagramPost' && context.files && context.files.length > 0) {
        const firstAttachedImage = context.files.find((f: any) => f.type.startsWith('image/'));
        if (firstAttachedImage) {
            functionArgs.image_base64 = firstAttachedImage.base64;
            functionArgs.is_video = firstAttachedImage.type.startsWith('video/');
        }
    }
    if (functionName === 'createFacebookPagePost' && context.files && context.files.length > 0) {
        const firstAttachedMedia = context.files.find((f: any) => f.type.startsWith('image/') || f.type.startsWith('video/'));
        if (firstAttachedMedia) {
            functionArgs.image_base64 = firstAttachedMedia.base64;
        }
    }
    if (functionName === 'createLinkedInPost' && context.files && context.files.length > 0) {
        const firstAttachedImage = context.files.find((f: any) => f.type.startsWith('image/'));
        if (firstAttachedImage) {
            functionArgs.image_base64 = firstAttachedImage.base64;
        }
    }
    
    // --- 5.2 Replicar Lógica de Validación de Argumentos ---
    const toolDefinition = allAvailableTools.find(t => t.function.name === functionName);

    if (toolDefinition && toolDefinition.function.parameters && toolDefinition.function.parameters.required) {
        const missingParams = toolDefinition.function.parameters.required.filter(
            param => {
                const argValue = functionArgs[param];
                return argValue === undefined || argValue === null || (typeof argValue === 'string' && argValue.trim() === '');
            }
        );

        if (missingParams.length > 0) {
            toolResult = {
                status: "pending_info",
                message: `Para poder ejecutar la acción de ${toolDefinition.function.description.split('.')[0].toLowerCase()}, necesito la siguiente información: ${missingParams.map(p => `"${p}"`).join(', ')}.`,
                missing_parameters: missingParams,
                action_details: functionArgs,
            };
            
            // ⭐ DEVOLUCIÓN DEL MODAL (PENDIENTE DE INFORMACIÓN) ⭐
            return { 
                type: 'modal_action',
                functionName: functionName,
                arguments: functionArgs,
                result: toolResult
            };
        }
    }
    
    // 5.3 Replicar Check de Modal de Confirmación
    if (TOOLS_REQUIRING_MODAL.includes(functionName)) {
        console.log(`✨ Herramienta '${functionName}' requiere modal. Devolviendo JSON al frontend para confirmación.`);
        
        // ⭐ DEVOLUCIÓN DEL MODAL (CONFIRMACIÓN) ⭐
        return {
            type: 'modal_action',
            functionName: functionName,
            arguments: functionArgs,
        };
    }

    // 5.4 Ejecución de la Herramienta (Mismo switch/case de askCoreAI)
    console.log(`➡️ Intentando ejecutar la función (Streaming Tool Path): ${functionName} con argumentos:`, functionArgs);
    
    try {
        switch (functionName) {
            // ************ COMIENZO DE CASOS DE EJECUCIÓN (Copiado exacto) ************
            case "checkNotionConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/notion/checkConnection', context.userId);
                break;
            case "checkShopifyConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/shopify/checkConnection', context.userId);
                break;
            case "checkInstagramConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/instagram/checkConnection', context.userId);
                break;
            case "checkFacebookConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/facebook/checkConnection', context.userId);
                break;
            case "checkGoogleDriveConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/drive/checkConnection', context.userId);
                break;
            case "checkGoogleCalendarConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/calendar/checkConnection', context.userId);
                break;
            case "checkGmailConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/gmail/checkConnection', context.userId);
                break;
            case "checkLinkedInConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/checkConnection', context.userId);
                break;
            case "linkedInSender":
                const { connection_name: senderConnectionName, message_body } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/linkedInSender',
                    context.userId,
                    'POST',
                    { connection_name: senderConnectionName, message_body }
                );
                break;
            case "createShopifyProduct":
                const { name, price, description, image_base64 } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/createProduct',
                    context.userId,
                    'POST',
                    { name, price, description, image_base64 }
                );
                break;
            case "getShopifySalesSummary":
                const { period } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/getSalesSummary',
                    context.userId,
                    'GET',
                    { period }
                );
                break;
            case "getShopifyOrders":
                const { status, limit } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/getOrders',
                    context.userId,
                    'GET',
                    { status, limit }
                );
                break;
            case "updateShopifyProductStock":
                const { productId: stockProductId, newStock } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/updateProductStock',
                    context.userId,
                    'POST',
                    { productId: stockProductId, newStock }
                );
                break;
            case "updateShopifyProductPrice":
                const { productId: priceProductId, newPrice } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/updateProductPrice',
                    context.userId,
                    'POST',
                    { productId: priceProductId, newPrice }
                );
                break;
            case "getShopifyProductDetails":
                const { productId: detailsProductId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/getProductDetails',
                    context.userId,
                    'GET',
                    { productId: detailsProductId }
                );
                break;
            case "searchShopifyProduct":
                const { query: searchQuery } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/shopify/searchProduct',
                    context.userId,
                    'GET',
                    { query: searchQuery }
                );
                break;
            case "sendGmailEmail":
                const { to, subject, body, cc, bcc, attachments } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/gmail/sendEmail',
                    context.userId,
                    'POST',
                    { to, subject, body, cc, bcc, attachments }
                );
                break;
            case "listGmailEmails":
                const { query: emailQuery, max_results: emailMaxResults, labels: emailLabels } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/gmail/listEmails',
                    context.userId,
                    'GET',
                    { query: emailQuery, max_results: emailMaxResults, labels: emailLabels }
                );
                break;
            case "readGmailEmail":
                const { email_id: readEmailId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/gmail/readEmail',
                    context.userId,
                    'GET',
                    { email_id: readEmailId }
                );
                break;
            case "createGmailDraft":
                const { to: draftTo, subject: draftSubject, body: draftBody, cc: draftCc, bcc: draftBcc, attachments: draftAttachments } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/gmail/createDraft',
                    context.userId,
                    'POST',
                    { to: draftTo, subject: draftSubject, body: draftBody, cc: draftCc, bcc: draftBcc, attachments: draftAttachments }
                );
                break;
            case "replyToGmailEmail":
                const { email_id: replyEmailId, body: replyBody, reply_all: replyAll } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/gmail/replyToEmail',
                    context.userId,
                    'POST',
                    { email_id: replyEmailId, body: replyBody, reply_all: replyAll }
                );
                break;
            case "createGoogleCalendarEvent":
                const { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/calendar/createEvent',
                    context.userId,
                    'POST',
                    { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees }
                );
                break;
            case "uploadGoogleDriveFile":
                const { filename: driveFilename, mime_type: driveMimeType, content_base64: finalDriveContentBase64, parent_folder_id: driveParentFolderId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/drive/uploadFile',
                    context.userId,
                    'POST',
                    { filename: driveFilename, mime_type: driveMimeType, content_base64: finalDriveContentBase64, parent_folder_id: driveParentFolderId }
                );
                break;
            case "listGoogleDriveFiles":
                const { query: driveQuery, mime_type: driveMimeTypeFilter, folder_id, max_results: driveMaxResults } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/drive/listFiles',
                    context.userId,
                    'GET',
                    { query: driveQuery, mime_type: driveMimeTypeFilter, folder_id, max_results: driveMaxResults }
                );
                break;
            case "shareGoogleDriveFile":
                const { file_id, recipient_email, role: sgdfRole } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/drive/shareFile',
                    context.userId,
                    'POST',
                    { file_id, recipient_email, role: sgdfRole }
                );
                break;
            case "createGoogleDriveFolder":
                const { folder_name, parent_folder_id: newFolderParentId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/drive/createFolder',
                    context.userId,
                    'POST',
                    { folder_name, parent_folder_id: newFolderParentId }
                );
                break;
            case "getGoogleDriveFileDetails":
                const { file_id: driveFileDetailsId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/drive/getFileDetails',
                    context.userId,
                    'GET',
                    { file_id: driveFileDetailsId }
                );
                break;
            case "createNotionPage":
                const { title, content, parent_id, is_database_item, properties } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/notion/createPage',
                    context.userId,
                    'POST',
                    { title, content, parent_id, is_database_item, properties }
                );
                break;
            case "updateNotionPage":
                const { page_id: notionPageId, new_content, properties_to_update } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/notion/updatePage',
                    context.userId,
                    'POST',
                    { page_id: notionPageId, new_content, properties_to_update }
                );
                break;
            case "searchNotion":
                const { query: notionSearchQuery, filter_property } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/notion/search',
                    context.userId,
                    'GET',
                    { query: notionSearchQuery, filter_property }
                );
                break;
            case "getNotionPageContent":
                const { page_id: notionContentPageId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/notion/getPageContent',
                    context.userId,
                    'GET',
                    { page_id: notionContentPageId }
                );
                break;
            case "createInstagramPost":
                const { facebook_page_id, media_url, caption, is_video, image_base64: instaImageBase64 } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/instagram/createPost',
                    context.userId,
                    'POST',
                    { facebook_page_id, media_url, caption, is_video, image_base64: instaImageBase64 }
                );
                break;
            case "getInstagramPostInsights":
                const { instagram_media_id, facebook_page_id: instaInsightsPageId, metric_types: instaMetricTypes } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/instagram/getPostInsights',
                    context.userId,
                    'GET',
                    { instagram_media_id, facebook_page_id: instaInsightsPageId, metric_types: instaMetricTypes }
                );
                break;
            case "createFacebookPagePost":
                const { page_id, message, link_url, image_url: fbImageUrl, video_url, image_base64: fbImageBase64 } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/facebook/createPagePost',
                    context.userId,
                    'POST',
                    { page_id, message, link_url, image_url: fbImageUrl, video_url, image_base64: fbImageBase64 }
                );
                break;
            case "getFacebookPageInsights":
                const { page_id: fbInsightsPageId, metric_types: fbMetricTypes, period: fbPeriod } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/facebook/getFacebookPageInsights',
                    context.userId,
                    'GET',
                    { page_id: fbInsightsPageId, metric_types: fbMetricTypes, period: fbPeriod }
                );
                break;
            case "getFacebookPageDetails":
                const { page_id: fbDetailsPageId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/facebook/getPageDetails',
                    context.userId,
                    'GET',
                    { page_id: fbDetailsPageId }
                );
                break;
            case "listFacebookManagedPages":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/facebook/listManagedPages',
                    context.userId,
                    'GET'
                );
                break;
            case "createLinkedInPost":
                const { text_content, visibility, target_urn, share_url, image_url: liImageUrl, image_base64: liImageBase64 } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/linkedin/createPost',
                    context.userId,
                    'POST',
                    { text_content, visibility, target_urn, share_url, image_url: liImageUrl, image_base64: liImageBase64 }
                );
                break;
            case "getLinkedInPersonalProfile":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/linkedin/getPersonalProfile',
                    context.userId,
                    'GET'
                );
                break;
            case "getLinkedInOrganizationDetails":
                const { organization_urn } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/linkedin/getOrganizationDetails',
                    context.userId,
                    'GET',
                    { organization_urn }
                );
                break;
            case "listLinkedInManagedOrganizations":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/linkedin/listManagedOrganizations',
                    context.userId,
                    'GET'
                );
                break;
            case "customerChatResponder":
                const { message_context, response_style, additional_info } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/customer/chatResponder',
                    context.userId,
                    'POST',
                    { message_context, response_style, additional_info }
                );
                break;
            case "customerEmailResponder":
                const { email_content, response_tone, key_points_to_address } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/customer/emailResponder',
                    context.userId,
                    'POST',
                    { email_content, response_tone, key_points_to_address }
                );
                break;
            case "checkSlackConnection":
                toolResult = await callInternalIntegrationApi('/api/integrations/slack/checkConnection', context.userId);
                break;
            case "sendSlackMessage":
                const { workspaceId: smWorkspaceId, channel, text, thread_ts } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/slack/actions/post-message-test', // <- Ruta del endpoint POST
                    context.userId,
                    'POST',
                    { workspaceId: smWorkspaceId, channel, text, thread_ts }
                );
                break;

            case "getSlackUserInfo":
                const { workspaceId: suiWorkspaceId, userId: slackUserId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    // Nota: El endpoint real necesita ambos IDs, aunque el userId en la URL sea redundante con la cabecera
                    `/api/slack/actions/get-user-info?workspaceId=${suiWorkspaceId}&userId=${slackUserId}`,
                    context.userId,
                    'GET'
                );
                break;

            case "getSlackFileInfo":
                const { userId: sfiUserId, fileId } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    // Este endpoint usa el token de usuario (xoxp), por eso pasamos el userId de la app
                    `/api/slack/actions/get-file-info?userId=${sfiUserId}&fileId=${fileId}`,
                    context.userId,
                    'GET'
                );
                break;
            case "supportReportCreator":
                const { feedback_data, report_period, focus_areas } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/support/reportCreator',
                    context.userId,
                    'POST',
                    { feedback_data, report_period, focus_areas }
                );
                break;
            case "faqGenerator":
                const { product_or_brand_name, common_questions, source_material, num_questions } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/content/faqGenerator',
                    context.userId,
                    'POST',
                    { product_or_brand_name, common_questions, source_material, num_questions }
                );
                break;
            case "productManualGenerator":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/product/manualGenerator',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            case "scheduleCreator":
                const { tasks, start_date, daily_work_hours } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/productivity/scheduleCreator',
                    context.userId,
                    'POST',
                    { tasks, start_date, daily_work_hours }
                );
                break;
            case "imageGeneration":
                const { prompt: imgGenPrompt, style: imgGenStyle, aspect_ratio: imgGenAspectRatio, num_images: imgGenNumImages } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/image/generate',
                    context.userId,
                    'POST',
                    { prompt: imgGenPrompt, style: imgGenStyle, aspect_ratio: imgGenAspectRatio, num_images: imgGenNumImages }
                );
                break;
            case "marketingBuddy":
                const { question, context: marketingContext } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/marketing/marketingBuddy',
                    context.userId,
                    'POST',
                    { question, context: marketingContext }
                );
                break;
            case "productPageOptimizer":
                const { product_page_url, optimization_focus } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/ecommerce/productPageOptimizer',
                    context.userId,
                    'POST',
                    { product_page_url, optimization_focus }
                );
                break;
            case "seoAuditor":
                const { website_url: seoWebsiteUrl, keywords_to_target } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/seo/auditor',
                    context.userId,
                    'POST',
                    { website_url: seoWebsiteUrl, keywords_to_target }
                );
                break;
            case "brandGenerator":
                const { product_service_description, target_audience: brandTargetAudience, desired_vibe } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/marketing/brandGenerator',
                    context.userId,
                    'POST',
                    { product_service_description, target_audience: brandTargetAudience, desired_vibe }
                );
                break;
            case "marketingStrategyGenerator":
                const {
                    business,
                    targetAudience,
                    objective,
                    budget_level: marketingBudgetLevel,
                    strategyType,
                } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/marketing/marketingStrategyGenerator',
                    context.userId,
                    'POST',
                    {
                        business,
                        targetAudience,
                        objective,
                        budget_level: marketingBudgetLevel,
                        strategyType,
                    }
                );
                break;
            case "campaignEmailGenerator":
                const { campaign_goal, offer_details: ceOfferDetails, target_segment, num_emails } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/campaignEmailGenerator',
                    context.userId,
                    'POST',
                    { campaign_goal, offer_details: ceOfferDetails, target_segment, num_emails }
                );
                break;
            case "contentEmailGenerator":
                const { topic: contentEmailTopic, key_learnings, call_to_action: contentEmailCTA } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/contentEmailGenerator',
                    context.userId,
                    'POST',
                    { topic: contentEmailTopic, key_learnings, call_to_action: contentEmailCTA }
                );
                break;
            case "welcomeFlowEmailGenerator":
                const { company_name, product_service_overview, num_emails_in_flow, main_goal } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/welcomeFlowEmailGenerator',
                    context.userId,
                    'POST',
                    { company_name, product_service_overview, num_emails_in_flow, main_goal }
                );
                break;
            case "postPurchaseFlowEmailGenerator":
                const { product_purchased, flow_goal, num_emails_in_flow: ppNumEmails } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator',
                    context.userId,
                    'POST',
                    { product_purchased, flow_goal, num_emails_in_flow: ppNumEmails }
                );
                break;
            case "abandonedCartEmailGenerator":
                const { product_name: acProductName, discount_offer, urgency_factor: acUrgencyFactor } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/abandonedCartEmailGenerator',
                    context.userId,
                    'POST',
                    { product_name: acProductName, discount_offer, urgency_factor: acUrgencyFactor }
                );
                break;
            case "winBackFlowEmailGenerator":
                const { reason_for_inactivity, new_offer_or_feature, num_emails_in_flow: wbNumEmails } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/emailMarketing/winBackFlowEmailGenerator',
                    context.userId,
                    'POST',
                    { reason_for_inactivity, new_offer_or_feature, num_emails_in_flow: wbNumEmails }
                );
                break;
            case "facebookAdsWriter":
                const {
                    product_service_name: adProductNameStream,
                    target_audience: adTargetAudienceStream,
                    key_benefit: adKeyBenefitStream,
                    call_to_action: fbAdCTAStream,
                    ad_objective: ad_objectiveStream,
                } = functionArgs;
                const apiResponseStream = await callInternalIntegrationApi(
                    '/api/integrations/social/facebookAdsWriter',
                    context.userId,
                    'POST',
                    {
                        product_service_name: adProductNameStream,
                        target_audience: adTargetAudienceStream,
                        key_benefit: adKeyBenefitStream,
                        call_to_action: fbAdCTAStream,
                        ad_objective: ad_objectiveStream,
                    }
                );
                if (apiResponseStream.status === "success" && apiResponseStream.action_details?.ad_content) {
                    const adContent = apiResponseStream.action_details.ad_content;
                    const adText =
                        `${adContent.headline}\n\n` +
                        `${adContent.body}\n\n` +
                        `Llamada a la acción: ${adContent.call_to_action_button}`;
                    const initialArgs = {
                        platform: 'Facebook',
                        text: adText,
                        mediaUrl: '',
                        postType: 'Anuncio de Venta',
                    };
                    const actionDetails = {
                        platform: 'Facebook',
                        text: adText,
                        mediaUrl: '',
                        postType: 'Anuncio de Venta',
                    };
                    toolResult = {
                        type: 'modal_action',
                        functionName: 'facebookAdsWriter',
                        arguments: functionArgs,
                        result: {
                            status: "success",
                            message: "Contenido de red social generado. Por favor, revisa y confirma.",
                            initialArgs: initialArgs,
                            actionDetails: actionDetails,
                        }
                    };
                } else {
                    toolResult = {
                        type: 'modal_action',
                        functionName: 'facebookAdsWriter',
                        arguments: functionArgs,
                        result: {
                            status: "error",
                            message: apiResponseStream.message || "Error al generar el anuncio de Facebook.",
                        }
                    };
                }
                break;
            case "xPostGenerator":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/xPostGenerator',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            case "tikTokWriter":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/tikTokWriter',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            case "socialMediaStrategy":
                const { platforms, content_pillars, frequency_per_platform, target_audience: smTargetAudience } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/socialMediaStrategy',
                    context.userId,
                    'POST',
                    { platforms, content_pillars, frequency_per_platform, target_audience: smTargetAudience }
                );
                break;
            case "viralTrendFinder":
                const { industry, platform_focus } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/marketing/viralTrendFinder',
                    context.userId,
                    'POST',
                    { industry, platform_focus }
                );
                break;
            case "blogPostWriter":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/content/blogPostWriter',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            case "seoBlogWriter":
                const { main_keyword, secondary_keywords, topic_context, length: seoBlogLength } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/seo/seoBlogWriter',
                    context.userId,
                    'POST',
                    { main_keyword, secondary_keywords, topic_context, length: seoBlogLength }
                );
                break;
            case "youtubeScriptWriter":
                const { length, keywords, tone, details } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/content/youtubeScriptWriter',
                    context.userId,
                    'POST',
                    { topic: functionArgs.topic, length, keywords, tone, details }
                );
                break;
            case "productDescriptionWriter":
                const { product_name: pdwProductName, key_features, target_customer_benefits, tone: pdwTone } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/product/productDescriptionWriter',
                    context.userId,
                    'POST',
                    { product_name: pdwProductName, key_features, target_customer_benefits, tone: pdwTone }
                );
                break;
            case "productLauncher":
                const { product_name: plProductName, launch_date, target_market, marketing_channels } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/product/productLauncher',
                    context.userId,
                    'POST',
                    { product_name: plProductName, launch_date, target_market, marketing_channels }
                );
                break;
            case "targetAudienceAnalyzer":
                const { product_service_name: taaProductName, current_customer_description, industry_context: taaIndustryContext } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/marketing/targetAudienceAnalyzer',
                    context.userId,
                    'POST',
                    { product_service_name: taaProductName, current_customer_description, industry_context: taaIndustryContext }
                );
                break;
            case "salesContractGenerator":
                const { buyer_name, seller_name, item_description, sale_price, payment_terms, delivery_details } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/sales/salesContractGenerator',
                    context.userId,
                    'POST',
                    { buyer_name, seller_name, item_description, sale_price, payment_terms, delivery_details }
                );
                break;
            case "investorUpdatesEmailWriter":
                const { company_name: iuCompany, key_achievements, future_plans, request_or_next_steps } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/investor/investorUpdatesEmailWriter',
                    context.userId,
                    'POST',
                    { company_name: iuCompany, key_achievements, future_plans, request_or_next_steps }
                );
                break;
            case "reelsScriptWriter":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/reelsScriptWriter',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            case "marginCalculator":
                const { cost_price, selling_price } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/finance/marginCalculator',
                    context.userId,
                    'POST',
                    { cost_price, selling_price }
                );
                break;
            case "sendOutlookEmail":
                const { to: oeTo, subject: oeSubject, body: oeBody } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/outlook/email/send',
                    context.userId,
                    'POST',
                    { userId: context.userId, to: oeTo, subject: oeSubject, body: oeBody }
                );
                break;

            case "createOutlookCalendarEvent":
                const { subject: ocSubject, content: ocContent, startDateTime, endDateTime, attendees: ocAttendees = [] } = functionArgs;

                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/outlook/calendar/create',
                    context.userId,
                    'POST',
                    {
                        userId: context.userId,
                        subject: ocSubject,
                        content: ocContent,
                        startDateTime,
                        endDateTime,
                        attendees: ocAttendees
                    }
                );
                break;
                
            case "listOutlookEmails":
                const { filter: olFilter, top: olTop } = functionArgs; // filter y top son opcionales
                toolResult = await callInternalIntegrationApi(
                    // Nota: Usamos GET para listar datos y pasamos los argumentos como query params
                    `/api/integrations/outlook/email/list?userId=${context.userId}&filter=${olFilter || ''}&top=${olTop || ''}`,
                    context.userId,
                    'GET'
                );
                break;
            case "profitLossCalculator":
                const { total_revenue, total_expenses, period_description } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/finance/profitLossCalculator',
                    context.userId,
                    'POST',
                    { total_revenue, total_expenses, period_description }
                );
                break;
            case "roiCalculator":
                const { net_profit, cost_of_investment, project_name } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/finance/roiCalculator',
                    context.userId,
                    'POST',
                    { net_profit, cost_of_investment, project_name }
                );
                break;
            case "salesForecaster":
                const { historical_sales_data, forecast_period, growth_assumptions } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/finance/salesForecaster',
                    context.userId,
                    'POST',
                    { historical_sales_data, forecast_period, growth_assumptions }
                );
                break;
            case "financialReporter":
                const { financial_data_source, report_type, start_date: frStartDate, end_date: frEndDate, key_metrics_to_highlight } = functionArgs;
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/finance/financialReporter',
                    context.userId,
                    'POST',
                    { financial_data_source, report_type, start_date: frStartDate, end_date: frEndDate, key_metrics_to_highlight }
                );
                break;
            case "tikTokWriter":
                toolResult = await callInternalIntegrationApi(
                    '/api/integrations/social/tikTokWriter',
                    context.userId,
                    'POST',
                    functionArgs
                );
                break;
            default:
                toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
                break;
            // ************ FIN DE CASOS DE EJECUCIÓN ************
        }
        console.log(`Resultado de la función (Streaming Tool Path): ${functionName}:`, toolResult);

    } catch (apiError: any) {
        console.error(`❌ Error al ejecutar la API (Streaming Tool Path) para ${functionName}:`, apiError);
        toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}.` };
    }


    // 5.5 Llamada Final del LLM con el resultado de la herramienta (Streameada)
    const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
        model: commonParams.model,
        messages: [
            ...commonParams.messages,
            initialCompletion.choices[0].message,
            {
                //@ts-ignore
                tool_call_id: primaryToolCall.id,
                role: "tool",
                name: functionName,
                content: JSON.stringify(toolResult),
            }
        ] as any,
        temperature: 0.7,
        max_tokens: context.COMPLETION_MAX_TOKENS,
    };

    if (context.tools) {
        (finalCompletionParams as any).tools = context.tools;
        (finalCompletionParams as any).tool_choice = "auto";
    }

    console.log("➡️ Iniciando SEGUNDA llamada LLM (Streameada) para interpretar resultado de herramienta.");

    const secondCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
        ...finalCompletionParams,
        stream: true,
    });

    // ⭐ DEVOLUCIÓN DEL STREAM FINAL (DESPUÉS DE LA EJECUCIÓN DE LA HERRAMIENTA) ⭐
    return new ReadableStream({
        async start(controller) {
            for await (const chunk of secondCompletionStream) {
                const content = chunk.choices[0]?.delta?.content || '';
                if (content) {
                    controller.enqueue(new TextEncoder().encode(content));
                }
            }
            controller.close();
        },
    });
} 