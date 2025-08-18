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

// Función utilitaria para la llamada a la API interna, ahora más robusta.
// Se ha modificado para recibir el 'body' como un argumento directo, no de una petición.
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
        // AQUÍ ESTÁ EL CAMBIO CLAVE: Envía el 'body' directamente si existe
        body: (method === 'POST' || method === 'PUT') && body ? JSON.stringify(body) : undefined,
    };

    try {
        const response = await fetch(fullUrl, options);
        if (!response.ok) {
            let errorData;
            try {
                errorData = await response.json();
            } catch (parseError) {
                errorData = await response.text();
            }
            console.error(`🚨 Error en la API interna ${fullUrl} (${response.status}):`, errorData);
            throw new Error(typeof errorData === 'object' && errorData.message ? errorData.message : `Error desconocido (${response.status}) de la API interna: ${JSON.stringify(errorData)}`);
        }
        const data = await response.json();
        console.log(`✅ Respuesta de la API interna ${fullUrl}:`, data);
        return data;
    } catch (fetchError: any) {
        console.error(`❌ Fallo en la llamada fetch a ${fullUrl}:`, fetchError);
        throw fetchError;
    }
}

// Actualizado: Lista de herramientas que requieren una confirmación de modal del usuario antes de ejecutarse.
// Se incluyen acciones que implican creación de contenido, envíos, o cálculos importantes.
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
    // --- Nuevas Herramientas que requieren modal ---
    "customerChatResponder",
    "customerEmailResponder",
    "commentResponder",
    "supportReportCreator", // Genera un informe detallado, buena idea para confirmar
    "meetingNotesGenerator", // Genera notas, podría ser largo
    "emailGenerator",
    "faqGenerator",
    "toneChanger", // Modifica contenido
    "websiteTranslator", // Impacta en el sitio web
    "productManualGenerator", // Genera documento extenso
    "scheduleCreator", // Crea un plan complejo
    "studyHelper", // Genera contenido educativo
    "mealPlanner", // Genera un plan
    "workoutPlanner", // Genera un plan
    "tripPlanner", // Genera un itinerario
    "birthdayOrganizer", // Genera un plan de evento
    "removeBackground", // Modifica una imagen
    // "upscaleImage", // Eliminada según tu indicación
    "imageGeneration", // Genera nuevas imágenes
    "marketingBuddy", // Provee respuestas detalladas, podría ser larga
    "landingPageWriter", // Genera una página web
    "productPageOptimizer", // Da sugerencias de optimización
    "popUpTextGenerator", // Genera texto para pop-ups
    "seoAuditor", // Realiza una auditoría
    "shopifyStoreAnalyzer", // Analiza la tienda
    "brandGenerator", // Genera identidad de marca
    "marketingStrategyGenerator", // Genera una estrategia completa
    "newsletterStrategy", // Genera una estrategia
    "emailNewsletterWriter", // Escribe un newsletter
    "emailCalendarGenerator", // Genera un calendario
    "campaignEmailGenerator", // Genera emails de campaña
    "contentEmailGenerator", // Genera emails de contenido
    "welcomeFlowEmailGenerator", // Genera flujo de emails
    "postPurchaseFlowEmailGenerator", // Genera flujo de emails
    "abandonedCartEmailGenerator", // Genera emails
    "winBackFlowEmailGenerator", // Genera emails
    "facebookAdsWriter", // Escribe anuncios
    "facebookPostWriter", // Genera posts
    "linkedInNuke", // Genera posts
    "xPostGenerator", // Genera posts
    "tikTokWriter", // Genera guiones
    "reelsScriptWriter", // Genera guiones
    "socialMediaStrategy", // Genera estrategia
    "advertorialWriter", // Escribe advertorials
    "viralTrendFinder", // Encuentra tendencias
    "blogPostWriter", // Escribe blogs
    "seoBlogWriter", // Escribe blogs
    "youtubeScriptWriter", // Escribe guiones
    "productDescriptionWriter", // Escribe descripciones
    "productLauncher", // Crea un plan de lanzamiento
    "winningProductFinder", // Encuentra productos
    "businessIdeaGenerator", // Genera ideas de negocio
    "targetAudienceAnalyzer", // Analiza audiencia
    "competitorAnalyzer", // Analiza competidores
    "proposalBuilder", // Genera propuestas
    "salesContractGenerator", // Genera contratos
    "coldCalling", // Escribe guiones
    "closingCallScriptWriter", // Escribe guiones
    "discoveryCallScriptWriter", // Escribe guiones
    "coldEmailGenerator", // Escribe emails
    "followUpEmailGenerator", // Escribe emails
    "emailListBuilder", // Construye lista
    "negotiationAdvisor", // Ofrece consejos
    "customerTestimonial", // Redacta testimonios
    "investorUpdatesEmailWriter", // Redacta emails
    "emailOutreachSender", // Crea emails
    "vslWriter", // Redacta VSLs
    "resumeScreener", // Crea herramienta
    "employeeOnboard", // Crea plan
    "interviewPlanner", // Planifica
    "jobDescriptionWriter", // Crea descripción
    "linkedInOutreacher", // Genera correo
    "incentivePlanGenerator", // Crea plan
    "marginCalculator", // Realiza cálculo
    "profitLossCalculator", // Realiza cálculo
    "roiCalculator", // Realiza cálculo
    "salesForecaster", // Pronostica ventas
    "financialReporter", // Genera informe
    "balanceSheetGenerator", // Genera balance
];

// Definiciones de sobrecarga (actualizadas con el tipo de retorno corregido)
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
    confirmedAction?: { functionName: string; arguments: any; toolCallId?: string };
// ⭐⭐ CORRECCIÓN CLAVE AQUÍ: AÑADE `toolCallId` al tipo de retorno
}): Promise<ReadableStream | { type: 'modal_action'; functionName: string; arguments: any; result?: any; toolCallId?: string }>;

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
    confirmedAction?: { functionName: string; arguments: any; toolCallId?: string };
// ⭐⭐ CORRECCIÓN CLAVE AQUÍ: AÑADE `toolCallId` al tipo de retorno
}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result?: any; toolCallId?: string }>;


// Implementación principal (actualizada para incluir `confirmedAction` y su `toolCallId`)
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
    confirmedAction?: { functionName: string; arguments: any; toolCallId?: string };
}) {
    try {
        const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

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

        // Lógica para manejar la cancelación de un modal
        if (isModalCancelled) {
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


        // REFACTORIZADO: Construcción de parámetros para OpenAI más limpia y condicional
        const commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
            model: model,
            messages: openaiMessages as any,
            temperature: 0.7,
            max_tokens: COMPLETION_MAX_TOKENS,
        };

        const hasTools = tools && tools.length > 0;
        if (hasTools) {
            (commonParams as any).tools = tools;
            (commonParams as any).tool_choice = isModalConfirmation ? "none" : "auto";
        }

        //@ts-ignore
        let toolCalls: Array<OpenAI.Chat.Completions.ChatCompletionMessage.ToolCall> | undefined;
        let initialNonStreamingCompletion: OpenAI.Chat.Completions.ChatCompletion;

        if (isModalConfirmation) {
            console.log("ℹ️ Es una confirmación de modal.");
            // ⭐ CAMBIO CLAVE: Usa `confirmedAction` para construir toolCalls
            if (confirmedAction && confirmedAction.functionName && confirmedAction.arguments) {
                console.log(`✅ [isModalConfirmation] Usando acción confirmada: functionName: ${confirmedAction.functionName}, args:`, confirmedAction.arguments);
                toolCalls = [{
                    // Usa el toolCallId que el frontend te envió
                    id: confirmedAction.toolCallId || 'modal_confirmed_call',
                    type: 'function',
                    function: {
                        name: confirmedAction.functionName,
                        arguments: JSON.stringify(confirmedAction.arguments),
                    }
                }];
            } else {
                console.warn("⚠️ No se encontró confirmedAction o faltan propiedades. No se ejecutará la herramienta en la confirmación del modal.");
                toolCalls = undefined;
            }

            // Crear una mock completion para simular la respuesta de OpenAI
            initialNonStreamingCompletion = {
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
            initialNonStreamingCompletion = await openai.chat.completions.create({
                ...commonParams,
                stream: false,
            });
            toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;
        }

        // Lógica principal de ejecución de herramienta o respuesta LLM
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
                        result: toolResult,
                        toolCallId: primaryToolCall.id, // Pasa el ID original a la interfaz del frontend
                    };
                }
            }

            // Si la herramienta requiere un modal y NO es una confirmación de modal,
            // DEVOLVEMOS el JSON para que el frontend muestre el modal.
            if (TOOLS_REQUIRING_MODAL.includes(functionName) && !isModalConfirmation) {
                console.log(`✨ Herramienta '${functionName}' requiere modal. Devolviendo JSON al frontend para confirmación.`);
                return {
                    type: 'modal_action',
                    functionName: functionName,
                    arguments: functionArgs,
                    toolCallId: primaryToolCall.id, // ⭐ AÑADIDO: Pasa el ID original para que el frontend lo guarde
                };
            }

            // A PARTIR DE AQUÍ, LA HERRAMIENTA SE EJECUTA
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
                            '/api/integrations/facebook/getPageInsights',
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

                    // --- NUEVAS HERRAMIENTAS INTEGRACIÓN ---
                    // Herramientas de Soporte e Interacción con el Cliente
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
                    case "commentResponder":
                        const { comment_text, platform, response_type } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/commentResponder',
                            userId,
                            'POST',
                            { comment_text, platform, response_type }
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

                    // Herramientas de Productividad y Contenido General
                    case "meetingNotesGenerator":
                        const { transcript, key_topics, format } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/productivity/meetingNotesGenerator',
                            userId,
                            'POST',
                            { transcript, key_topics, format }
                        );
                        break;
                    case "emailGenerator":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/content/emailGenerator',
                            userId,
                            'POST',
                            functionArgs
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
                    case "toneChanger":
                        const { text, new_tone, new_format } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/content/toneChanger',
                            userId,
                            'POST',
                            { text, new_tone, new_format }
                        );
                        break;
                    case "websiteTranslator":
                        const { website_url: wtWebsiteUrl, target_language } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/website/translator',
                            userId,
                            'POST',
                            { website_url: wtWebsiteUrl, target_language }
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
                    case "studyHelper":
                        const { topic, study_goal, input_text, output_format } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/productivity/studyHelper',
                            userId,
                            'POST',
                            { topic, study_goal, input_text, output_format }
                        );
                        break;
                    case "mealPlanner":
                        const { dietary_preferences, num_days, meals_per_day, calorie_target } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/lifestyle/mealPlanner',
                            userId,
                            'POST',
                            { dietary_preferences, num_days, meals_per_day, calorie_target }
                        );
                        break;
                    case "workoutPlanner":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/lifestyle/workoutPlanner',
                            userId,
                            'POST',
                            functionArgs
                        );
                        break;
                    case "tripPlanner":
                        const { destination, duration_days, interests, budget_level } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/lifestyle/tripPlanner',
                            userId,
                            'POST',
                            { destination, duration_days, interests, budget_level }
                        );
                        break;
                    case "birthdayOrganizer":
                        const { person_name, preferences, budget, num_guests, event_type } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/lifestyle/birthdayOrganizer',
                            userId,
                            'POST',
                            { person_name, preferences, budget, num_guests, event_type }
                        );
                        break;

                    // Herramientas de Imagen y Contenido Visual
                    case "removeBackground":
                        const { image_url: rbImageUrl, output_format: imgOutputFormat } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/image/removeBackground',
                            userId,
                            'POST',
                            { image_url: rbImageUrl, output_format: imgOutputFormat }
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
                    // Herramientas de Marketing y Ventas (Generación de Contenido y Estrategia)
                    case "marketingBuddy":
                        const { question, context: marketingContext } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/marketingBuddy',
                            userId,
                            'POST',
                            { question, context: marketingContext }
                        );
                        break;
                    case "landingPageWriter":
                        const { product_service_name, target_audience: lpTargetAudience, key_benefits, call_to_action: landingCTA, unique_selling_proposition } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/landingPageWriter',
                            userId,
                            'POST',
                            { product_service_name, target_audience: lpTargetAudience, key_benefits, call_to_action: landingCTA, unique_selling_proposition }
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
                    case "popUpTextGenerator":
                        const { offer_details, call_to_action_text, urgency_factor } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/popUpTextGenerator',
                            userId,
                            'POST',
                            { offer_details, call_to_action_text, urgency_factor }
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
                    case "shopifyStoreAnalyzer":
                        const { store_url, analysis_focus } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/ecommerce/shopifyStoreAnalyzer',
                            userId,
                            'POST',
                            { store_url, analysis_focus }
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
                    case "newsletterStrategy":
                        const { industry_or_niche, target_audience, frequency, num_months } = functionArgs;
                        const missingParams = [];
                        if (!industry_or_niche) missingParams.push('industry_or_niche');
                        if (!target_audience) missingParams.push('target_audience');

                        if (missingParams.length > 0) {
                            return {
                                type: 'modal_action',
                                functionName: 'newsletterStrategy',
                                arguments: functionArgs,
                                result: {
                                    status: "pending_info",
                                    message: `Para poder generar una estrategia de newsletter, necesito la siguiente información: ${missingParams.map(p => `"${p}"`).join(', ')}.`,
                                    missing_parameters: missingParams,
                                    action_details: functionArgs,
                                },
                                toolCallId: primaryToolCall.id, // Pasa el ID original a la interfaz del frontend
                            };
                        }
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/newsletterStrategy',
                            userId,
                            'POST',
                            { industry_or_niche, target_audience, frequency, num_months }
                        );
                        break;
                    case "emailNewsletterWriter":
                        const { topic: newsTopic, key_points, call_to_action: newsCTA, tone: newsTone } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/emailNewsletterWriter',
                            userId,
                            'POST',
                            { topic: newsTopic, key_points, call_to_action: newsCTA, tone: newsTone }
                        );
                        break;
                    case "emailCalendarGenerator":
                        const { month, year, industry_focus: ecgIndustryFocus, target_audience: calTargetAudience } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/emailMarketing/emailCalendarGenerator',
                            userId,
                            'POST',
                            { month, year, industry_focus: ecgIndustryFocus, target_audience: calTargetAudience }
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
                                },
                            };
                        } else {
                            toolResult = {
                                type: 'modal_action',
                                functionName: 'facebookAdsWriter',
                                arguments: functionArgs,
                                result: {
                                    status: "error",
                                    message: apiResponse.message || "Error al generar el anuncio de Facebook.",
                                },
                            };
                        }
                        break;
                    case "facebookPostWriter":
                        const { topic: fbPostTopic, call_to_action: fbPostCTA, tone: fbPostTone } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/facebookPostWriter',
                            userId,
                            'POST',
                            { topic: fbPostTopic, call_to_action: fbPostCTA, tone: fbPostTone }
                        );
                        break;
                    case "linkedInNuke":
                        const { post_topic: liNukeTopic, target_goal, industry_focus: liNukeIndustryFocus, call_to_action: liNukeCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/linkedInNuke',
                            userId,
                            'POST',
                            { post_topic: liNukeTopic, target_goal, industry_focus: liNukeIndustryFocus, call_to_action: liNukeCTA }
                        );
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
                    case "reelsScriptWriter":
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/reelsScriptWriter',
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
                    case "advertorialWriter":
                        const { product_service_name: advProductName, key_benefits: advKeyBenefits, target_publication_style, call_to_action: advCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/advertorialWriter',
                            userId,
                            'POST',
                            { product_service_name: advProductName, key_benefits: advKeyBenefits, target_publication_style, call_to_action: advCTA }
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
                    case "winningProductFinder":
                        const { niche_interest, market_trends, target_profit_margin } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/ecommerce/winningProductFinder',
                            userId,
                            'POST',
                            { niche_interest, market_trends, target_profit_margin }
                        );
                        break;
                    case "businessIdeaGenerator":
                        const { industry: bizIndustry, target_problem, target_audience: bizTargetAudience } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/business/businessIdeaGenerator',
                            userId,
                            'POST',
                            { industry: bizIndustry, target_problem, target_audience: bizTargetAudience }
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
                    case "competitorAnalyzer":
                        const { your_company_name, competitor_names, analysis_scope } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/business/competitorAnalyzer',
                            userId,
                            'POST',
                            { your_company_name, competitor_names, analysis_scope }
                        );
                        break;
                    case "proposalBuilder":
                        const { client_name, your_service_offer, client_problem, expected_results, budget_estimate } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/proposalBuilder',
                            userId,
                            'POST',
                            { client_name, your_service_offer, client_problem, expected_results, budget_estimate }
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
                    case "coldCalling":
                        const { product_service, target_audience: ccTargetAudience, main_benefit, call_to_action: ccCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/coldCalling',
                            userId,
                            'POST',
                            { product_service, target_audience: ccTargetAudience, main_benefit, call_to_action: ccCTA }
                        );
                        break;
                    case "closingCallScriptWriter":
                        const { product_service: closProdService, common_objections, key_selling_points, call_to_action: closCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/closingCallScriptWriter',
                            userId,
                            'POST',
                            { product_service: closProdService, common_objections, key_selling_points, call_to_action: closCTA }
                        );
                        break;
                    case "discoveryCallScriptWriter":
                        const { your_solution, target_customer_pain_points, desired_outcome_of_call } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/discoveryCallScriptWriter',
                            userId,
                            'POST',
                            { your_solution, target_customer_pain_points, desired_outcome_of_call }
                        );
                        break;
                    case "coldEmailGenerator":
                        const { product_service_name: ceProductName, target_prospect_type, value_proposition, call_to_action: ceCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/coldEmailGenerator',
                            userId,
                            'POST',
                            { product_service_name: ceProductName, target_prospect_type, value_proposition, call_to_action: ceCTA }
                        );
                        break;
                    case "followUpEmailGenerator":
                        const { previous_interaction_context, purpose_of_follow_up, call_to_action: fuCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/followUpEmailGenerator',
                            userId,
                            'POST',
                            { previous_interaction_context, purpose_of_follow_up, call_to_action: fuCTA }
                        );
                        break;
                    case "emailListBuilder":
                        const { target_niche_or_demographic, data_sources_to_consider, output_format: elbOutputFormat } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/emailListBuilder',
                            userId,
                            'POST',
                            { target_niche_or_demographic, data_sources_to_consider, output_format: elbOutputFormat }
                        );
                        break;
                    case "negotiationAdvisor":
                        const { negotiation_scenario, your_goals, other_party_goals, leverage_points } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/business/negotiationAdvisor',
                            userId,
                            'POST',
                            { negotiation_scenario, your_goals, other_party_goals, leverage_points }
                        );
                        break;
                    case "customerTestimonial":
                        const { customer_name, product_service_used, key_benefit_experienced, problem_solved, rating } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/marketing/customerTestimonial',
                            userId,
                            'POST',
                            { customer_name, product_service_used, key_benefit_experienced, problem_solved, rating }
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
                    case "emailOutreachSender":
                        const { recipient_type, purpose_of_outreach, personalization_details, call_to_action: eosCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/recruitment/emailOutreachSender',
                            userId,
                            'POST',
                            { recipient_type, purpose_of_outreach, personalization_details, call_to_action: eosCTA }
                        );
                        break;
                    case "vslWriter":
                        const { product_service_name: vslProductName, target_audience_problem, solution_benefits, call_to_action: vslCTA, urgency_scarcity } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/sales/vslWriter',
                            userId,
                            'POST',
                            { product_service_name: vslProductName, target_audience_problem, solution_benefits, call_to_action: vslCTA, urgency_scarcity }
                        );
                        break;
                    case "resumeScreener":
                        const { job_title: rsJobTitle, key_requirements, red_flags } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/recruitment/resumeScreener',
                            userId,
                            'POST',
                            { job_title: rsJobTitle, key_requirements, red_flags }
                        );
                        break;
                    case "employeeOnboard":
                        const { employee_name, role: eoRole, first_day_tasks, first_week_goals, mentor_name } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/hr/employeeOnboard',
                            userId,
                            'POST',
                            { employee_name, role: eoRole, first_day_tasks, first_week_goals, mentor_name }
                        );
                        break;
                    case "interviewPlanner":
                        const { job_title: ipJobTitle, candidate_experience_level, interview_focus_areas, interview_type } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/recruitment/interviewPlanner',
                            userId,
                            'POST',
                            { job_title: ipJobTitle, candidate_experience_level, interview_focus_areas, interview_type }
                        );
                        break;
                    case "jobDescriptionWriter":
                        const { job_title: jdwJobTitle, department, responsibilities, requirements, benefits } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/hr/jobDescriptionWriter',
                            userId,
                            'POST',
                            { job_title: jdwJobTitle, department, responsibilities, requirements, benefits }
                        );
                        break;
                    case "linkedInOutreacher":
                        const { connection_name, purpose: liPurpose, mutual_interest_or_connection, call_to_action: liCTA } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/social/linkedInOutreacher',
                            userId,
                            'POST',
                            { connection_name, purpose: liPurpose, mutual_interest_or_connection, call_to_action: liCTA }
                        );
                        break;
                    case "incentivePlanGenerator":
                        const { team_role, main_goal: ipgMainGoal, incentive_types, duration_months } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/hr/incentivePlanGenerator',
                            userId,
                            'POST',
                            { team_role, main_goal: ipgMainGoal, incentive_types, duration_months }
                        );
                        break;

                    // Herramientas Financieras y de Cálculo
                    case "marginCalculator":
                        const { cost_price, selling_price } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/marginCalculator',
                            userId,
                            'POST',
                            { cost_price, selling_price }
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
                    case "balanceSheetGenerator":
                        const { assets_data, liabilities_data, report_date } = functionArgs;
                        toolResult = await callInternalIntegrationApi(
                            '/api/integrations/finance/balanceSheetGenerator',
                            userId,
                            'POST',
                            { assets_data, liabilities_data, report_date }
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

            const secondResponseMessages = [
                ...openaiMessages,
                initialNonStreamingCompletion.choices[0].message,
            ];

            if (toolResult && toolResult.status !== "pending_info") {
                secondResponseMessages.push({
                    //@ts-ignore
                    // ⭐ CAMBIO CLAVE: Usar el toolCallId correcto del objeto de confirmación
                    tool_call_id: confirmedAction?.toolCallId || primaryToolCall?.id,
                    role: "tool",
                    name: functionName || "modal_confirmation",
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

        } else { // Si NO hay tool_calls
            const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
                model: model,
                messages: openaiMessages as any,
                temperature: 0.7,
                max_tokens: COMPLETION_MAX_TOKENS,
            };

            if (hasTools) {
                (finalCompletionParams as any).tools = tools;
                (finalCompletionParams as any).tool_choice = "auto";
            }


            if (stream) {
                const finalStreamingCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                    ...finalCompletionParams,
                    stream: true,
                });

                const readableStream = new ReadableStream({
                    async start(controller) {
                        for await (const chunk of finalStreamingCompletionStream) {
                            const content = chunk.choices[0]?.delta?.content || '';
                            if (content) {
                                controller.enqueue(content);
                            }
                        }
                        controller.close();
                    },
                });
                return readableStream;

            } else {
                const content = initialNonStreamingCompletion.choices[0]?.message?.content?.trim() ?? '';
                console.log("✅ Respuesta normal del LLM (NO streameada):", content);
                return content;
            }
        }
    } catch (err: any) {
        console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
        if (stream) {
            return new ReadableStream({
                start(controller) {
                    controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
                    controller.close();
                },
            });
        } else {
            return `Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`;
        }
    }
}