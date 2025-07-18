// lib/ai/clients/askCore.ts

import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools'; // Asegúrate de que esta ruta sea correcta
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; // ⭐⭐ AÑADIDO: Importa todas las herramientas para la validación de argumentos ⭐⭐

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

// Definiciones de sobrecarga
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: Tool[];
  userId: string;
  files?: { base64: string; name: string; type: string; }[];
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
  userId: string;
  files?: { base64: string; name: string; type: string; }[];
}): Promise<string>;

// Implementación principal
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools, // 'tools' ahora contiene solo las herramientas relevantes pasadas desde route.ts
  userId,
  files, 
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
  userId: string;
  files?: { base64: string; name: string; type: string; }[];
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
                let currentContent = Array.isArray(lastUserMessage.content) ? lastUserMessage.content : [{type: 'text', text: lastUserMessage.content as string}];
                
                const lastTextPart = currentContent.find(part => part.type === 'text' && (part as {text: string}).text);
                if (lastTextPart) {
                    (lastTextPart as {text: string}).text += `\n\nContenido relevante adjunto: ${fileDescriptions}`;
                } else {
                    currentContent.push({type: 'text', text: `Archivos adjuntos: ${fileDescriptions}`});
                }
                lastUserMessage.content = currentContent;
            }
        }
    }

    const baseCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
      model: model,
      messages: openaiMessages as any,
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
      ...(tools && tools.length > 0 && {
        tools: tools,
        tool_choice: "auto",
      }),
    };

    const initialNonStreamingCompletion = await openai.chat.completions.create({
      ...baseCompletionParams,
      stream: false,
    });

    const toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;

    if (toolCalls && toolCalls.length > 0) {
      console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);

      const toolCallResponses = [];
      for (const toolCall of toolCalls) {
        const functionName = toolCall.function.name;
        let functionArgs: Record<string, any>;
        let toolResult: any; // Declarada aquí para ser usada en el `try...catch` anidado

        try {
          functionArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};
        } catch (parseError) {
          console.error(`❌ Error al parsear argumentos JSON para ${functionName}:`, parseError);
          toolResult = { status: "error", message: `Invalid arguments provided to tool: ${toolCall.function.arguments}` };
          toolCallResponses.push({
            tool_call_id: toolCall.id,
            role: "tool",
            name: functionName,
            content: JSON.stringify(toolResult),
          });
          continue;
        }

        // ⭐⭐⭐ INICIO: MODIFICACIÓN QUIRÚRGICA PARA VALIDACIÓN DE ARGUMENTOS ⭐⭐⭐
        const toolDefinition = allAvailableTools.find(t => t.function.name === functionName); // Busca la definición completa
        
        if (toolDefinition && toolDefinition.function.parameters && toolDefinition.function.parameters.required) {
          const missingParams = toolDefinition.function.parameters.required.filter(
            param => {
                // Considerar también si el valor es una cadena vacía o solo espacios, si el tipo es string
                const argValue = functionArgs[param];
                if (typeof argValue === 'string') {
                    return argValue.trim() === '';
                }
                return argValue === undefined || argValue === null;
            }
          );
          
          if (missingParams.length > 0) {
            const missingParamsList = missingParams.map(p => `"${p}"`).join(', ');
            // Generar un mensaje más conversacional para el usuario.
            const currentDate = new Date();
            const tomorrow = new Date(currentDate);
            tomorrow.setDate(currentDate.getDate() + 1);
            const tomorrowDateString = tomorrow.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }); // Formato dd/mm/yyyy

            let contextualMessage = `Para poder "${toolDefinition.function.description.split('.')[0].toLowerCase()}", necesito un poco más de información.`;
            
            if (functionName === "createGoogleCalendarEvent") {
                const askedDate = functionArgs.start_time ? new Date(functionArgs.start_time).toLocaleDateString('es-ES') : null;
                const askedTime = functionArgs.start_time ? new Date(functionArgs.start_time).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : null;

                let promptForMissing = `Necesito saber el título del evento y la hora/fecha exacta.`;
                if (!functionArgs.summary) {
                    promptForMissing = `Necesito un título para el evento.`;
                }
                if (!functionArgs.start_time || !functionArgs.end_time) {
                    if (functionArgs.summary) { // Si ya hay título, solo pide fecha/hora
                         promptForMissing = `¿A qué hora y en qué fecha te gustaría que fuera el evento? Por ejemplo: "mañana a las 10:30 AM" o "el ${tomorrowDateString} a las 3 PM".`;
                    } else { // Si no hay título, pide todo
                        promptForMissing = `Necesito un título para el evento y la fecha/hora exacta. Por ejemplo: "Reunión de marketing mañana a las 10:30 AM" o "Clase de yoga el ${tomorrowDateString} a las 7 PM".`;
                    }
                }
                contextualMessage = `Entendido, quieres crear un evento. ${promptForMissing}`;
            } else {
                 contextualMessage = `Para poder hacer eso, necesito la siguiente información: ${missingParamsList}.`;
            }

            toolResult = {
              status: "pending_info",
              message: contextualMessage, // Mensaje personalizado para el usuario
              missing_parameters: missingParams,
            };
            console.log(`⚠️ Faltan parámetros para ${functionName}:`, missingParamsList, `Generando mensaje al usuario: "${contextualMessage}"`);
            toolCallResponses.push({
              tool_call_id: toolCall.id,
              role: "tool",
              name: functionName,
              content: JSON.stringify(toolResult),
            });
            continue; // Evitar la llamada a la API si faltan parámetros
          }
        }
        // ⭐⭐⭐ FIN: MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐

        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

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

        try {
          switch (functionName) {
            // --- Casos de Conexión ---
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

            // --- Casos de Acciones de Shopify ---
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
            // No existe publishShopifyProduct en tus tools, lo quito
            // case "publishShopifyProduct":
            //   const { productId: publishProductId, status: publishStatus } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/shopify/publishProduct',
            //     userId,
            //     'POST',
            //     { productId: publishProductId, status: publishStatus }
            //   );
            //   break;
            // No existe fulfillShopifyOrder en tus tools, lo quito
            // case "fulfillShopifyOrder":
            //   const { orderId, trackingNumber, trackingCompany } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/shopify/fulfillOrder',
            //     userId,
            //     'POST',
            //     { orderId, trackingNumber, trackingCompany }
            //   );
            //   break;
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

            // --- CASOS DE ACCIONES DE GMAIL ---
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
            // No existen addGmailLabelToEmail, removeGmailLabelFromEmail, listGmailLabels en tus tools, los quito
            // case "addGmailLabelToEmail":
            //   const { email_id: addLabelEmailId, label_name: addLabelName } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/gmail/addLabelToEmail',
            //     userId,
            //     'POST',
            //     { email_id: addLabelEmailId, label_name: addLabelName }
            //   );
            //   break;
            // case "removeGmailLabelFromEmail":
            //   const { email_id: removeLabelEmailId, label_name: removeLabelName } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/gmail/removeLabelFromEmail',
            //     userId,
            //     'POST',
            //     { email_id: removeLabelEmailId, label_name: removeLabelName }
            //   );
            //   break;
            // case "listGmailLabels":
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/gmail/listLabels',
            //     userId,
            //     'GET'
            //   );
            //   break;
            
            // --- CASOS DE ACCIONES DE GOOGLE CALENDAR ---
            case "createGoogleCalendarEvent":
              const { summary, start_time, end_time, description: eventDescription, location: eventLocation, attendees } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/calendar/createEvent',
                userId,
                'POST',
                { summary, start_time, end_time, description: eventDescription, location: eventLocation, attendees }
              );
              break;
            // No existen listGoogleCalendarEvents, updateGoogleCalendarEvent, deleteGoogleCalendarEvent en tus tools, los quito
            // case "listGoogleCalendarEvents":
            //   const { time_min, time_max, query: eventQuery, max_results: eventMaxResults } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/calendar/listEvents',
            //     userId,
            //     'GET',
            //     { time_min, time_max, query: eventQuery, max_results: eventMaxResults }
            //   );
            //   break;
            // case "updateGoogleCalendarEvent":
            //   const { event_id, summary: updatedSummary, start_time: updatedStartTime, end_time: updatedEndTime, description: updatedDescription, location: updatedLocation, attendees: updatedAttendees } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/calendar/updateEvent',
            //     userId,
            //     'POST',
            //     { event_id, summary: updatedSummary, start_time: updatedStartTime, end_time: updatedEndTime, description: updatedDescription, location: updatedLocation, attendees: updatedAttendees }
            //   );
            //   break;
            // case "deleteGoogleCalendarEvent":
            //   const { event_id: deleteEventId } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/calendar/deleteEvent',
            //     userId,
            //     'POST',
            //     { event_id: deleteEventId }
            //   );
            //   break;

            // --- CASOS DE ACCIONES DE GOOGLE DRIVE ---
            case "uploadGoogleDriveFile":
              let { filename: driveFilename, mime_type: driveMimeType, parent_folder_id: driveParentFolderId } = functionArgs;

              let finalDriveContentBase664: string | undefined;

              if (files && files.length > 0) {
                  console.log("Detectado tool call para uploadGoogleDriveFile, inyectando base64 de archivos adjuntos del frontend.");
                  const firstAttachedFile = files[0];
                  finalDriveContentBase664 = firstAttachedFile.base64;
                  if (!driveFilename) driveFilename = firstAttachedFile.name;
                  if (!driveMimeType) driveMimeType = firstAttachedFile.type;
              }

              if (!finalDriveContentBase664) {
                  toolResult = { status: "error", message: "Para subir el archivo a Google Drive, necesito el contenido del archivo en Base64. Por favor, asegúrate de adjuntar el archivo directamente en la conversación." };
                  break;
              }
              if (!driveFilename) {
                  toolResult = { status: "error", message: "No se pudo determinar el nombre del archivo para subir a Google Drive. Por favor, asegúrate de que el archivo adjunto tiene un nombre." };
                  break;
              }
              if (!driveMimeType) {
                  toolResult = { status: "error", message: "No se pudo determinar el tipo MIME del archivo para subir a Google Drive. Por favor, asegúrate de que el archivo adjunto tiene un tipo MIME válido." };
                  break;

              }
              toolResult = await callInternalIntegrationApi(
                  '/api/integrations/drive/uploadFile',
                  userId,
                  'POST',
                  { filename: driveFilename, mime_type: driveMimeType, content_base64: finalDriveContentBase664, parent_folder_id: driveParentFolderId }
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
              const { file_id, recipient_email, role } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/drive/shareFile',
                userId,
                'POST',
                { file_id, recipient_email, role }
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
            
            // --- CASOS DE ACCIONES DE NOTION ---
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

            // --- CASOS DE ACCIONES DE INSTAGRAM ---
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
            // No existe getInstagramBusinessProfile, listInstagramRecentPosts en tus tools, los quito
            // case "getInstagramBusinessProfile":
            //   const { facebook_page_id: instaProfilePageId } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/instagram/getBusinessProfile',
            //     userId,
            //     'GET',
            //     { facebook_page_id: instaProfilePageId }
            //   );
            //   break;
            // case "listInstagramRecentPosts":
            //   const { facebook_page_id: instaListPageId, limit: instaLimit } = functionArgs;
            //   toolResult = await callInternalIntegrationApi(
            //     '/api/integrations/instagram/listRecentPosts',
            //     userId,
            //     'GET',
            //     { facebook_page_id: instaListPageId, limit: instaLimit }
            //   );
            //   break;

            // --- CASOS DE ACCIONES DE FACEBOOK ---
            case "createFacebookPagePost":
              const { page_id, message, link_url, image_url, video_url, image_base64: fbImageBase64 } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/facebook/createPagePost',
                userId,
                'POST',
                { page_id, message, link_url, image_url, video_url, image_base64: fbImageBase64 }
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

            // --- CASOS DE ACCIONES DE LINKEDIN ---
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

            default:
              toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
              break;
          }
          console.log(`Resultado de la función ${functionName}:`, toolResult);

        } catch (apiError: any) {
          console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
          toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}. Por favor, inténtalo de nuevo o contacta con soporte si el problema persiste.` };
        }

        toolCallResponses.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: JSON.stringify(toolResult),
        });
      }

      const secondResponseMessages = [
        ...openaiMessages,
        initialNonStreamingCompletion.choices[0].message,
        ...toolCallResponses,
      ];

      if (stream) {
        const secondCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          model: model,
          messages: secondResponseMessages as any,
          temperature: 0.7,
          max_tokens: COMPLETION_MAX_TOKENS,
          stream: true,
        });

        const readableStream = new ReadableStream({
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
        return readableStream;
      } else {
        const secondCompletionNonStream: OpenAI.Chat.Completions.ChatCompletion = await openai.chat.completions.create({
          model: model,
          messages: secondResponseMessages as any,
          temperature: 0.7,
          max_tokens: COMPLETION_MAX_TOKENS,
          stream: false,
        });
        const finalContent = secondCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
        return finalContent;
      }

    } else { // Si NO hay tool_calls, el LLM genera una respuesta directa.
      if (stream) {
        const finalStreamingCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          ...baseCompletionParams,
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