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
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<string | { type: 'modal_action'; functionName: string; arguments: any; result: any; }>;


// ⭐⭐ NUEVO TIPO: Combina todas las entradas posibles para la implementación ⭐⭐
type AskCoreAIImplementationInput = {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean; 
  tools?: Tool[];
  userId: string;
  files?: { base64: string; name: string; type: string; }[];
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
};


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
}: AskCoreAIImplementationInput) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    const openaiMessages: ChatMessage[] = messages.map(msg => {
      const role: Role = msg.role; 

      if (Array.isArray(msg.content)) {
        const mappedContent: ContentPart[] = msg.content.map(part => {
          if (part.type === 'text') {
            return { type: 'text' as const, text: part.text };
          } else if (part.type === 'image_url') {
            return { type: 'image_url' as const, image_url: part.image_url };
          }
          return { type: 'text' as const, text: '' };
        });
        
        return {
          role: role,
          content: mappedContent.length > 0 ? mappedContent : [{ type: 'text' as const, text: '' }],
          name: msg.name,
          tool_call_id: msg.tool_call_id
        };
      } else {
        return {
          role: role,
          content: [{ type: 'text' as const, text: msg.content as string }],
          name: msg.name,
          tool_call_id: msg.tool_call_id
        };
      }
    });

    const existingSystemMessageIndex = openaiMessages.findIndex(m => m.role === 'system');
    if (existingSystemMessageIndex === -1) {
      openaiMessages.unshift({
        role: 'system',
        content: [{ type: 'text' as const, text: 'You are a helpful AI assistant.' }],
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
                let currentContent: ContentPart[] = Array.isArray(lastUserMessage.content) ? lastUserMessage.content.map(part => {
                    if (part.type === 'text') return { type: 'text' as const, text: part.text };
                    if (part.type === 'image_url') return { type: 'image_url' as const, image_url: part.image_url };
                    return { type: 'text' as const, text: '' };
                }) : [{type: 'text' as const, text: lastUserMessage.content as string}];

                const lastTextPart = currentContent.find(part => part.type === 'text');
                if (lastTextPart) {
                    (lastTextPart as {type: 'text', text: string}).text += `\n\nContenido relevante adjunto: ${fileDescriptions}`;
                } else {
                    currentContent.push({type: 'text' as const, text: `Archivos adjuntos: ${fileDescriptions}`});
                }
                lastUserMessage.content = currentContent;
            }
        }
    }

    const hasTools = tools && tools.length > 0;
    
    let commonParams: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: model,
      messages: openaiMessages as any, // Se mantiene 'as any' para la compatibilidad con el tipo interno de OpenAI si hay complejidades
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
    };
    
    if (hasTools) {
      (commonParams as any).tools = tools;
      (commonParams as any).tool_choice = isModalConfirmation ? "none" : "auto";
    }

    let toolCalls = null;
    let initialNonStreamingCompletion: OpenAI.Chat.Completions.ChatCompletion | undefined;

    if (!isModalConfirmation || !confirmedAction) {
        initialNonStreamingCompletion = await openai.chat.completions.create({
            ...commonParams,
            stream: false,
        });
        toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;
    }

    let functionName: string | null = null;
    // functionArgs se inicializará en los bloques if/else según corresponda
    let toolResult: any = { status: "error", message: "Resultado de herramienta no inicializado o error en la llamada." };

    if (isModalConfirmation && confirmedAction) {
        functionName = confirmedAction.functionName;
        // ⭐ CORRECCIÓN CLAVE: Definir functionArgs como una variable local aquí y solo cuando no es null ⭐
        let argsForToolExecution: Record<string, any>; 

        if (confirmedAction.arguments === null) { // La acción fue cancelada
            console.log(`❌ La acción '${functionName}' fue cancelada por el usuario.`);
            toolResult = { status: "cancelled", message: `La acción '${functionName}' ha sido cancelada por el usuario.` };
        } else { // La acción fue confirmada y tiene argumentos (functionArgs NO es null aquí)
            argsForToolExecution = confirmedAction.arguments; // TypeScript sabe que NO es null aquí.
            console.log(`✅ Recibida confirmación para ejecutar la función: ${functionName} con argumentos:`, argsForToolExecution);

            try {
                // ⭐ MOVIDO: Este bloque ahora está DENTRO del `else` para asegurar que argsForToolExecution NO es null ⭐
                if (functionName === 'uploadGoogleDriveFile' && files && files.length > 0) {
                  const firstAttachedFile = files[0];
                  argsForToolExecution.content_base64 = firstAttachedFile.base64;
                  argsForToolExecution.filename = argsForToolExecution.filename || firstAttachedFile.name;
                  argsForToolExecution.mime_type = firstAttachedFile.type;
                }
                if (functionName === 'createInstagramPost' && files && files.length > 0) {
                  const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
                  if (firstAttachedImage) {
                    argsForToolExecution.image_base64 = firstAttachedImage.base64;
                    argsForToolExecution.is_video = firstAttachedImage.type.startsWith('video/');
                  }
                }
                if (functionName === 'createFacebookPagePost' && files && files.length > 0) {
                  const firstAttachedMedia = files.find(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
                  if (firstAttachedMedia) {
                    argsForToolExecution.image_base64 = firstAttachedMedia.base64;
                  }
                }
                if (functionName === 'createLinkedInPost' && files && files.length > 0) {
                  const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
                  if (firstAttachedImage) {
                    argsForToolExecution.image_base64 = firstAttachedImage.base64;
                  }
                }

                // ⭐ Ahora se usa `argsForToolExecution` para la llamada a la API interna ⭐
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

                    case "createShopifyProduct":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', argsForToolExecution);
                      break;
                    case "getShopifySalesSummary":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getSalesSummary', userId, 'GET', argsForToolExecution);
                      break;
                    case "getShopifyOrders":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', argsForToolExecution);
                      break;
                    case "updateShopifyProductStock":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductStock', userId, 'POST', argsForToolExecution);
                      break;
                    case "updateShopifyProductPrice":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/updateProductPrice', userId, 'POST', argsForToolExecution);
                      break;
                    case "getShopifyProductDetails":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getProductDetails', userId, 'GET', argsForToolExecution);
                      break;
                    case "searchShopifyProduct":
                      toolResult = await callInternalIntegrationApi('/api/integrations/shopify/searchProduct', userId, 'GET', argsForToolExecution);
                      break;

                    case "sendGmailEmail":
                      toolResult = await callInternalIntegrationApi('/api/integrations/gmail/sendEmail', userId, 'POST', argsForToolExecution);
                      break;
                    case "listGmailEmails":
                      toolResult = await callInternalIntegrationApi('/api/integrations/gmail/listEmails', userId, 'GET', argsForToolExecution);
                      break;
                    case "readGmailEmail":
                      toolResult = await callInternalIntegrationApi('/api/integrations/gmail/readEmail', userId, 'GET', argsForToolExecution);
                      break;
                    case "createGmailDraft":
                      toolResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', argsForToolExecution);
                      break;
                    case "replyToGmailEmail":
                      toolResult = await callInternalIntegrationApi('/api/integrations/gmail/replyToEmail', userId, 'POST', argsForToolExecution);
                      break;

                    case "createGoogleCalendarEvent":
                      toolResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', argsForToolExecution);
                      break;

                    case "uploadGoogleDriveFile":
                      toolResult = await callInternalIntegrationApi('/api/integrations/drive/uploadFile', userId, 'POST', argsForToolExecution);
                      break;
                    case "listGoogleDriveFiles":
                      toolResult = await callInternalIntegrationApi('/api/integrations/drive/listFiles', userId, 'GET', argsForToolExecution);
                      break;
                    case "shareGoogleDriveFile":
                      toolResult = await callInternalIntegrationApi('/api/integrations/drive/shareFile', userId, 'POST', argsForToolExecution);
                      break;
                    case "createGoogleDriveFolder":
                      toolResult = await callInternalIntegrationApi('/api/integrations/drive/createFolder', userId, 'POST', argsForToolExecution);
                      break;
                    case "getGoogleDriveFileDetails":
                      toolResult = await callInternalIntegrationApi('/api/integrations/drive/getFileDetails', userId, 'GET', argsForToolExecution);
                      break;

                    case "createNotionPage":
                      toolResult = await callInternalIntegrationApi('/api/integrations/notion/createPage', userId, 'POST', argsForToolExecution);
                      break;
                    case "updateNotionPage":
                      toolResult = await callInternalIntegrationApi('/api/integrations/notion/updatePage', userId, 'POST', argsForToolExecution);
                      break;
                    case "searchNotion":
                      toolResult = await callInternalIntegrationApi('/api/integrations/notion/search', userId, 'GET', argsForToolExecution);
                      break;
                    case "getNotionPageContent":
                      toolResult = await callInternalIntegrationApi('/api/integrations/notion/getPageContent', userId, 'GET', argsForToolExecution);
                      break;

                    case "createInstagramPost":
                      toolResult = await callInternalIntegrationApi('/api/integrations/instagram/createPost', userId, 'POST', argsForToolExecution);
                      break;
                    case "getInstagramPostInsights":
                      toolResult = await callInternalIntegrationApi('/api/integrations/instagram/getPostInsights', userId, 'GET', argsForToolExecution);
                      break;

                    case "createFacebookPagePost":
                      toolResult = await callInternalIntegrationApi('/api/integrations/facebook/createPagePost', userId, 'POST', argsForToolExecution);
                      break;
                    case "getFacebookPageInsights":
                      toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageInsights', userId, 'GET', argsForToolExecution);
                      break;
                    case "getFacebookPageDetails":
                      toolResult = await callInternalIntegrationApi('/api/integrations/facebook/getPageDetails', userId, 'GET', argsForToolExecution);
                      break;
                    case "listFacebookManagedPages":
                      toolResult = await callInternalIntegrationApi('/api/integrations/facebook/listManagedPages', userId, 'GET');
                      break;

                    case "createLinkedInPost":
                      toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/createPost', userId, 'POST', argsForToolExecution);
                      break;
                    case "getLinkedInPersonalProfile":
                      toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getPersonalProfile', userId, 'GET');
                      break;
                    case "getLinkedInOrganizationDetails":
                      toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/getOrganizationDetails', userId, 'GET', argsForToolExecution);
                      break;
                    case "listLinkedInManagedOrganizations":
                      toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/listManagedOrganizations', userId, 'GET');
                      break;

                    default:
                      toolResult = { status: "error", message: `Función de herramienta confirmada no reconocida o no manejada para ejecución: ${functionName}.` };
                      break;
                }
                console.log(`Resultado de la ejecución de la función confirmada ${functionName}:`, toolResult);

            } catch (apiError: any) {
                console.error(`❌ Error al ejecutar la API para ${functionName} con argumentos confirmados:`, apiError);
                toolResult = { status: "error", message: `Error al ejecutar la acción '${functionName}' con los detalles proporcionados: ${apiError.message || 'Error desconocido'}.` };
            }
        }

        const secondResponseMessages = [
            ...openaiMessages,
            {
                role: "assistant",
                content: null,
                tool_calls: [
                    {
                        id: "confirmed_action_simulated_id",
                        type: "function",
                        function: {
                            name: functionName,
                            // Si functionArgs es null, JSON.stringify({}) para evitar errores
                            arguments: JSON.stringify(confirmedAction.arguments === null ? {} : confirmedAction.arguments)
                        }
                    }
                ]
            },
            {
                role: "tool",
                tool_call_id: "confirmed_action_simulated_id",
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
        console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);

        const primaryToolCall = toolCalls[0];
        functionName = primaryToolCall.function.name;
        
        let initialFunctionArgs: Record<string, any>; // Usar una nueva variable aquí

        try {
            initialFunctionArgs = primaryToolCall.function.arguments ? JSON.parse(primaryToolCall.function.arguments) : {};
        } catch (parseError) {
            console.error(`❌ Error inicial al parsear argumentos JSON para ${functionName}:`, parseError);
            initialFunctionArgs = {};
        }

        // ⭐ Mover la inyección de Base64 para el LLM en la fase inicial a usar `initialFunctionArgs` ⭐
        if (functionName === 'uploadGoogleDriveFile' && files && files.length > 0) {
          const firstAttachedFile = files[0];
          initialFunctionArgs.content_base64 = firstAttachedFile.base64;
          initialFunctionArgs.filename = initialFunctionArgs.filename || firstAttachedFile.name;
          initialFunctionArgs.mime_type = firstAttachedFile.type;
        }
        if (functionName === 'createInstagramPost' && files && files.length > 0) {
          const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
          if (firstAttachedImage) {
            initialFunctionArgs.image_base64 = firstAttachedImage.base64;
            initialFunctionArgs.is_video = firstAttachedImage.type.startsWith('video/');
          }
        }
        if (functionName === 'createFacebookPagePost' && files && files.length > 0) {
          const firstAttachedMedia = files.find(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
          if (firstAttachedMedia) {
            initialFunctionArgs.image_base64 = firstAttachedMedia.base64;
          }
        }
        if (functionName === 'createLinkedInPost' && files && files.length > 0) {
          const firstAttachedImage = files.find(f => f.type.startsWith('image/'));
          if (firstAttachedImage) {
            initialFunctionArgs.image_base64 = firstAttachedImage.base64;
          }
        }

        const toolDefinition = allAvailableTools.find(t => t.function.name === functionName);

        if (toolDefinition && toolDefinition.function.parameters && toolDefinition.function.parameters.required) {
            const missingParams = toolDefinition.function.parameters.required.filter(
                param => {
                    const argValue = initialFunctionArgs[param]; // Usar initialFunctionArgs aquí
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

        if (TOOLS_REQUIRING_MODAL.includes(functionName)) {
            console.log(`✨ Herramienta '${functionName}' requiere modal. Devolviendo JSON al frontend (sin ejecución real).`);
            
            let preliminaryResult: any = { status: "pending_confirmation", message: `La acción '${functionName}' está pendiente de tu confirmación.` };

            switch (functionName) {
                case "createGmailDraft":
                    try {
                        preliminaryResult = await callInternalIntegrationApi('/api/integrations/gmail/createDraft', userId, 'POST', initialFunctionArgs); // Usar initialFunctionArgs aquí
                    } catch (preExecError: any) {
                        console.warn(`⚠️ Error durante la pre-ejecución o obtención de detalles para el modal de ${functionName}:`, preExecError);
                        preliminaryResult = { status: "error", message: `No se pudieron obtener detalles para el modal. Error: ${preExecError.message}` };
                    }
                    break;
                case "createGoogleCalendarEvent":
                    try {
                        preliminaryResult = await callInternalIntegrationApi('/api/integrations/calendar/createEvent', userId, 'POST', { ...initialFunctionArgs, dryRun: true }); // Usar initialFunctionArgs aquí
                    } catch (preExecError: any) {
                        console.warn(`⚠️ Error durante la pre-ejecución o obtención de detalles para el modal de ${functionName}:`, preExecError);
                        preliminaryResult = { status: "error", message: `No se pudieron obtener detalles para el modal. Error: ${preExecError.message}` };
                    }
                    break;
                default:
                    break;
            }

            return {
                type: 'modal_action',
                functionName: functionName,
                arguments: initialFunctionArgs, // Usar initialFunctionArgs para el modal
                result: preliminaryResult
            };
        } else {
            console.log(`➡️ Intentando ejecutar la función (sin modal): ${functionName} con argumentos:`, initialFunctionArgs); // Usar initialFunctionArgs aquí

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
                            initialFunctionArgs // Usar initialFunctionArgs aquí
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
        console.log("ℹ️ No se detectaron tool_calls o es una confirmación de modal sin tool_calls explícitos. Generando respuesta directa del LLM.");

        const finalCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: model,
            messages: openaiMessages as any,
            temperature: 0.7,
            max_tokens: COMPLETION_MAX_TOKENS,
        };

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