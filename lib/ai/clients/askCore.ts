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

interface ModifiedToolArgs {
    summary?: string;
    start_time?: string;
    end_time?: string;
    description?: string;
    location?: string;
    attendees?: string[];
    to?: string | string[];
    subject?: string;
    body?: string;
    cc?: string | string[];
    bcc?: string | string[];
    attachments?: Array<{ filename: string; content: string }>;
    name?: string;
    price?: number;
    productId?: string;
    newStock?: number;
    newPrice?: number;
    file_id?: string;
    recipient_email?: string;
    role?: string;
    folder_name?: string;
    parent_folder_id?: string;
    page_id?: string;
    new_content?: string;
    properties_to_update?: any;
}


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
  // ⭐ CORRECCIÓN CLAVE: Permitir `null` en `arguments` aquí ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<ReadableStream | { type: 'modal_action'; functionName: string; arguments: any; result: any; }>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
  userId: string;
  files?: { base64: string; name: string; type: string; }[];
  isModalConfirmation?: boolean;
  // ⭐ CORRECCIÓN CLAVE: Permitir `null` en `arguments` aquí ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result: any; }>;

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
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs; };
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

    const hasTools = tools && tools.length > 0;
    
    let commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: model,
      messages: openaiMessages as any,
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
    };
    
    // ⭐ CORRECCIÓN: Solo añade 'tools' y 'tool_choice' si hasTools es true. ⭐
    if (hasTools) {
      (commonParams as any).tools = tools;
      (commonParams as any).tool_choice = isModalConfirmation ? "none" : "auto";
    }

    let toolCalls = null;
    let initialNonStreamingCompletion: OpenAI.Chat.Completions.ChatCompletion | undefined;

    // Solo hacemos la primera llamada al LLM para detectar tool_calls si NO es una confirmación
    // de modal (ya que en ese caso, la herramienta ya viene "elegida" con confirmedAction).
    // Si isModalConfirmation es true, NO debe haber tool_calls de la AI en el último mensaje,
    // por lo que no necesitamos esta primera llamada para detectarlos.
    if (!isModalConfirmation || !confirmedAction) {
        initialNonStreamingCompletion = await openai.chat.completions.create({
            ...commonParams,
            stream: false, // Siempre false para la primera llamada para detectar tool_calls
        });
        toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;
    }

    let functionName: string | null = null;
    let functionArgs: Record<string, any> = {};
    let toolResult: any = { status: "error", message: "Resultado de herramienta no inicializado o error en la llamada." };

    // ⭐ Lógica principal de ejecución de herramienta o respuesta LLM ⭐
    // 1. Manejar un `confirmedAction` (segunda llamada tras el modal)
    if (isModalConfirmation && confirmedAction) {
        functionName = confirmedAction.functionName;
        functionArgs = confirmedAction.arguments; // Usar los argumentos *modificados/confirmados*

        console.log(`✅ Recibida confirmación para ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        try {
            // Re-inyectar Base64 si es necesario (para archivos que viajan en files)
            if (functionName === 'uploadGoogleDriveFile' && files && files.length > 0) {
              const firstAttachedFile = files[0];
              functionArgs.content_base64 = firstAttachedFile.base64;
              functionArgs.filename = functionArgs.filename || firstAttachedFile.name;
              functionArgs.mime_type = firstAttachedFile.type;
            }
            if (functionName === 'createInstagramPost' && files && files.length > 0) {
              const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
              if (firstAttachedImage) {
                functionArgs.image_base64 = firstAttachedImage.base64;
                functionArgs.is_video = firstAttachedImage.type.startsWith('video/');
              }
            }
            if (functionName === 'createFacebookPagePost' && files && files.length > 0) {
              const firstAttachedMedia = files.find(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
              if (firstAttachedMedia) {
                functionArgs.image_base64 = firstAttachedMedia.base64;
              }
            }
            if (functionName === 'createLinkedInPost' && files && files.length > 0) {
              const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
              if (firstAttachedImage) {
                functionArgs.image_base64 = firstAttachedImage.base64;
              }
            }

            // Ejecuta la herramienta REALMENTE con los argumentos confirmados/modificados
            switch (functionName) {
                // --- Casos de Conexión (normalmente no requieren modal, pero por si acaso) ---
                case "checkNotionConnection":
                case "checkShopifyConnection":
                case "checkInstagramConnection":
                case "checkFacebookConnection":
                case "checkGoogleDriveConnection":
                case "checkGoogleCalendarConnection":
                case "checkGmailConnection":
                case "checkLinkedInConnection":
                  toolResult = await callInternalIntegrationApi(`/api/integrations/${functionName.replace('check', '').replace('Connection', '').toLowerCase()}/checkConnection`, userId);
                  break;

                // --- Casos de Acciones de Shopify ---
                case "createShopifyProduct":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', functionArgs);
                  break;
                case "getShopifySalesSummary":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getSalesSummary', userId, 'GET', functionArgs);
                  break;
                case "getShopifyOrders":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', functionArgs);
                  break;
                case "updateShopifyProductStock":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductStock', userId, 'POST', functionArgs);
                  break;
                case "updateShopifyProductPrice":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductPrice', userId, 'POST', functionArgs);
                  break;
                case "getShopifyProductDetails":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getProductDetails', userId, 'GET', functionArgs);
                  break;
                case "searchShopifyProduct":
                  toolResult = await callInternalIntegrationApi('/api/integrations/shopify/searchProduct', userId, 'GET', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE GMAIL ---
                case "sendGmailEmail":
                  toolResult = await callInternalIntegrationApi('/api/integrations/gmail/sendEmail', userId, 'POST', functionArgs);
                  break;
                case "listGmailEmails":
                  toolResult = await callInternalIntegrationApi('/api/integrations/gmail/listEmails', userId, 'GET', functionArgs);
                  break;
                case "readGmailEmail":
                  toolResult = await callInternalIntegrationApi('/api/integrations/gmail/readEmail', userId, 'GET', functionArgs);
                  break;
                case "createGmailDraft":
                  toolResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', functionArgs);
                  break;
                case "replyToGmailEmail":
                  toolResult = await callInternalIntegrationApi('/api/integrations/gmail/replyToEmail', userId, 'POST', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE GOOGLE CALENDAR ---
                case "createGoogleCalendarEvent":
                  toolResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE GOOGLE DRIVE ---
                case "uploadGoogleDriveFile":
                  toolResult = await callInternalIntegrationApi('/api/integrations/drive/uploadFile', userId, 'POST', functionArgs);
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
                  toolResult = await callInternalIntegrationApi('/api/integrations/drive/getFileDetails', userId, 'GET', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE NOTION ---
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
                  toolResult = await callInternalIntegrationApi('/api/integrations/notion/getPageContent', userId, 'GET', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE INSTAGRAM ---
                case "createInstagramPost":
                  toolResult = await callInternalIntegrationApi('/api/integrations/instagram/createPost', userId, 'POST', functionArgs);
                  break;
                case "getInstagramPostInsights":
                  toolResult = await callInternalIntegrationApi('/api/integrations/instagram/getPostInsights', userId, 'GET', functionArgs);
                  break;

                // --- CASOS DE ACCIONES DE FACEBOOK ---
                case "createFacebookPagePost":
                  toolResult = await callInternalIntegrationApi('/api/integrations/facebook/createPagePost', userId, 'POST', functionArgs);
                  break;
                case "getFacebookPageInsights":
                  toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageInsights', userId, 'GET', functionArgs);
                  break;
                case "getFacebookPageDetails":
                  toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageDetails', userId, 'GET', functionArgs);
                  break;
                case "listFacebookManagedPages":
                  toolResult = await callInternalIntegrationApi('/api/integrations/facebook/listManagedPages', userId, 'GET');
                  break;

                // --- CASOS DE ACCIONES DE LINKEDIN ---
                case "createLinkedInPost":
                  toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/createPost', userId, 'POST', functionArgs);
                  break;
                case "getLinkedInPersonalProfile":
                  toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getPersonalProfile', userId, 'GET');
                  break;
                case "getLinkedInOrganizationDetails":
                  toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getOrganizationDetails', userId, 'GET', functionArgs);
                  break;
                case "listLinkedInManagedOrganizations":
                  toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/listManagedOrganizations', userId, 'GET');
                  break;

                default:
                  toolResult = { status: "error", message: `Función de herramienta confirmada no reconocida: ${functionName}.` };
                  break;
            }
            console.log(`Resultado de la ejecución de la función confirmada ${functionName}:`, toolResult);

        } catch (apiError: any) {
            console.error(`❌ Error al ejecutar la API para ${functionName} con argumentos confirmados:`, apiError);
            toolResult = { status: "error", message: `Error al ejecutar la acción '${functionName}' con los detalles proporcionados: ${apiError.message || 'Error desconocido'}.` };
        }

        // Después de ejecutar la herramienta confirmada, pasamos el resultado al LLM para la respuesta final.
        const secondResponseMessages = [
            ...openaiMessages,
            // ⭐ CORRECCIÓN CLAVE: Simular el mensaje del asistente con tool_calls si no hay uno previo que lo genere.
            // Esto es necesario para que el subsiguiente mensaje de role 'tool' sea válido.
            // Si el prompt original del frontend ya tiene un mensaje de asistente con tool_calls, no lo dupliques.
            // Aquí lo añadimos si `messages` no incluye un `tool_calls` al final.
            {
                role: "assistant",
                content: null, // Contenido nulo, ya que es solo para simular un tool_call
                tool_calls: [ // Simula el tool_call que el LLM 'habría hecho' si se hubiera ejecutado directamente.
                    {
                        id: "confirmed_action_simulated_id", // Usa un ID diferente/ficticio para este tool_call simulado
                        type: "function",
                        function: {
                            name: functionName,
                            arguments: JSON.stringify(functionArgs)
                        }
                    }
                ]
            },
            {
                role: "tool",
                tool_call_id: "confirmed_action_simulated_id", // Este ID debe coincidir con el simulado de arriba
                name: functionName,
                content: JSON.stringify(toolResult),
            }
        ];

        const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: model,
            messages: secondResponseMessages as any,
            temperature: 0.7,
            max_tokens: COMPLETION_MAX_TOKENS,
        };
        // ⭐ CORRECCIÓN: Solo añade 'tools' y 'tool_choice' si hasTools es true. ⭐
        if (hasTools) {
            (finalCompletionParams as any).tools = tools;
            (finalCompletionParams as any).tool_choice = "none";
        }


        if (stream) {
            const finalStreamingCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                ...finalCompletionParams,
                stream: true,
            });
            return new ReadableStream({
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
        } else {
            const finalCompletionNonStream: OpenAI.Chat.Completions.ChatCompletion = await openai.chat.completions.create({
                ...finalCompletionParams,
                stream: false,
            });
            const finalContent = finalCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
            console.log("✅ Respuesta final del LLM después de la ejecución de la herramienta confirmada (NO streameada):", finalContent);
            return finalContent;
        }

    } else if (toolCalls && toolCalls.length > 0 && !isModalConfirmation) {
        // 2. Primera llamada al LLM sugiere tool_calls y NO es una confirmación de modal.
        console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);

        const primaryToolCall = toolCalls[0];
        functionName = primaryToolCall.function.name;
        
        try {
            functionArgs = primaryToolCall.function.arguments ? JSON.parse(primaryToolCall.function.arguments) : {};
        } catch (parseError) {
            console.error(`❌ Error inicial al parsear argumentos JSON para ${functionName}:`, parseError);
            functionArgs = {};
        }

        // Inyección de Base64 para archivos adjuntos (solo para el análisis del LLM en la primera fase)
        // La inyección REAL para la ejecución ocurre en el bloque `confirmedAction`
        if (functionName === 'uploadGoogleDriveFile' && files && files.length > 0) {
          const firstAttachedFile = files[0];
          functionArgs.content_base64 = firstAttachedFile.base64; // Solo para que el LLM lo vea
          functionArgs.filename = functionArgs.filename || firstAttachedFile.name;
          functionArgs.mime_type = firstAttachedFile.type;
        }
        if (functionName === 'createInstagramPost' && files && files.length > 0) {
          const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
          if (firstAttachedImage) {
            functionArgs.image_base64 = firstAttachedImage.base64;
            functionArgs.is_video = firstAttachedImage.type.startsWith('video/');
          }
        }
        if (functionName === 'createFacebookPagePost' && files && files.length > 0) {
          const firstAttachedMedia = files.find(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
          if (firstAttachedMedia) {
            functionArgs.image_base64 = firstAttachedMedia.base64;
          }
        }
        if (functionName === 'createLinkedInPost' && files && files.length > 0) {
          const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
          if (firstAttachedImage) {
            functionArgs.image_base64 = firstAttachedImage.base64;
          }
        }

        // --- Lógica de Validación de Argumentos (antes de mostrar el modal o ejecutar) ---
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
                    initialNonStreamingCompletion!.choices[0].message,
                    {
                        tool_call_id: primaryToolCall.id,
                        role: "tool",
                        name: functionName,
                        content: JSON.stringify(toolResult),
                    }
                ];

                const paramsForSecondCall: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
                    model: model,
                    messages: secondResponseMessages as any,
                    temperature: 0.7,
                    max_tokens: COMPLETION_MAX_TOKENS,
                };
                // ⭐ CORRECCIÓN: Solo añade 'tools' y 'tool_choice' si hasTools es true. ⭐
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

        // ⭐ Lógica CLAVE: Si la herramienta requiere modal, NO la ejecutamos aquí, sino que devolvemos la señal al frontend. ⭐
        if (TOOLS_REQUIRING_MODAL.includes(functionName)) {
            console.log(`✨ Herramienta '${functionName}' requiere modal. Devolviendo JSON al frontend.`);
            let preliminaryResult: any = { status: "pending_confirmation", message: `La acción '${functionName}' está pendiente de tu confirmación.` };
            try {
                // Aquí podrías hacer una "pre-ejecución" si tu API lo soporta
                switch (functionName) {
                    case "createGoogleCalendarEvent":
                        preliminaryResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', { ...functionArgs, dryRun: true }); // Suponiendo dryRun
                        break;
                    case "createGmailDraft":
                        preliminaryResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', functionArgs); // Drafts ya son "pre-acciones"
                        break;
                    default:
                        preliminaryResult = { status: "pending_confirmation", message: `La acción '${functionName}' está lista para confirmarse.` };
                        break;
                }
            } catch (preExecError: any) {
                console.warn(`⚠️ Error durante la pre-ejecución o obtención de detalles para el modal de ${functionName}:`, preExecError);
                preliminaryResult = { status: "error", message: `No se pudieron obtener detalles para el modal. Error: ${preExecError.message}` };
            }

            return {
                type: 'modal_action',
                functionName: functionName,
                arguments: functionArgs, // Argumentos que el LLM propuso
                result: preliminaryResult // Resultado preliminar o de dryRun para el modal
            };
        } else {
            // Si la herramienta NO requiere modal, la ejecutamos directamente aquí.
            console.log(`➡️ Intentando ejecutar la función (sin modal): ${functionName} con argumentos:`, functionArgs);

            try {
                switch (functionName) {
                    case "checkNotionConnection":
                    case "checkShopifyConnection":
                    case "checkInstagramConnection":
                    case "checkFacebookConnection":
                    case "checkGoogleDriveConnection":
                    case "checkGoogleCalendarConnection":
                    case "checkGmailConnection":
                    case "checkLinkedInConnection":
                        toolResult = await callInternalIntegrationApi(`/api/integrations/${functionName.replace('check', '').replace('Connection', '').toLowerCase()}/checkConnection`, userId);
                        break;

                    case "getShopifySalesSummary":
                    case "getShopifyOrders":
                    case "getShopifyProductDetails":
                    case "searchShopifyProduct":
                    case "listGmailEmails":
                    case "readGmailEmail":
                    case "replyToGmailEmail": 
                    case "listGoogleDriveFiles":
                    case "getGoogleDriveFileDetails":
                    case "searchNotion":
                    case "getNotionPageContent":
                    case "getInstagramPostInsights":
                    case "getFacebookPageInsights":
                    case "getFacebookPageDetails":
                    case "listFacebookManagedPages":
                    case "getLinkedInPersonalProfile":
                    case "getLinkedInOrganizationDetails":
                    case "listLinkedInManagedOrganizations":
                        toolResult = await callInternalIntegrationApi(
                            `/api/integrations/${
                                functionName
                                    .replace(/^(get|list|search|replyTo|check)([A-Z])/,'$2')
                                    .toLowerCase()
                                    .replace(/^(google|facebook|linkedin)/,'')
                                    .replace(/drivefiledetails/,'drive/fileDetails')
                                    .replace(/drivefiles/,'drive/listFiles')
                                    .replace(/drivefolder/,'drive/createFolder')
                                    .replace(/shopifyproduct/,'shopify/product')
                                    .replace(/shopifyorders/,'shopify/orders')
                                    .replace(/shopifysales/,'shopify/salesSummary')
                                    .replace(/gmail/,'gmail')
                                    .replace(/notion/,'notion')
                                    .replace(/instagram/,'instagram')
                                    .replace(/facebook/,'facebook')
                                    .replace(/linkedin/,'linkedin')
                                    .replace(/calendar/,'calendar')
                            }`,
                            userId,
                            'GET',
                            functionArgs
                        );
                        break;

                    default:
                        toolResult = { status: "error", message: `Función de herramienta reconocida pero no mapeada para ejecución directa: ${functionName}.` };
                        break;
                }
                console.log(`Resultado de la ejecución de la función ${functionName} (sin modal):`, toolResult);

            } catch (apiError: any) {
                console.error(`❌ Error al ejecutar la API para ${functionName} (sin modal):`, apiError);
                toolResult = { status: "error", message: `Error al ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}.` };
            }

            const secondResponseMessages = [
                ...openaiMessages,
                initialNonStreamingCompletion!.choices[0].message,
                {
                    tool_call_id: primaryToolCall.id,
                    role: "tool",
                    name: functionName,
                    content: JSON.stringify(toolResult),
                }
            ];

            const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
                model: model,
                messages: secondResponseMessages as any,
                temperature: 0.7,
                max_tokens: COMPLETION_MAX_TOKENS,
            };
            // ⭐ CORRECCIÓN: Solo añade 'tools' y 'tool_choice' si hasTools es true. ⭐
            if (hasTools) {
                (finalCompletionParams as any).tools = tools;
                (finalCompletionParams as any).tool_choice = "none";
            }


            if (stream) {
                const finalStreamingCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
                    ...finalCompletionParams,
                    stream: true,
                });
                return new ReadableStream({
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
            } else {
                const finalCompletionNonStream: OpenAI.Chat.Completions.ChatCompletion = await openai.chat.completions.create({
                    ...finalCompletionParams,
                    stream: false,
                });
                const finalContent = finalCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
                console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
                return finalContent;
            }
        }
    } else {
        // 3. Si NO hay tool_calls (y initialNonStreamingCompletion es undefined porque es confirmedAction sin toolCalls en el prompt)
        // Esto es para cuando el LLM simplemente responde a un prompt sin necesidad de tool_calls.
        // O si es una confirmación de modal pero toolCalls está vacío (lo cual no debería pasar si el prompt es bueno)
        console.log("ℹ️ No se detectaron tool_calls o es una confirmación de modal sin tool_calls explícitos. Generando respuesta directa del LLM.");

        const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: model,
            messages: openaiMessages as any,
            temperature: 0.7,
            max_tokens: COMPLETION_MAX_TOKENS,
        };

        // ⭐ CORRECCIÓN: Solo añade 'tools' y 'tool_choice' si hasTools es true. ⭐
        if (hasTools) {
            (finalCompletionParams as any).tools = tools;
            (finalCompletionParams as any).tool_choice = isModalConfirmation ? "none" : "auto";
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
            // Si initialNonStreamingCompletion no está definido (porque no se hizo la primera llamada
            // debido a `isModalConfirmation && confirmedAction`), entonces simplemente no tiene tool_calls.
            // En ese caso, su contenido (si lo hubiera) sería el mensaje que activó la confirmación.
            // Si no hay tool_calls y no es una confirmación, initialNonStreamingCompletion contendrá la respuesta directa del LLM.
            const content = initialNonStreamingCompletion?.choices[0]?.message?.content?.trim() ?? '';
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