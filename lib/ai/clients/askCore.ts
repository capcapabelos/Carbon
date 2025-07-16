// lib/ai/clients/askCore.ts
import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools'; // Asegúrate de que esta ruta sea correcta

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
  tools,
  userId,
  files, // Los archivos adjuntos con base64, nombre, tipo, directamente del frontend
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

    // ⭐ RECONSTRUCCIÓN CRÍTICA DE OPENAIMESSAGES
    const openaiMessages = messages.map(msg => {
      // Si el contenido ya es un array de ContentPart, úsalo directamente.
      // Asegúrate de que cada ContentPart tenga un 'type'.
      if (Array.isArray(msg.content)) {
        // Filtra cualquier ContentPart que no tenga un 'type' definido o que no sea un tipo válido
        const filteredContent = msg.content.filter(part => {
          return (part as ContentPart).type && ['text', 'image_url'].includes((part as ContentPart).type);
        });
        return {
          role: msg.role,
          content: filteredContent.length > 0 ? filteredContent : [{ type: 'text', text: '' }], // Asegurar que no esté vacío
        };
      } else {
        // Si el contenido es un string, conviértelo a ContentPart[] con un solo elemento de tipo 'text'.
        return {
          role: msg.role,
          content: [{ type: 'text', text: msg.content as string }],
        };
      }
    });

    // Asegurarse de que el primer mensaje sea el system prompt si no hay uno explícito
    if (!openaiMessages.some(m => m.role === 'system')) {
      openaiMessages.unshift({
        role: 'system',
        content: [{ type: 'text', text: 'You are a helpful AI assistant.' }],
      });
    }

    // Si el último mensaje es de usuario y tiene archivos adjuntos que no son image_url,
    // asegúrate de que el modelo los vea como texto para tener contexto (opcional, pero útil para multimodal que no es imagen)
    const lastUserMsgIndex = openaiMessages.slice().reverse().findIndex(m => m.role === 'user');
    if (lastUserMsgIndex !== -1) {
        const actualLastUserMsgIndex = openaiMessages.length - 1 - lastUserMsgIndex;
        const lastUserMessage = openaiMessages[actualLastUserMsgIndex];

        // Añadir una descripción textual de archivos adjuntos (no-imagen) para que el LLM los conozca
        if (files && files.length > 0) {
            const nonImageFiles = files.filter(f => !f.type.startsWith('image/'));
            if (nonImageFiles.length > 0) {
                const fileDescriptions = nonImageFiles.map(f => `[Archivo: ${f.name}, Tipo: ${f.type}]`).join('; ');
                // Asegúrate de que el content es un array
                let currentContent = Array.isArray(lastUserMessage.content) ? lastUserMessage.content : [{type: 'text', text: lastUserMessage.content as string}];
                
                // Si el último ContentPart ya tiene texto, añade la descripción al final de ese texto.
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
      messages: openaiMessages as any, // Cast a any para compatibilidad con el tipo de OpenAI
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
        try {
          functionArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};
        } catch (parseError) {
          console.error(`❌ Error al parsear argumentos JSON para ${functionName}:`, parseError);
          toolCallResponses.push({
            tool_call_id: toolCall.id,
            role: "tool",
            name: functionName,
            content: JSON.stringify({ status: "error", message: `Invalid arguments provided to tool: ${toolCall.function.arguments}` }),
          });
          continue;
        }

        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        let toolResult: any;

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
            case "publishShopifyProduct":
              const { productId: publishProductId, status: publishStatus } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/shopify/publishProduct',
                userId,
                'POST',
                { productId: publishProductId, status: publishStatus }
              );
              break;
            case "fulfillShopifyOrder":
              const { orderId, trackingNumber, trackingCompany } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/shopify/fulfillOrder',
                userId,
                'POST',
                { orderId, trackingNumber, trackingCompany }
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
            case "addGmailLabelToEmail":
              const { email_id: addLabelEmailId, label_name: addLabelName } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/gmail/addLabelToEmail',
                userId,
                'POST',
                { email_id: addLabelEmailId, label_name: addLabelName }
              );
              break;
            case "removeGmailLabelFromEmail":
              const { email_id: removeLabelEmailId, label_name: removeLabelName } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/gmail/removeLabelFromEmail',
                userId,
                'POST',
                { email_id: removeLabelEmailId, label_name: removeLabelName }
              );
              break;
            case "listGmailLabels":
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/gmail/listLabels',
                userId,
                'GET'
              );
              break;
            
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
            case "listGoogleCalendarEvents":
              const { time_min, time_max, query: eventQuery, max_results: eventMaxResults } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/calendar/listEvents',
                userId,
                'GET',
                { time_min, time_max, query: eventQuery, max_results: eventMaxResults }
              );
              break;
            case "updateGoogleCalendarEvent":
              const { event_id, summary: updatedSummary, start_time: updatedStartTime, end_time: updatedEndTime, description: updatedDescription, location: updatedLocation, attendees: updatedAttendees } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/calendar/updateEvent',
                userId,
                'POST',
                { event_id, summary: updatedSummary, start_time: updatedStartTime, end_time: updatedEndTime, description: updatedDescription, location: updatedLocation, attendees: updatedAttendees }
              );
              break;
            case "deleteGoogleCalendarEvent":
              const { event_id: deleteEventId } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/calendar/deleteEvent',
                userId,
                'POST',
                { event_id: deleteEventId }
              );
              break;

            // --- CASOS DE ACCIONES DE GOOGLE DRIVE ---
            case "uploadGoogleDriveFile":
              // ⭐ CORRECCIÓN QUIRÚRGICA: Cambiar 'const' a 'let' para driveFilename y driveMimeType
              let { filename: driveFilename, mime_type: driveMimeType, parent_folder_id: driveParentFolderId } = functionArgs;

              let finalDriveContentBase64: string | undefined;

              if (files && files.length > 0) {
                  console.log("Detectado tool call para uploadGoogleDriveFile, inyectando base64 de archivos adjuntos del frontend.");
                  const firstAttachedFile = files[0];
                  finalDriveContentBase64 = firstAttachedFile.base64;
                  // Si el LLM no proporcionó el filename/mime_type, lo tomamos del archivo adjunto
                  if (!driveFilename) driveFilename = firstAttachedFile.name;
                  if (!driveMimeType) driveMimeType = firstAttachedFile.type;
              }

              if (!finalDriveContentBase64) {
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
              // No es necesario redeclarar instagramMediaUrl aquí, se pasa directamente media_url o se gestiona en el endpoint.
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
            case "getInstagramBusinessProfile":
              const { facebook_page_id: instaProfilePageId } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/instagram/getBusinessProfile',
                userId,
                'GET',
                { facebook_page_id: instaProfilePageId }
              );
              break;
            case "listInstagramRecentPosts":
              const { facebook_page_id: instaListPageId, limit: instaLimit } = functionArgs;
              toolResult = await callInternalIntegrationApi(
                '/api/integrations/instagram/listRecentPosts',
                userId,
                'GET',
                { facebook_page_id: instaListPageId, limit: instaLimit }
              );
              break;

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

    } else {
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