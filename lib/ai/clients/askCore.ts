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
];

// Definiciones de sobrecarga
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
}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result?: any; }>;


// Implementación principal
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

    // Lógica para manejar la cancelación de un modal (corregido el error de tool_choice)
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

    // ⭐ CAMBIO QUIRÚRGICO: Ajustar el tipo de toolCalls para usar el tipo real que devuelve la API.
    // Esto es más robusto ya que se basa directamente en la estructura de la respuesta.
    //@ts-ignore
    let toolCalls: Array<OpenAI.Chat.Completions.ChatCompletionMessage.ToolCall> | undefined;
    let initialNonStreamingCompletion: OpenAI.Chat.Completions.ChatCompletion;

    if (isModalConfirmation) {
        console.log("ℹ️ Es una confirmación de modal. Extrayendo tool_calls y argumentos del último mensaje del usuario.");
        const lastUserMessage = openaiMessages.slice().reverse().find(m => m.role === 'user');
        if (lastUserMessage && Array.isArray(lastUserMessage.content) && lastUserMessage.content[0]?.type === 'text') {
            const internalPromptText = lastUserMessage.content[0].text;
            const functionNameMatch = internalPromptText.match(/la acción de herramienta '([^']+)' con los siguientes detalles:/);
            const argsMatch = internalPromptText.match(/detalles: (\s*(\{[\s\S]*?\}|\[[\s\S]*?\]))/); 

            if (functionNameMatch && functionNameMatch[1] && argsMatch && argsMatch[1]) {
                const actualFunctionName = functionNameMatch[1];
                let actualFunctionArgs: any;
                try {
                    actualFunctionArgs = JSON.parse(argsMatch[1]);
                    console.log(`✅ [isModalConfirmation] Extraídos functionName: ${actualFunctionName}, args:`, actualFunctionArgs);
                    toolCalls = [{
                        id: 'modal_confirmed_call',
                        type: 'function',
                        function: {
                            name: actualFunctionName,
                            arguments: JSON.stringify(actualFunctionArgs),
                        }
                    }];
                } catch (e) {
                    console.error("❌ Error al parsear argumentos del internalPrompt en confirmación de modal:", e);
                    toolCalls = undefined;
                }
            } else {
              console.warn("⚠️ No se pudo extraer functionName o argumentos del internalPrompt en confirmación de modal.");
              toolCalls = undefined;
            }
        }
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
        // Si initialNonStreamingCompletion.choices[0].message.tool_calls es undefined,
        // esto asignará undefined, lo cual es correcto.
        toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;
    }


    // Lógica principal de ejecución de herramienta o respuesta LLM
    if (toolCalls && toolCalls.length > 0) { // Siempre verifica que toolCalls exista y no esté vacío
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
        functionArgs.filename = functionArgs.filename || firstAttachedFile.name;
        functionArgs.mime_type = functionArgs.mime_type || firstAttachedFile.type;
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
              const missingParamsList = missingParams.map(p => `"${p}"`).join(', ');
              toolResult = {
                  status: "pending_info",
                  message: `Para poder ejecutar la acción de ${toolDefinition.function.description.split('.')[0].toLowerCase()}, necesito la siguiente información: ${missingParamsList}.`,
                  missing_parameters: missingParams,
              };
              console.log(`⚠️ Faltan parámetros para ${functionName}:`, missingParamsList, `Generando mensaje al usuario: "${toolResult.message}"`);

              const secondResponseMessages = [
                  ...openaiMessages,
                  initialNonStreamingCompletion.choices[0].message,
                  {
                    tool_call_id: primaryToolCall.id,
                    role: "tool",
                    name: functionName,
                    content: JSON.stringify(toolResult),
                  }
              ];

              // Parámetros para la segunda llamada LLM (pidiendo info)
              const paramsForSecondCall: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
                  model: model,
                  messages: secondResponseMessages as any,
                  temperature: 0.7,
                  max_tokens: COMPLETION_MAX_TOKENS,
              };
              if (hasTools) {
                (paramsForSecondCall as any).tools = tools;
                (paramsForSecondCall as any).tool_choice = "auto";
              }

              const secondCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                ...paramsForSecondCall,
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

      const secondResponseMessages = [
        ...openaiMessages,
        initialNonStreamingCompletion.choices[0].message,
      ];

      if (toolResult && toolResult.status !== "pending_info") {
        secondResponseMessages.push({
          //@ts-ignore
            tool_call_id: primaryToolCall?.id || "modal_confirmation_tool_call",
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