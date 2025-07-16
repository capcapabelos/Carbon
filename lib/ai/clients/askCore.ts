// lib/ai/clients/askCore.ts
import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools'; // Asegúrate de que esta ruta sea correcta

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

// Definiciones de sobrecarga (sin cambios)
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: Tool[];
  userId: string;
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
  userId: string;
}): Promise<string>;

// Implementación principal
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools,
  userId,
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
  userId: string;
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    const openaiMessages = messages.map(msg => {
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role,
        content: content,
      };
    });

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

    // Primera llamada para ver si el modelo sugiere herramientas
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
        // Manejar posibles errores en JSON.parse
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
          continue; // Pasa a la siguiente tool call
        }


        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        let toolResult: any;

        async function callInternalIntegrationApi(endpoint: string, userId: string, method: string = 'GET', body?: any) {
          // Si es GET, los argumentos deben ir en la URL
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
              // Lanza un error para que el catch externo lo capture y reporte al LLM
              throw new Error(typeof errorData === 'object' && errorData.message ? errorData.message : `Error desconocido (${response.status}) de la API interna: ${JSON.stringify(errorData)}`);
            }
            const data = await response.json();
            console.log(`✅ Respuesta de la API interna ${fullUrl}:`, data);
            return data;
          } catch (fetchError: any) {
            console.error(`❌ Fallo en la llamada fetch a ${fullUrl}:`, fetchError);
            throw fetchError; // Re-lanza para que el try-catch de la tool lo maneje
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
              toolResult = await callInternalIntegrationApi('/api/integrations/drive/checkConnection', userId); // Renombrado a 'drive'
              break;
            case "checkGoogleCalendarConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/calendar/checkConnection', userId); // Renombrado a 'calendar'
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

            // --- CASOS DE ACCIONES DE GMAIL (NUEVO) ---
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
      // Si no se sugieren herramientas, procede con la respuesta normal del LLM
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