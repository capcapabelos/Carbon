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



// ⭐ ACTUALIZACIÓN: Lista de herramientas que requieren modal ⭐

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

  // ✨ NUEVAS HERRAMIENTAS QUE REQUIEREN MODAL ✨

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

}): Promise<ReadableStream | { type: 'modal_action'; functionName: string; arguments: any; result: any; }>; // Añadido ActionModalState



export async function askCoreAI(input: {

  messages: ChatMessage[];

  model: string;

  max_tokens: number;

  stream?: false;

  tools?: Tool[];

  userId: string;

  files?: { base64: string; name: string; type: string; }[];

  isModalConfirmation?: boolean;

}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result: any; }>; // Añadido ActionModalState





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

}: {

  messages: ChatMessage[];

  model: string;

  max_tokens: number;

  stream?: boolean;

  tools?: Tool[];

  userId: string;

  files?: { base64: string; name: string; type: string; }[];

  isModalConfirmation?: boolean;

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



    // ⭐ REFACTORIZADO: Construcción de parámetros para OpenAI más limpia y condicional ⭐

    // Definimos los parámetros base

    const commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {

      model: model,

      messages: openaiMessages as any,

      temperature: 0.7,

      max_tokens: COMPLETION_MAX_TOKENS,

    };



    // Añadimos `tools` y `tool_choice` solo si `tools` no está vacío/undefined

    const hasTools = tools && tools.length > 0;

    if (hasTools) {

      (commonParams as any).tools = tools;

      // ⭐ CAMBIO CRÍTICO: tool_choice ahora es 'none' si es una confirmación de modal

      (commonParams as any).tool_choice = isModalConfirmation ? "none" : "auto";

    }



    // La primera llamada al LLM para detectar tool_calls (si aplica)

    const initialNonStreamingCompletion = await openai.chat.completions.create({

      ...commonParams, // Usamos commonParams aquí

      stream: false, // Siempre false para la primera llamada para detectar tool_calls

    });



    const toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;



    // ⭐ Lógica principal de ejecución de herramienta o respuesta LLM ⭐

    // Procesa toolCalls SOLO si existen Y NO es una confirmación de modal.

    if (toolCalls && toolCalls.length > 0 && !isModalConfirmation) {

      console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);



      const primaryToolCall = toolCalls[0];

      const functionName = primaryToolCall.function.name;

      let functionArgs: Record<string, any>;

      let toolResult: any = { status: "error", message: "Resultado de herramienta no inicializado o error en la llamada." };



      try {

        functionArgs = primaryToolCall.function.arguments ? JSON.parse(primaryToolCall.function.arguments) : {};

      } catch (parseError) {

        console.error(`❌ Error inicial al parsear argumentos JSON para ${functionName}:`, parseError);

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

              // Si tools existían en la primera llamada, las pasamos también aquí

              if (hasTools) {

                (paramsForSecondCall as any).tools = tools;

                (paramsForSecondCall as any).tool_choice = "auto"; // Para que pueda decidir si necesita otra herramienta para la aclaración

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



      console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);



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

            // ⭐ IMPORTANTE: Asegúrate de que tu API de Shopify devuelva 'old_stock' y 'product_title' para el modal

            // Ejemplo de cómo podría ser el toolResult esperado si tu API lo devuelve:

            // toolResult = {

            //   status: 'success',

            //   message: 'Stock actualizado.',

            //   product_title: 'Mi Producto de Prueba',

            //   old_stock: 70, // <-- Necesitas esto de tu API

            //   new_stock: newStock

            // };

            break;

          case "updateShopifyProductPrice":

            const { productId: priceProductId, newPrice } = functionArgs;

            toolResult = await callInternalIntegrationApi(

              '/api/integrations/shopify/updateProductPrice',

              userId,

              'POST',

              { productId: priceProductId, newPrice }

            );

            // ⭐ IMPORTANTE: Asegúrate de que tu API de Shopify devuelva 'old_price' y 'product_title' para el modal

            // Ejemplo de cómo podría ser el toolResult esperado si tu API lo devuelve:

            // toolResult = {

            //   status: 'success',

            //   message: 'Precio actualizado.',

            //   product_title: 'Mi Producto de Prueba',

            //   old_price: '25.00', // <-- Necesitas esto de tu API

            //   new_price: newPrice

            // };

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



          // --- CASOS DE ACCIONES DE GOOGLE CALENDAR ---

          case "createGoogleCalendarEvent":

            const { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees } = functionArgs;

            toolResult = await callInternalIntegrationApi(

              '/api/integrations/calendar/createEvent',

              userId,

              'POST',

              { summary: eventSummary, start_time: eventStartTime, end_time: eventEndTime, description: eventDescription, location: eventLocation, attendees }

            );

            break;



          // --- CASOS DE ACCIONES DE GOOGLE DRIVE ---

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

            // ⭐ IMPORTANTE: Asegúrate de que tu API de Drive devuelva 'file_name', 'shared_to' y 'role' para el modal

            // Ejemplo de cómo podría ser el toolResult esperado si tu API lo devuelve:

            // toolResult = {

            //   status: 'success',

            //   message: 'Archivo compartido.',

            //   file_name: 'Documento Secreto.pdf',

            //   shared_to: [recipient_email],

            //   role: role,

            //   web_view_link: 'https://link.to.shared.file'

            // };

            break;

          case "createGoogleDriveFolder":

            const { folder_name, parent_folder_id: newFolderParentId } = functionArgs;

            toolResult = await callInternalIntegrationApi(

              '/api/integrations/drive/createFolder',

              userId,

              'POST',

              { folder_name, parent_folder_id: newFolderParentId }

            );

            // ⭐ IMPORTANTE: Asegúrate de que tu API de Drive devuelva 'folder_name', 'folder_id' y 'web_view_link' para el modal

            // Ejemplo de cómo podría ser el toolResult esperado si tu API lo devuelve:

            // toolResult = {

            //   status: 'success',

            //   message: 'Carpeta creada.',

            //   folder_name: folder_name,

            //   folder_id: 'algún-id-generado',

            //   web_view_link: 'https://link.to.new.folder'

            // };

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

            // ⭐ IMPORTANTE: Asegúrate de que tu API de Notion devuelva 'page_title' y 'page_url' para el modal

            // Ejemplo de cómo podría ser el toolResult esperado si tu API lo devuelve:

            // toolResult = {

            //   status: 'success',

            //   message: 'Página actualizada.',

            //   page_title: 'Mi Página de Notion Actualizada',

            //   page_url: 'https://notion.so/updated-page-url'

            // };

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



      // ⭐ Si la herramienta requiere un modal Y la ejecución fue exitosa Y NO es una confirmación de modal ⭐

      if (TOOLS_REQUIRING_MODAL.includes(functionName) && toolResult.status === 'success' && !isModalConfirmation) {

          console.log(`✨ Herramienta '${functionName}' ejecutada con éxito y requiere modal. Devolviendo JSON al frontend.`);

          // ⭐ Corregir la estructura de toolResult para incluir action_details si es necesario por el modal

          const finalResultForModal = {

              status: toolResult.status,

              message: toolResult.message,

              action_details: toolResult.data || toolResult // Usar 'data' o el resultado completo

          };



          return {

              type: 'modal_action',

              functionName: functionName,

              arguments: functionArgs,

              result: finalResultForModal // Pasa el resultado formateado

          };

      } else {

        // En este bloque se manejan:

        // 1. Respuestas del LLM después de ejecutar una herramienta (si no hay modal o el modal no es de confirmación).

        // 2. Respuestas del LLM después de que el usuario cerró un modal (isModalConfirmation = true).

        // 3. Respuestas del LLM pidiendo más información (pending_info).



        const secondResponseMessages = [

          ...openaiMessages,

          initialNonStreamingCompletion.choices[0].message, // El mensaje original del LLM (Tool Call o respuesta directa)

        ];



        // Añadimos el resultado de la herramienta si existe, y no es una confirmación de modal,

        // o si SÍ es una confirmación de modal y toolResult tiene el contenido para el LLM.

        // Aquí se asegura que el resultado de la herramienta (toolResult) sea pasado al LLM

        // para que genere la respuesta de confirmación.

        if (toolResult && toolResult.status !== "pending_info") { // No añadir pending_info como tool response

          secondResponseMessages.push({

            //@ts-ignore

              tool_call_id: primaryToolCall?.id || "modal_confirmation_tool_call", // Usa el ID original o uno ficticio

              role: "tool",

              name: functionName || "modal_confirmation", // Usa el nombre de la función o uno genérico

              content: JSON.stringify(toolResult),

          });

        } else if (toolResult && toolResult.status === "pending_info") {

              // Si el status es pending_info, ya se manejó arriba y devolvió un stream

              // Este else if es para evitar que se añada toolResult dos veces o de forma incorrecta

        }





        const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {

            model: model,

            messages: secondResponseMessages as any,

            temperature: 0.7,

            max_tokens: COMPLETION_MAX_TOKENS,

        };



        // Re-añadimos `tools` y controlamos `tool_choice` SOLO si `tools` no está vacío

        if (hasTools) { // Reutilizamos hasTools calculado al inicio

            (finalCompletionParams as any).tools = tools;

            (finalCompletionParams as any).tool_choice = isModalConfirmation ? "none" : "auto";

        } else if (isModalConfirmation) {

            // Si es una confirmación de modal y NO hay tools, nos aseguramos de no pasar `tools` ni `tool_choice`

            // La instrucción ya está en el prompt interno.

            // No necesitamos hacer nada aquí.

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

      }



    } else { // Si NO hay tool_calls (y NO es una confirmación de modal que genere tool_calls)

             // Esto es para cuando el LLM simplemente responde a un prompt sin necesidad de tool_calls.

             // O si es una confirmación de modal pero toolCalls está vacío (lo cual no debería pasar si el prompt es bueno)



      const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {

        model: model,

        messages: openaiMessages as any,

        temperature: 0.7,

        max_tokens: COMPLETION_MAX_TOKENS,

      };



      // Re-añadimos `tools` y controlamos `tool_choice` SOLO si `tools` no está vacío

      if (hasTools) { // Reutilizamos hasTools calculado al inicio

          (finalCompletionParams as any).tools = tools;

          (finalCompletionParams as any).tool_choice = isModalConfirmation ? "none" : "auto";

      } else if (isModalConfirmation) {

          // Si es una confirmación de modal y NO hay tools, no pasamos tools ni tool_choice.

          // La instrucción para no usar herramientas está en el prompt interno.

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