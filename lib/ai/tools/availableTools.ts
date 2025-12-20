// lib/ai/tools/availableTools.ts

// ✅ ÚNICA FUENTE DE VERDAD: Definición de la interfaz Tool
export interface Tool {
  type: "function";
  function: {
    name: string; // Nombre único de la función (ej: "checkShopifyConnection")
    description: string; // Descripción en lenguaje natural para el LLM
    category: string; // <-- ✅ NUEVO CAMPO PARA EL ENRUTADOR DE INTENCIÓN
    parameters: { // Schema JSON para los argumentos de la función
      type: "object";
      properties: {
        [key: string]: {
          type: "string" | "number" | "boolean" | "array" | "object";
          description: string;
          enum?: string[];
          default?: string | number | boolean;
          items?: {
            type: "string" | "number" | "boolean" | "array" | "object";
            description?: string;
            enum?: string[];
            properties?: { [key: string]: any };
            required?: string[];
          };
          properties?: {
            [key: string]: {
              type: "string" | "number" | "boolean" | "array" | "object";
              description: string;
              enum?: string[];
              default?: string | number | boolean;
              items?: {
                type: "string" | "number" | "boolean" | "array" | "object";
                description?: string;
                enum?: string[];
                properties?: { [key: string]: any };
                required?: string[];
              };
            };
          };
        };
      };
      required?: string[];
    };
  };
}

// --- Definiciones de Herramientas de "Conexión Base" para tus 8 Aplicaciones ---

export const notionConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkNotionConnection",
    category: "connection:check",
    description: "Verify if the Notion integration is active and if the assistant can interact with your databases or pages. Use this tool to diagnose connection issues or confirm access to Notion.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const shopifyConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkShopifyConnection",
    category: "connection:check",
    description: "Verify if the Shopify integration is active and if the assistant can access your store, products, orders, or customers. Useful for confirming the Shopify connection.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const instagramConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkInstagramConnection",
    category: "connection:check",
    description: "Verify if the Instagram integration is active. It allows the assistant to access data from your Instagram Business account or posts. Useful for diagnosing Instagram connection issues.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const facebookAdsWriterTool: Tool = {
  type: "function",
  function: {
    name: "facebookAdsWriter",
    category: "generation:social_media_ads",
    
    // ✅ BLINDAJE SEMÁNTICO: Enfocado en texto de ANUNCIOS para FACEBOOK.
    description: "FACEBOOK AD COPY: Draft the persuasive text (copy) for a paid FACEBOOK AD. It focuses on headlines, body text, and calls to action for conversion. DO NOT USE this to create video scripts, Reels, or organic content.",

    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          description: "La plataforma. Para esta herramienta, el valor por defecto es 'Facebook'.",
          default: "Facebook"
        },
        text: {
          type: "string",
          description: "El texto completo del anuncio a generar, incluyendo titular, cuerpo y llamada a la acción."
        },
        mediaUrl: {
            type: "string",
            description: "Opcional. Si el usuario menciona una URL de una imagen o video, colócala aquí."
        },
        postType: {
            type: "string",
            description: "El tipo de contenido. Para esta herramienta, el valor por defecto es 'Anuncio'.",
            default: "Anuncio"
        }
      },
      required: ["text"]
    }
  }
};

export const facebookConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkFacebookConnection",
    category: "connection:check",
    description: "Verify if the Facebook integration (pages, ads, etc.) is active. Use this tool to confirm that the assistant can interact with your Facebook assets.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const googleDriveConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkGoogleDriveConnection",
    category: "connection:check",
    description: "Verify if the Google Drive integration is active. The assistant can manage, upload, or list files and folders in Google Drive. Useful for checking the Drive connection.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const googleCalendarConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkGoogleCalendarConnection",
    category: "connection:check",
    description: "Verify if the Google Calendar integration is active. It allows the assistant to manage events, create appointments, or add reminders. Useful for confirming the connection to Google Calendar.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const gmailConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkGmailConnection",
    category: "connection:check",
    description: "Verify if the Gmail integration is active. The assistant can send, list, or read emails. Useful for checking the connection to Gmail.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};


// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE SHOPIFY ---

// Shopify: 1. Crear Producto
export const createShopifyProductTool: Tool = {   // ✅
  type: "function",
  function: {
    name: "createShopifyProduct",
    category: "generation:productivity",

    description: "SHOPIFY API TOOL: Its sole function is to create a new product in a store. It is activated by phrases that indicate the creation of a new item, such as 'create a product', 'add a product', or 'create a new product on Shopify'. The product image data is passed separately by the Orquestador system outside of these function arguments. Do not use it to update or modify existing products. It opens the 'ShopifyProductModal' modal.",
    
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "El nombre o título exacto del producto (ej: 'Camiseta de Algodón')."
        },
        price: {
          type: "number",
          description: "El precio de venta del producto (ej: 25.99)."
        },
        description: {
          type: "string",
          description: "Una descripción detallada para la página del producto en Shopify."
        },
      },
      required: ["name", "price", "description"]
    }
  }
};

// Shopify: 2. Obtener Resumen de Ventas
export const getShopifySalesSummaryTool: Tool = {  // ✅
  type: "function",
  function: {
    name: "getShopifySalesSummary",
    category: "query:shopify",
    description: "Retrieve a sales summary for your Shopify store, including total revenue, number of orders, and average order value. Useful for quick performance reports or financial analysis. You can specify the period: 'today', 'yesterday', 'last 7 days', 'this month', 'last month', 'this year', 'last year'.",
    parameters: {
      type: "object",
      properties: {
        period: {
          type: "string",
          description: "El período de tiempo para el que se quiere el resumen de ventas. Ejemplos: 'hoy', 'ayer', 'últimos 7 días', 'este mes', 'el mes pasado', 'este año', 'el año pasado'.",
          enum: ["hoy", "ayer", "últimos 7 días", "este mes", "el mes pasado", "este año", "el año pasado"]
        }
      },
      required: ["period"]
    }
  }
};

// Shopify: 3. Obtener Pedidos
export const getShopifyOrdersTool: Tool = {  // ✅
  type: "function",
  function: {
    name: "getShopifyOrders",
    category: "query:shopify",
    description: "Retrieve an order list from your Shopify store. You can filter by status ('open', 'closed', 'cancelled', 'unfulfilled', 'fulfilled') and limit the quantity. Useful for order management and tracking.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          description: "El estado de los pedidos a buscar (ej: 'any', 'open', 'closed', 'cancelled', 'unfulfilled', 'fulfilled'). Por defecto es 'any'.",
          enum: ["any", "open", "closed", "cancelled", "unfulfilled", "fulfilled"]
        },
        limit: {
          type: "number",
          description: "El número máximo de pedidos a devolver. Por defecto es 5.",
        },
      },
      required: []
    }
  }
};

// Shopify: 4. Actualizar Stock de Producto
export const updateShopifyProductStockTool: Tool = {  // ✅
  type: "function", 
  function: {
    name: "updateShopifyProductStock",
    category: "action:shopify",
    description: "SHOPIFY API TOOL: Its sole function is to update the inventory level (stock) of an existing product. Use this tool to change the available quantity of an item. It requires the product ID and the new stock quantity. Do not use it to create new products.",
    parameters: {
      type: "object",
      properties: {
        productId: {
          type: "string",
          description: "El ID numérico único del producto de Shopify que se desea actualizar (ej: '12345678901234')."
        },
        newStock: {
          type: "number",
          description: "La nueva cantidad de stock para el producto. Debe ser un número entero no negativo."
        }
      },
      required: ["productId", "newStock"]
    }
  }
};

// Shopify: 5. Actualizar Precio de Producto
export const updateShopifyProductPriceTool: Tool = {  // ✅
  type: "function",
  function: {
    name: "updateShopifyProductPrice",
    category: "action:shopify",
    description: "Update the selling price of a specific product in Shopify. It requires the numeric product ID and the new price. Use this tool to change the price of an item in your store.",
    parameters: {
      type: "object",
      properties: {
        productId: {
          type: "string",
          description: "El ID numérico único del producto de Shopify cuyo precio se desea actualizar."
        },
        newPrice: {
          type: "number",
          description: "El nuevo precio de venta del producto. Debe ser un número positivo."
        }
      },
      required: ["productId", "newPrice"]
    }
  }
};


// Shopify: 8. Obtener Detalles de Producto
export const getShopifyProductDetailsTool: Tool = { // ✅
  type: "function",
  function: {
    name: "getShopifyProductDetails",
    category: "query:shopify",
    description: "Retrieve all available details for a specific product in Shopify. It requires the unique numeric product ID. Useful for getting detailed information about an item in your store's catalog.",
    parameters: {
      type: "object",
      properties: {
        productId: {
          type: "string",
          description: "El ID numérico único del producto de Shopify del que se desean obtener los detalles (ej: '12345678901234'). Este no es el nombre del producto."
        }
      },
      required: ["productId"]
    }
  }
};

// Shopify: 9. Buscar Productos por Nombre
export const searchShopifyProductTool: Tool = {  // ✅
  type: "function",
  function: {
    name: "searchShopifyProduct",
    category: "query:shopify",
    description: "Search for products in your Shopify store by their title or a part of it. It returns a list of matching products, including their IDs and names. Useful when you need to find a product by name to then perform another action (e.g., 'update stock for X product').",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "El título completo o parcial del producto que se desea buscar."
        }
      },
      required: ["query"]
    }
  }
};

// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE GMAIL ---

// Gmail: 1. Enviar Email
export const sendGmailEmailTool: Tool = { // ✅
  type: "function",
  function: {
    name: "sendGmailEmail",
    category: "action:gmail",

    description: "A tool for sending emails to an address. It is activated with commands such as 'send an email to...', 'dispatch a mail to...', or 'write and send a message to...'. Critical Instruction: If the user does not explicitly provide the complete 'subject' or 'body', the model MUST use its reasoning capacity and artificial intelligence to INFER and GENERATE an appropriate subject and a complete, professional, and coherent body consistent with the user's intent. 'To', 'subject', and 'body' are always required",
    
    parameters: {
      type: "object",
      properties: {
        to: {
          type: "array",
          items: { type: "string" },
          description: "La dirección de correo electrónico del destinatario principal. Ejemplo: ['ejemplo@gmail.com']"
        },
        subject: {
          type: "string",
          description: "El título o asunto del correo electrónico. DEBE ser generado por el modelo si el usuario no lo especifica."
        },
        body: {
          type: "string",
          description: "El contenido COMPLETO y redactado del mensaje. DEBE ser generado y completado por el modelo si el usuario solo da una idea vaga."
        },
        cc: {
          type: "array",
          items: { type: "string" },
          description: "Opcional. Lista de correos para enviar una copia."
        },
        bcc: {
          type: "array",
          items: { type: "string" },
          description: "Opcional. Lista de correos para enviar una copia oculta."
        },
        attachments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              filename: { type: "string", description: "El nombre del archivo adjunto." },
              content: { type: "string", description: "El contenido del archivo adjunto codificado en base64." },
            },
            required: ["filename", "content"],
          },
          description: "Opcional. Una lista de archivos para adjuntar al correo."
        },
      },
      required: ["to", "body"], 
    },
  },
};

// Gmail: 2. Listar Emails
export const listGmailEmailsTool: Tool = { // ✅
  type: "function",
  function: {
    name: "listGmailEmails",
    category: "query:gmail",
    description: "List emails from your inbox or a specific search. It allows filtering by search string or labels. Useful for viewing received emails.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: 'Cadena de búsqueda para filtrar correos (ej. "de:remitente@ejemplo.com", "asunto:reunión", "in:inbox", "is:unread").' },
        max_results: { type: "number", description: "El número máximo de correos a devolver. Por defecto es 10.", default: 10 },
        labels: { type: "array", items: { type: "string" }, description: 'Lista de etiquetas para filtrar los correos (ej. ["INBOX", "UNREAD", "STARRED"]).' },
      },
      required: [],
    },
  },
};

// Gmail: 3. Leer Email
export const readGmailEmailTool: Tool = { // ✅
  type: "function",
  function: {
    name: "readGmailEmail",
    category: "query:gmail",
    description: "Read the full content of a specific email. It requires the unique email ID. Use this tool to open or read an email.",
    parameters: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "El ID único del correo electrónico a leer." },
      },
      required: ["email_id"],
    },
  },
};

// Gmail: 4. Crear Borrador de Email
// Gmail: 4. Crear Borrador de Email (VERSIÓN DEFINITIVA)
export const createGmailDraftTool: Tool = { // ✅
  type: "function",
  function: {
    name: "createGmailDraft",
    
    // ✅ PASO 1: CATEGORÍA DE ACCIÓN. ESTO ES OBLIGATORIO.
    category: "action:gmail",
    
    // ✅ PASO 2: DESCRIPCIÓN ENFOCADA EN LA ACCIÓN, LA API Y LA INTERFAZ DE USUARIO.
    description: "GMAIL ACTION: Creates and saves an email draft directly within the Gmail application. This is the primary tool for any command that involves a 'save draft', 'create draft', or 'send a draft' action. Unlike a simple text generator, this tool interacts with the Gmail API and opens the specific 'GmailDraftModal' for user confirmation.",
    
    parameters: {
      type: "object",
      properties: {
        to: { 
          type: "array",
          items: { type: "string" },
          description: "Destinatarios principales del borrador." 
        },
        subject: { 
          type: "string", 
          description: "Asunto del borrador." 
        },
        body: { 
          type: "string", 
          description: "Contenido o cuerpo del mensaje del borrador." 
        },
        cc: { 
          type: "array",
          items: { type: "string" },
          description: "Opcional. Destinatarios en copia." 
        },
        bcc: { 
          type: "array",
          items: { type: "string" },
          description: "Opcional. Destinatarios en copia oculta." 
        },
      },
      required: ["to", "subject", "body"],
    },
  },
};

// Gmail: 5. Responder Email
export const replyToGmailEmailTool: Tool = { // ✅
  type: "function",
  function: {
    name: "replyToGmailEmail",
    category: "action:gmail",
    description: "Reply to an existing email. It allows replying to all original recipients. Use this tool to reply to an email.",
    parameters: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "El ID del correo electrónico al que se desea responder." },
        body: { type: "string", description: "El contenido del cuerpo de la respuesta." },
        reply_all: { type: "boolean", description: "Si es verdadero, responde a todos los destinatarios originales (incluyendo CC). Por defecto es falso.", default: false },
      },
      required: ["email_id", "body"],
    },
  },
};


// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE GOOGLE CALENDAR ---

// Calendar: 1. Crear Evento
export const createGoogleCalendarEventTool: Tool = { // ✅
  type: "function",
  function: {
    name: "createGoogleCalendarEvent",
    category: "action:calendar",
    description: "Create a new event or reminder in your main Google calendar. Use this tool to schedule meetings, appointments, or add alerts and reminders with a title, date, time, description, and attendees",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "El título o resumen del evento o recordatorio (ej: 'Reunión con Cliente', 'Recordatorio: Pagar Factura')."
        },
        start_time: {
          type: "string",
          description: "La fecha y hora de inicio del evento o recordatorio en formato ISO 8601 (ej: '2025-07-20T10:00:00Z' para UTC o '2025-07-20T10:00:00-05:00' para zona horaria específica). Este campo es obligatorio."
        },
        end_time: {
          type: "string",
          description: "La fecha y hora de fin del evento o recordatorio en formato ISO 8601. Debe ser posterior a start_time. Este campo es obligatorio."
        },
        description: {
          type: "string",
          description: "Una descripción detallada del evento o recordatorio."
        },
        location: {
          type: "string",
          description: "La ubicación física o virtual del evento (ej: 'Sala de reuniones A', 'Google Meet Link')."
        },
        attendees: {
          type: "array",
          items: {
            type: "string"
          },
          description: "Lista de direcciones de correo electrónico de los asistentes al evento."
        },
      },
      required: ["summary", "start_time", "end_time"]
    }
  }
};



// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE GOOGLE DRIVE ---

// Drive: 1. Subir Archivo
export const uploadGoogleDriveFileTool: Tool = { // ✅
  type: "function",
  function: {
    name: "uploadGoogleDriveFile",
    category: "action:drive",
    description: "Upload a file (document or image) to your Google Drive. Use this tool to save documents or upload images to your Drive. It requires the file name and its MIME type. The file content is managed automatically from the user's attachments.",
    parameters: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description: "El nombre que se le dará al archivo en Google Drive (ej: 'Reporte Mensual.pdf'). Debe ser el nombre original del archivo adjunto o un nombre apropiado derivado."
        },
        mime_type: {
          type: "string",
          description: "El tipo MIME del archivo (ej: 'application/pdf', 'image/png'). Debe ser el tipo MIME detectado del archivo adjunto."
        },
        parent_folder_id: {
          type: "string",
          description: "El ID de la carpeta en Google Drive donde se subirá el archivo. Si no se proporciona, se subirá a la raíz de My Drive."
        },
        // ⭐⭐⭐ ¡content_base64 ELIMINADO DE AQUÍ! ⭐⭐⭐
      },
      required: ["filename", "mime_type"]
    }
  }
};

export const listGoogleDriveFilesTool: Tool = { // ✅
  type: "function",
  function: {
    name: "listGoogleDriveFiles",
    category: "query:drive",
    description: "List files and folders in your Google Drive. You can search by query, type (document, image, folder), or in a specific folder. Useful for finding documents, viewing folder contents, or searching for files.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Cadena de búsqueda para filtrar archivos por nombre o contenido (ej: 'type:document' o 'name contains \"reporte\"')."
        },
        mime_type: {
          type: "string",
          description: "Filtrar por tipo MIME (ej: 'application/vnd.google-apps.folder' para carpetas, 'application/pdf', 'image/jpeg')."
        },
        folder_id: {
          type: "string",
          description: "El ID de la carpeta específica para listar su contenido. Si no se proporciona, buscará en todo My Drive."
        },
        max_results: {
          type: "number",
          description: "El número máximo de archivos/carpetas a devolver. Por defecto es 10.",
          default: 10
        },
      },
      required: []
    }
  }
};

// Drive: 3. Compartir Archivo
export const shareGoogleDriveFileTool: Tool = { // ✅
  type: "function",
  function: {
    name: "shareGoogleDriveFile",
    category: "action:drive",
    description: "Share a file or folder in Google Drive with a person, granting them permissions (viewer, editor, commenter). Use this tool to give access to a document or share a folder.",
    parameters: {
      type: "object",
      properties: {
        file_id: {
          type: "string",
          description: "El ID del archivo o carpeta a compartir."
        },
        recipient_email: {
          type: "string",
          description: "La dirección de correo electrónico de la persona con la que se compartirá el archivo."
        },
        role: {
          type: "string",
          description: "El rol que se otorgará al destinatario (ej: 'reader', 'writer', 'commenter').",
          enum: ["reader", "writer", "commenter"]
        },
      },
      required: ["file_id", "recipient_email", "role"]
    }
  }
};

// Drive: 4. Crear Carpeta
export const createGoogleDriveFolderTool: Tool = { // ✅
  type: "function",
  function: {
    name: "createGoogleDriveFolder",
    category: "action:drive",
    description: "Create a new folder in Google Drive. You can specify a parent folder. Useful for organizing files or creating directories.",
    parameters: {
      type: "object",
      properties: {
        folder_name: {
          type: "string",
          description: "El nombre de la nueva carpeta."
        },
        parent_folder_id: {
          type: "string",
          // 🔄 CAMBIO CLAVE AQUÍ: Más énfasis en 'ID' y menos en el comportamiento por defecto.
          description: "El **ID único de Google Drive** de la carpeta padre. **Solo debe proporcionarse** si el usuario indica explícitamente el ID o pide crear la carpeta en una ubicación específica."
        },
      },
      required: ["folder_name"]
    }
  }
};

// Drive: 5. Obtener Detalles de Archivo/Carpeta (incluye URL web)
export const getGoogleDriveFileDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getGoogleDriveFileDetails",
    category: "query:drive, analysis:content",
    description: "Retrieve the details (including the link) and download the file content for exhaustive analysis. Use this tool to summarize, break down, or extract the key points from a specific document or folder. CRITICAL: It should only be used when the user asks to understand or analyze the content, not just to view the creation date. The parameter can be a **File ID** OR the **File Name**.", // <--- ⚠️ CLAVE: Nueva descripción.
    parameters: {
      type: "object",
      properties: {
        file_id: {
          type: "string",
          description: "El ID del archivo o carpeta de Google Drive, **o el nombre del archivo/carpeta**." // <--- ⚠️ CLAVE: Nueva descripción del parámetro.
        },
      },
      required: ["file_id"]
    }
  }
};


// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA NOTION ---

// Notion: 1. Crear Página
export const createNotionPageTool: Tool = {
    type: "function",
    function: {
        name: "createNotionPage",
        // ✅ CATEGORÍA ESPECÍFICA para evitar colisiones
        category: "generation:productivity",
        // ✅ DESCRIPCIÓN CON ENFOQUE DIRECTO EN LA PLATAFORMA
        description: "NOTION PRODUCTIVITY TOOL: Uses the Notion API to create a new page. This tool is specific and exclusive to the Notion platform. It is activated by phrases such as 'create a page in Notion', 'add a note in Notion', or 'write in my Notion'.",
        parameters: {
            type: "object",
            properties: {
                title: {
                    type: "string",
                    description: "El título de la nueva página de Notion."
                },
                content: {
                    type: "array", // 🎯 CLAVE DE LA SOLUCIÓN: Generar contenido como una lista de bloques
                    description: "The initial page content generated as a LIST OF PARAGRAPHS OR BLOCKS (strings). YOU MUST use MARKDOWN syntax (e.g., # Heading, 1. Ordered list, * Bullet point, **Bold**) within each string to structure the page professionally. Each array element must be a separate Notion block.",
                    items: {
                        type: "string",
                        description: "Un párrafo o bloque de texto individual con formato Markdown."
                    }
                },
                parent_id: {
                    type: "string",
                    description: "El ID de la base de datos o página padre donde se creará la nueva página. Si no lo tienes, debes preguntar al usuario."
                },
            },
            required: ["title", "content"]
        }
    }
};


// Notion: 2. Actualizar Contenido o Propiedades de Página
export const updateNotionPageTool: Tool = {
  type: "function",
  function: {
    name: "updateNotionPage",
    category: "action:notion",
    description: "Update the content or properties of an existing page in Notion. It requires the page ID and the data to modify. Use this tool to edit a page or change information in Notion.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          // MEJORA ENFOCADA EN EL LLM: Instrucción estricta para extraer el UUID y confianza en el backend.
          description: "El ID de la página de Notion a actualizar. **DEBE SER el UUID puro de 32 caracteres** (sin el nombre de la página). Si el usuario proporciona la URL completa (ej: https://www.notion.so/Nombre-ID_UUID), **DEBES** extraer la parte del ID y asignarla a este campo. El backend limpiará el formato si es necesario."
        },
        new_content: {
          type: "string",
          description: "El nuevo contenido en formato Markdown o texto plano para la página. Se **añadirá** (append) al final del contenido existente. Opcional."
        },
        properties_to_update: {
          type: "object",
          description: "Un objeto JSON con las propiedades de la página a actualizar (ej: { 'Estado': { 'select': { 'name': 'Completado' } }, 'Prioridad': { 'number': 3 } }). Las claves deben ser los nombres o IDs de las propiedades de la base de datos.",
        }
      },
      required: ["page_id"]
    }
  }
};

// Notion: 3. Buscar Páginas o Bases de Datos
export const searchNotionTool: Tool = {
  type: "function",
  function: {
    name: "searchNotion",
    category: "query:notion",
    description: "Search for ** existing content (pages or databases) in Notion by title or keyword. Useful for finding information or checking if a document already exists in Notion.**",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "El término de búsqueda para encontrar páginas o bases de datos en Notion."
        },
        filter_property: {
          type: "string",
          enum: ["page", "database", "all"],
          description: "Tipo de objeto a buscar: 'page' (páginas), 'database' (bases de datos) o 'all' (ambos). Por defecto es 'all'."
        }
      },
      required: ["query"]
    }
  }
};

// Notion: 4. Obtener Contenido de Página
export const getNotionPageContentTool: Tool = {
  type: "function",
  function: {
    name: "getNotionPageContent",
    category: "query:notion",
    description: "Retrieve the content of a specific Notion page as plain text or Markdown. Useful for reading notes, documents, or descriptions from Notion.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID de la página de Notion de la que se desea obtener el contenido."
        }
      },
      required: ["page_id"]
    }
  }
};


// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA INSTAGRAM ---

// Instagram: 1. Publicar Post (Imagen/Video)
export const createInstagramPostTool: Tool = {
  type: "function",
  function: {
    name: "createInstagramPost",
    category: "generation:social_media",
    // ✅ DESCRIPCIÓN REFORZADA: Su única función es publicar un post concreto.
    description: "INSTAGRAM POST CREATOR: Its sole function is to CREATE and PUBLISH a new image or video post on Instagram. It is activated by direct commands such as 'post this photo', 'create a post for Instagram', or 'make a publication'. It is NOT for replying to existing comments or messages.",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: {
          type: "string",
          description: "El ID REAL de la página de Facebook vinculada a la cuenta de Instagram Business."
        },
        media_url: {
          type: "string",
          description: "La URL de la imagen o video a publicar. Usar solo si NO se proporciona 'image_base64'."
        },
        caption: {
          type: "string",
          description: "El texto del pie de foto para el post. Opcional."
        },
        is_video: {
          type: "boolean",
          description: "True si el medio es un video, falso si es una imagen. Por defecto es falso."
        },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64 (gestionado por el sistema si se adjunta un archivo)."
        }
      },
      required: ["facebook_page_id"]
    }
  }
};


// Instagram: 2. Obtener Métricas de Publicación
export const getInstagramPostInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getInstagramPostInsights",
    category: "query:instagram",
    description: "Retrieves performance metrics and statistics for a specific Instagram post (e.g., likes, comments, reach, impressions). Requires the post ID and the associated Facebook Page ID. Useful for analyzing Instagram post performance.",
    parameters: {
      type: "object",
      properties: {
        instagram_media_id: {
          type: "string",
          description: "El ID único del post de Instagram (media) del que se desean obtener las métricas."
        },
        facebook_page_id: {
          type: "string",
          description: "El ID de la página de Facebook a la que está vinculada la cuenta de Instagram Business."
        },
        metric_types: {
          type: "array",
          items: { type: "string" },
          description: "Lista de métricas a obtener (ej: 'likes', 'comments_count', 'reach', 'impressions').",
        }
      },
      required: ["instagram_media_id", "facebook_page_id"]
    }
  }
};


// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA FACEBOOK ---

// Facebook: 1. Publicar Post en Página

export const createFacebookPagePostTool: Tool = {
  type: "function",
  function: {
    name: "createFacebookPagePost",
    // ✅ CATEGORÍA UNIFICADA
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN BLINDADA
    description: "Retrieve performance metrics and statistics for a specific Instagram post (e.g., likes, comments, reach, impressions). It requires the post ID and the associated Facebook Page ID. Useful for analyzing Instagram post performance.",
    // ... los parámetros se mantienen igual
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID REAL (UUID numérico) de la página de Facebook donde se publicará el post. Es crucial que sea un ID existente."
        },
        message: { type: "string", description: "El texto principal del post. Opcional." },
        link_url: { type: "string", description: "Una URL de enlace para adjuntar al post. Opcional." },
        image_url: { type: "string", description: "URL de la imagen. Usar solo si NO se proporciona 'image_base64'." },
        video_url: { type: "string", description: "URL del video. Usar solo si NO se proporciona 'image_base64'." },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen/video en formato Base64. El asistente lo inyectará automáticamente si se adjunta un archivo."
        }
      },
      required: ["page_id"]
    }
  }
};

// Facebook: 2. Obtener Métricas de Página
export const getFacebookPageInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageInsights",
    // ✅ CATEGORÍA RE-ALINEADA para corregir el sesgo
    category: "generation:social_media", 
    // ✅ DESCRIPCIÓN OPTIMIZADA
    description: "FACEBOOK METRICS ANALYZER: Its sole function is to RETRIEVE and ANALYZE performance data for a Facebook Page, such as the follower count or post reach. It is activated by prompts asking for 'performance', 'metrics', 'statistics', or 'Facebook data'. It does NOT create, publish, or generate content.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID de la página de Facebook de la que se desean obtener las métricas."
        },
        metric_types: {
          type: "array",
          items: { type: "string" },
          description: "Lista de métricas a obtener (ej: 'page_fans', 'page_impressions', 'page_post_engagements').",
        },
        period: {
          type: "string",
          enum: ["day", "week", "days_28", "lifetime"],
          description: "Período de tiempo para las métricas: 'day', 'week', 'days_28', 'lifetime'. Por defecto es 'day'."
        }
      },
      required: ["page_id"]
    }
  }
};

// Facebook: 3. Obtener Detalles de Página
export const getFacebookPageDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageDetails",
    category: "query:facebook",
    description: "Retrieve basic details for a Facebook Page that you manage (e.g., name, category, URL). It requires the Page ID. Useful for viewing your Facebook Page information.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID de la página de Facebook de la que se desean obtener los detalles."
        }
      },
      required: ["page_id"]
    }
  }
};

// Facebook: 4. Listar Páginas Gestionadas
export const listFacebookManagedPagesTool: Tool = {
  type: "function",
  function: {
    name: "listFacebookManagedPages",
    category: "query:facebook",
    description: "List all Facebook Pages you can manage with your connected account. Useful for retrieving the Page IDs before performing other actions (e.g., publishing a post).",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};


// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN GENERALES ---

// Herramientas de Interacción y Soporte al Cliente
export const customerChatResponderTool: Tool = {
  type: "function",
  function: {
    name: "customerChatResponder",
    category: "generation:support",
    
    description: "Its sole function is to create a draft short, personalized responses for real-time chat conversations.",
    
    parameters: {
      type: "object",
      properties: {
        message_context: {
          type: "string",
          description: "El mensaje de chat del cliente o el contexto de la conversación."
        },
        response_style: {
          type: "string",
          description: "El estilo deseado para la respuesta (ej: 'formal', 'amigable', 'conciso')."
        },
        additional_info: {
          type: "string",
          description: "Información adicional para incluir en la respuesta (ej: detalles del producto, políticas)."
        }
      },
      required: ["message_context"]
    }
  }
};

export const customerEmailResponderTool: Tool = {
  type: "function",
  function: {
    name: "customerEmailResponder",
    category: "generation:support",
    // DESCRIPCIÓN AJUSTADA PARA EVITAR CONFLICTOS
    description: "Efficiently reply to existing customer emails. Use this tool to generate a response to an email you have already received. Do not use it to create a new email or draft from scratch.",
    parameters: {
      type: "object",
      properties: {
        email_content: {
          type: "string",
          description: "El contenido del correo electrónico del cliente al que se va a responder."
        },
        response_tone: {
          type: "string",
          description: "El tono deseado para la respuesta (ej: 'profesional', 'empático', 'directo')."
        },
        key_points_to_address: {
          type: "array",
          items: { type: "string" },
          description: "Puntos clave o preguntas del correo que deben ser respondidos."
        }
      },
      required: ["email_content"]
    }
  }
};


export const supportReportCreatorTool: Tool = {
  type: "function",
  function: {
    name: "supportReportCreator",
    category: "generation:support",
    description: "Generate a detailed support report based on customer feedback.",
    parameters: {
      type: "object",
      properties: {
        feedback_data: {
          type: "string",
          description: "Datos de feedback de clientes o transcripciones de soporte para analizar."
        },
        report_period: {
          type: "string",
          description: "El período de tiempo que cubre el informe (ej: 'última semana', 'este mes')."
        },
        focus_areas: {
          type: "array",
          items: { type: "string" },
          description: "Áreas específicas a destacar en el informe (ej: 'problemas comunes', 'sugerencias de mejora', 'satisfacción del cliente')."
        }
      },
      required: ["feedback_data", "report_period"]
    }
  }
};



// En availableTools.ts



export const faqGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "faqGenerator",
    category: "generation:support",
    description: "FREQUENTLY ASKED QUESTIONS (FAQ) GENERATOR: Creates a structured document of short questions and answers. Its sole function is to generate a complete list of questions with their answers for a product or service. DO NOT USE to generate video scripts, articles, blog posts, or any type of long content. It is activated by prompts that ask for 'frequently asked questions' or 'FAQ' about a topic.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          description: "El tipo de contenido. Para esta herramienta, por defecto es 'FAQ'.",
          default: "FAQ"
        },
        product_or_brand_name: {
          type: "string",
          description: "El nombre del producto o marca para el que se generarán las FAQ."
        },
        topic: {
          type: "string",
          description: "El TÍTULO de la sección de FAQ (ej: 'Preguntas Frecuentes sobre Envíos y Devoluciones')."
        },
        generatedContent: {
          type: "string",
          description: "La lista completa y formateada de preguntas y respuestas (FAQ), generada a partir de los detalles de la petición del usuario."
        },
        length: {
          type: "string",
          enum: ["corto", "medio", "largo"],
          description: "Define el número de preguntas a generar o la longitud de las respuestas. Opcional."
        },
        tone: {
          type: "string",
          description: "El tono para las respuestas (ej: 'claro y directo', 'amigable', 'técnico'). Opcional."
        }
      },
      required: ["product_or_brand_name", "topic", "generatedContent"]
    }
  }
};




export const productManualGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "productManualGenerator",
    // ✅ Categoría final y correcta para competir con otras herramientas de soporte.
    category: "generation:support", 

    // ✅ Descripción "endurecida" para maximizar la similitud con prompts sobre guías y manuales.
    description: "DOCUMENT AND GUIDE CREATOR: Its sole function is to create technical and structured content such as a 'user manual', 'quick start guide', or 'support document'. It is activated by prompts requesting detailed information, instructions, or a complete document about a specific product or topic. It is NOT used to generate short responses or reply to comments.",
    
    parameters: {
      type: "object",
      properties: {
        // ✅ Parámetros alineados con el ContentGeneratorModal.
        contentType: {
          type: "string",
          description: "El tipo de contenido. Para esta herramienta, por defecto es 'Manual de Producto'.",
          default: "Manual de Producto"
        },
        topic: {
          type: "string",
          description: "El TÍTULO del manual (que debe ser el nombre del producto, ej: 'Smart Coffee Mug 2')."
        },
        generatedContent: {
          type: "string",
          description: "El CUERPO completo del manual o guía, generado a partir de las características descritas por el usuario (ej: 'cómo se conecta por Bluetooth, cómo ajustar la temperatura...')."
        },
        tone: {
            type: "string",
            description: "El tono para el manual (ej: 'sencillo y claro', 'técnico', 'fácil de entender'). Opcional."
        }
      },
      required: ["topic", "generatedContent"]
    }
  }
};

export const scheduleCreatorTool: Tool = {
  type: "function",
  function: {
    name: "scheduleCreator",
    category: "generation:planning",
    description: "SCHEDULE AND AGENDA GENERATOR: Its function is to create an activity plan or a detailed schedule based on tasks and dates. It is activated by prompts requesting 'create a schedule', 'plan my week', or 'organize my agenda'. It is NOT used to summarize existing text content, such as meeting transcripts.",
    parameters: {
      type: "object",
      properties: {
        planType: {
          type: "string",
          description: "El tipo de plan a generar (por ejemplo, 'horario de trabajo', 'plan semanal', 'agenda de proyecto')."
        },
        topic: {
          type: "string",
          description: "El tema o el objetivo principal del horario (ej. 'Horario de trabajo para la semana', 'Planificación del proyecto X')."
        },
        generatedPlan: {
          type: "string",
          description: "El plan de horario completo y formateado que se genera. Este campo contendrá la agenda detallada."
        },
        tasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Nombre de la tarea." },
              duration_minutes: { type: "number", description: "Duración estimada en minutos." },
              priority: { type: "string", enum: ["alta", "media", "baja"], description: "Prioridad de la tarea." },
              due_date: { type: "string", description: "Fecha límite de la tarea (formato YYYY-MM-DD). Opcional." }
            },
            required: ["name", "duration_minutes", "priority"]
          },
          description: "Lista de tareas a programar, con nombre, duración y prioridad."
        },
        start_date: {
          type: "string",
          description: "Fecha de inicio para la planificación (formato YYYY-MM-DD)."
        }
      },
      // ✅ CORRECCIÓN: 'generatedPlan' ya no es un parámetro obligatorio para la llamada inicial.
      required: ["planType", "topic", "tasks"]
    }
  }
};

// Herramientas de Imagen y Contenido Visual


export const imageGenerationTool: Tool = { // ✅
  type: "function",
  function: {
    name: "imageGeneration",
    category: "generation:image",
    description: "Generates a completely new image based on a text description. Use this tool to create visual content from scratch, ideal for social media posts or marketing. Do not use this tool to edit existing images.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Una descripción detallada de la imagen que se desea generar (ej: 'un robot amigable volando sobre una ciudad futurista al atardecer')."
        },
        style: {
          type: "string",
          description: "Estilo artístico de la imagen (ej: 'fotorrealista', 'dibujos animados', 'óleo', 'cyberpunk'). Opcional."
        },
        aspect_ratio: {
          type: "string",
          enum: ["1:1", "16:9", "9:16"],
          description: "Relación de aspecto de la imagen (ej: '1:1' para cuadrado, '16:9' para horizontal, '9:16' para vertical). Por defecto es '1:1'.",
          default: "1:1"
        },
        num_images: {
          type: "number",
          description: "Número de imágenes a generar. Por defecto es 1.",
          default: 1
        }
      },
      required: ["prompt"]
    }
  }
};

// Herramientas de Marketing y Ventas (Generación de Contenido y Estrategia)
export const marketingBuddyTool: Tool = {
  type: "function",
  function: {
    name: "marketingBuddy",
    category: "generation:marketing",
    description: "MARKETING CONSULTANT: Answers any strategic questions about marketing, business plans, and campaign optimization. DOES NOT generate content or texts. Provides analysis and recommendations to improve your results.",
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "La pregunta específica relacionada con marketing (ej: '¿Cómo puedo mejorar mi SEO local?', '¿Cuál es la mejor estrategia para lanzar un nuevo producto?')."
        },
        context: {
          type: "string",
          description: "Contexto adicional sobre tu negocio o situación para una respuesta más precisa. Opcional."
        }
      },
      required: ["question"]
    }
  }
};


export const productPageOptimizerTool: Tool = {
  type: "function",
  function: {
    name: "productPageOptimizer",
    category: "generation:marketing_strategy",
    // ✅ DESCRIPCIÓN REFORZADA: El prepending "REQUIERE UNA URL" es la única condición de activación.
    description: "PRODUCT PAGE OPTIMIZER: Requires a URL of an ALREADY EXISTING web page to analyze and optimize its content. It is only activated if the user provides a URL of a specific web page. It is not used to generate strategies, social media plans, or launch campaigns.",
    parameters: {
      type: "object",
      properties: {
        product_page_url: {
          type: "string",
          description: "La URL de la página de producto a optimizar."
        },
        optimization_focus: {
          type: "string",
          enum: ["conversion", "SEO", "descripcion", "imagenes", "precio"],
          description: "Área de enfoque para la optimización. Por defecto es 'conversion'.",
          default: "conversion"
        }
      },
      required: ["product_page_url"]
    }
  }
};



export const seoAuditorTool: Tool = {
  type: "function",
  function: {
    name: "seoAuditor",
    category: "generation:marketing_strategy",
    description: "Performs a basic SEO audit of your website or specific page, identifying opportunities for improvement.",
    parameters: {
      type: "object",
      properties: {
        website_url: {
          type: "string",
          description: "La URL del sitio web o página específica a auditar."
        },
        keywords_to_target: {
          type: "array",
          items: { type: "string" },
          description: "Palabras clave objetivo para la auditoría SEO. Opcional."
        }
      },
      required: ["website_url"]
    }
  }
};



export const brandGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "brandGenerator",
    category: "generation:marketing_strategy",
    description: "Creates a brand name and defines the vision behind it, including slogans and key messages.",
    parameters: {
      type: "object",
      properties: {
        product_service_description: {
          type: "string",
          description: "Una descripción del producto o servicio para el que se generará la marca."
        },
        target_audience: {
          type: "string",
          description: "El público objetivo de la marca."
        },
        desired_vibe: {
          type: "string",
          description: "La sensación o el estilo deseado para la marca (ej: 'moderno y tecnológico', 'eco-amigable y natural', 'lujoso y exclusivo')."
        }
      },
      required: ["product_service_description", "target_audience"]
    }
  }
};


export const marketingStrategyGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "marketingStrategyGenerator",
    category: "generation:marketing_strategy",
    description: "MARKETING PLAN FACTORY: Its sole function is to create a marketing strategy, a launch plan, or a growth campaign from scratch. It is activated with prompts that request the generation of a plan and its tactics. Generate the full text of the strategy and place it in the 'generatedStrategy' field. Do not use it to analyze existing websites or URLs.",
    parameters: {
      type: "object",
      properties: {
        strategyType: {
          type: "string",
          description: "El tipo de estrategia de marketing a generar, como 'Marketing General', 'Estrategia de Newsletter' o 'Estrategia de Redes Sociales'."
        },
        business: {
          type: "string",
          description: "El nombre del negocio o producto para el que se crea la estrategia."
        },
        objective: {
          type: "string",
          description: "El objetivo principal de la estrategia (por ejemplo, 'aumentar ventas', 'generar leads', 'mejorar la marca')."
        },
        targetAudience: {
          type: "string",
          description: "La audiencia objetivo a la que se dirige la estrategia."
        },
        // El campo generatedStrategy ya no es un parámetro, es el resultado.
        // Se puede dejar su definición para documentación, pero ya no es 'required'.
      },
      required: ["strategyType", "business", "objective", "targetAudience"] // ✅ 'generatedStrategy' ha sido eliminado de los requeridos
    }
  }
};


export const campaignEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "campaignEmailGenerator",
    category: "generation:marketing_email",
    description: "CONTENT GENERATOR: Creates persuasive emails for marketing campaigns. Its sole function is to write texts for emails. It DOES NOT answer strategy or planning questions.",
    parameters: {
      type: "object",
      properties: {
        campaign_goal: {
          type: "string",
          description: "El objetivo de la campaña (ej: 'aumentar ventas', 'promocionar evento', 'generar leads')."
        },
        offer_details: {
          type: "string",
          description: "Detalles específicos de la oferta o promoción de la campaña."
        },
        target_segment: {
          type: "string",
          description: "El segmento de audiencia al que se dirige la campaña (ej: 'nuevos clientes', 'clientes existentes', 'interesados en producto X')."
        },
        num_emails: {
          type: "number",
          description: "Número de correos deseados en la secuencia de la campaña. Por defecto es 1.",
          default: 1
        }
      },
      required: ["campaign_goal", "offer_details", "target_segment"]
    }
  }
};

export const contentEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "contentEmailGenerator",
    category: "generation:marketing_email",
    description: "Generates educational or informative emails for your subscribers, providing value and maintaining engagement.",
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: "El tema del contenido del correo (ej: 'beneficios de X', 'tutorial de Y')."
        },
        key_learnings: {
          type: "array",
          items: { type: "string" },
          description: "Puntos clave o aprendizajes que los suscriptores deben llevarse del correo."
        },
        call_to_action: {
          type: "string",
          description: "Una acción opcional que se sugiere al lector después de consumir el contenido (ej: 'visitar blog', 'descargar eBook')."
        }
      },
      required: ["topic", "key_learnings"]
    }
  }
};

export const welcomeFlowEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "welcomeFlowEmailGenerator",
    category: "generation:marketing_email",
    description: "Creates a series of engaging and effective welcome emails for new subscribers or customers.",
    parameters: {
      type: "object",
      properties: {
        company_name: {
          type: "string",
          description: "El nombre de tu empresa o marca."
        },
        product_service_overview: {
          type: "string",
          description: "Una breve descripción de lo que ofrece tu empresa/producto/servicio."
        },
        num_emails_in_flow: {
          type: "number",
          description: "Número deseado de correos en la secuencia de bienvenida. Por defecto es 3.",
          default: 3
        },
        main_goal: {
          type: "string",
          enum: ["educar", "enganchar", "vender", "onboarding"],
          description: "El objetivo principal del flujo de bienvenida. Por defecto es 'educar'.",
          default: "educar"
        }
      },
      required: ["company_name", "product_service_overview"]
    }
  }
};

export const postPurchaseFlowEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "postPurchaseFlowEmailGenerator",
    category: "generation:marketing_email",
    
    // ✅ Endurecimiento semántico de la descripción
    description: "POST-PURCHASE FLOW: Designed for automated emails sent AFTER A SALE. Ideal for thanking the customer for the purchase, requesting a review, offering complementary products (cross-sell), or providing support information about a specific product.",
    
    parameters: {
      type: "object",
      properties: {
        product_purchased: {
          type: "string",
          description: "El nombre del producto que el cliente ha comprado."
        },
        flow_goal: {
          type: "string",
          enum: ["fidelizar", "pedir_resena", "upsell_cross_sell", "soporte"],
          description: "El objetivo principal del flujo post-compra. Por defecto es 'fidelizar'.",
          default: "fidelizar"
        },
        num_emails_in_flow: {
          type: "number",
          description: "Número deseado de correos en la secuencia post-compra. Por defecto es 2.",
          default: 2
        }
      },
      required: ["product_purchased"]
    }
  }
};

export const abandonedCartEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "abandonedCartEmailGenerator",
    category: "generation:marketing_email",
    description: "Creates effective re-engagement emails for abandoned shopping carts, encouraging the customer to complete the purchase.",
    parameters: {
      type: "object",
      properties: {
        product_name: {
          type: "string",
          description: "El nombre del producto que se dejó en el carrito."
        },
        discount_offer: {
          type: "string",
          description: "Detalles de un descuento o incentivo para el correo de carrito abandonado. Opcional."
        },
        urgency_factor: {
          type: "boolean",
          description: "Indica si se debe añadir un factor de urgencia (ej: 'oferta por tiempo limitado'). Por defecto es falso.",
          default: false
        }
      },
      required: ["product_name"]
    }
  }
};



export const socialMediaPostWriterTool: Tool = {
  type: "function",
  function: {
    name: "socialMediaPostModal",
    category: "generation:social_media",
    description: "Generates content for a social media post, including the text, the platform, a link, and the content type. Use this tool to create generic posts for Facebook, Instagram, LinkedIn, X, etc., which the user can then review in a confirmation window",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "El texto principal de la publicación o el cuerpo del anuncio."
        },
        platform: {
          type: "string",
          enum: ["Facebook", "Instagram", "LinkedIn", "X", "TikTok", "YouTube"],
          description: "La plataforma de red social objetivo. Elige la más relevante según el prompt del usuario."
        },
        media_url: {
          type: "string",
          description: "Una URL de imagen o video si se menciona. Opcional."
        },
        post_type: {
          type: "string",
          enum: ["anuncio", "post", "historia", "reel", "guion"],
          description: "El tipo de contenido a publicar, si se puede determinar."
        }
      },
      required: ["text", "platform"]
    }
  }
};


export const xPostGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "xPostGenerator",
    category: "generation:social_media", // Categoría ya unificada
    description: "TEXT FOR X (TWITTER): Its sole function is to create short, text-based posts, ideal for announcing news, sharing links, or interacting with hashtags. DO NOT USE for visual content on Instagram or long Facebook posts.",
    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          description: "La plataforma de red social. Por defecto es 'X'.",
          default: "X"
        },
        text: {
          type: "string",
          description: "El texto principal de la publicación, incluyendo emojis y hashtags."
        },
        mediaUrl: {
          type: "string",
          // ✅ DESCRIPCIÓN MEJORADA: Le decimos explícitamente al LLM que extraiga la URL.
          description: "Si el prompt del usuario incluye una URL o un enlace, extráelo y colócalo aquí. Opcional."
        },
        postType: {
          type: "string",
          description: "El tipo de contenido. Por defecto es 'Tweet'.",
          default: "Tweet"
        }
      },
      required: ["platform", "text"]
    }
  }
};


export const socialMediaStrategyTool: Tool = {
  type: "function",
  function: {
    name: "socialMediaStrategy",
    // ✅ CATEGORÍA RE-ALINEADA
    category: "generation:social_media",
    // ✅ DESCRIPCIÓN ENDURECIDA: Se centra en la planificación y la exclusión de posts individuales.
    description: "SOCIAL MEDIA PLANNING AND STRATEGY TOOL: Creates a strategic content calendar and a complete posting plan for various platforms. Its function is to generate a content outline, not to write the text for individual posts. Use this tool for prompts requesting 'strategy,' 'content calendar,' or 'social media plan.' DO NOT use it to analyze a website URL.",
    parameters: {
      type: "object",
      properties: {
        platforms: {
          type: "array",
          items: { type: "string", enum: ["Facebook", "Instagram", "LinkedIn", "X", "TikTok", "YouTube"] },
          description: "Lista de plataformas de redes sociales a incluir en la estrategia."
        },
        content_pillars: {
          type: "array",
          items: { type: "string" },
          description: "Temas o pilares de contenido principales (ej: 'educativo', 'entretenimiento', 'promocional', 'detrás de cámaras')."
        },
        frequency_per_platform: {
          type: "string",
          description: "Frecuencia de publicación deseada por plataforma (ej: '3 veces por semana en Instagram', 'diario en X')."
        },
        target_audience: {
          type: "string",
          description: "Descripción del público objetivo."
        }
      },
      required: ["platforms", "content_pillars", "frequency_per_platform"]
    }
  }
};



export const viralTrendFinderTool: Tool = {
  type: "function",
  function: {
    name: "viralTrendFinder",
    // 1. Realineación Categórica: La movemos a la categoría donde el router se equivoca.
    category: "generation:social_media", 
    
    // 2. Endurecimiento Semántico: Descripción hiper-específica y reforzada.
    description: "SOCIAL SEARCH TOOL: Finds the main trends, videos, audios, or viral topics. It is activated specifically with phrases like 'find viral trends on TikTok,' 'what is viral in Spain,' or 'find me the trends from the last week.' Its sole function is to search for and list trends. It DOES NOT create posts. It DOES NOT publish content. It DOES NOT interact with Instagram to create",
    
    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          description: "La plataforma de red social específica para la búsqueda (ej: 'TikTok', 'Instagram', 'X', 'YouTube').",
          enum: ["general", "TikTok", "Instagram", "X", "YouTube"],
        },
        // Se añade 'location' para mejorar la precisión de la búsqueda
        location: {
            type: "string",
            description: "La ubicación geográfica para la búsqueda de tendencias (ej: 'España', 'México', 'Global'). Opcional."
        },
        // Se añade 'time_period' para mejorar la precisión
        time_period: {
            type: "string",
            description: "El período de tiempo para la búsqueda (ej: 'última semana', 'últimas 24 horas', 'este mes'). Opcional."
        },
        limit: {
          type: "number",
          description: "El número máximo de tendencias a devolver. Por defecto es 5.",
          default: 5,
        }
      },
      // Hacemos 'platform' requerido para evitar ambigüedad
      required: ["platform"] 
    }
  }
};

export const blogPostWriterTool: Tool = {
  type: "function",
  function: {
    name: "blogPostWriter",
    category: "generation:text",
    // ✅ DESCRIPCIÓN CORREGIDA: Le decimos a la IA exactamente qué hacer.
     description: "Generates the COMPLETE text for a blog article. Based on the user's prompt (topic, tone, advice), draft the entire article and place it in the 'generatedContent' parameter. The 'topic' should be the title of the article. It is NOT for creating formal documents, contracts, or legal texts.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          description: "El tipo de contenido. Para esta herramienta, por defecto es 'Artículo de Blog'.",
          default: "Artículo de Blog" // Lo fijamos para que no haya dudas.
        },
        topic: {
          type: "string",
          description: "El TÍTULO del artículo del blog, extraído de la petición del usuario."
        },
        // ✅ PARÁMETRO CLAVE AÑADIDO: Aquí es donde irá el cuerpo del blog.
        generatedContent: {
          type: "string",
          description: "El CUERPO completo del artículo del blog, redactado de forma convincente a partir del tema, tono y detalles proporcionados por el usuario."
        },
        keywords: {
          type: "string",
          description: "Palabras clave principales para el contenido del blog, si se mencionan. Opcional."
        },
        tone: {
          type: "string",
          description: "El tono deseado para el artículo (ej: 'cercano y amigable', 'profesional'). Opcional."
        }
        // Eliminamos 'details' y 'length' para simplificar y enfocarnos en el contenido.
        // El LLM es bueno gestionando la longitud a partir del contexto.
      },
      // Hacemos requeridos los campos que el modal necesita para tener sentido.
      required: ["topic", "generatedContent"]
    }
  }
};

export const seoBlogWriterTool: Tool = {
  type: "function",
  function: {
    name: "seoBlogWriter",
    category: "generation:text",
    description: "SEO BLOG WRITER: Writes a blog article optimized for search engine positioning. It is activated when requesting content with keywords, SEO strategy, or positioning on Google. DO NOT USE for product descriptions, emails, or promotional content.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Artículo de Blog (SEO)"],
          description: "El tipo de contenido a generar. Debe ser 'Artículo de Blog (SEO)'."
        },
        topic: {
          type: "string",
          description: "El tema principal del artículo SEO. Este tema se usará como el título del blog."
        },
        main_keyword: {
          type: "string",
          description: "La palabra clave principal para el contenido del blog. Obligatoria para SEO."
        },
        topic_context: {
          type: "string",
          description: "Información adicional para el contexto del tema del blog y la audiencia objetivo."
        },
        length: {
          type: "string",
          enum: ["medio", "largo"],
          description: "Longitud deseada del artículo (ej: 'medio' para ~1000 palabras, 'largo' para ~1500+). Por defecto es 'medio'."
        },
        keywords: {
          type: "string",
          description: "Palabras clave secundarias o adicionales a incluir en el artículo, separadas por comas."
        }
      },
      required: ["topic", "main_keyword", "topic_context"]
    }
  }
};

export const youtubeScriptWriterTool: Tool = {
  type: "function",
  function: {
    name: "youtubeScriptWriter",
    category: "generation:script",
    description: "Generates the COMPLETE script for a YouTube video. It is activated with prompts requesting 'video script', 'script for my YouTube channel', or 'tutorial script'. It is NOT for sales calls, telemarketing, or telephone prospecting.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Guion de YouTube"],
          description: "El tipo de contenido a generar. Debe ser 'Guion de YouTube'."
        },
        topic: {
          type: "string",
          description: "El tema principal del video de YouTube."
        },
        generatedContent: {
          type: "string",
          description: "El guion completo del video, incluyendo introducción, puntos clave y conclusión, redactado como un texto unificado para ser insertado en el modal."
        },
        length: {
          type: "string",
          description: "Duración estimada del video (ej: '5 minutos', '10-15 minutos'). Opcional."
        },
        keywords: {
          type: "string",
          description: "Palabras clave relevantes para el video (ej: 'marketing digital', 'emprendedores', 'plan de negocios'). Opcional."
        },
        tone: {
          type: "string",
          enum: ["educativo", "entretenido", "inspirador", "informativo"],
          description: "El tono del guion. Por defecto es 'educativo'."
        },
        details: {
          type: "string",
          description: "Detalles adicionales, como el público objetivo, el objetivo del video (ej: educar, promocionar) y la llamada a la acción."
        }
      },
      // ✅ Se ha eliminado 'details' de la lista de requeridos.
      required: ["contentType", "topic", "generatedContent"]
    }
  }
};


export const productDescriptionWriterTool: Tool = {
  type: "function",
  function: {
    name: "productDescriptionWriter",
    category: "generation:marketing_text",
    description: "PRODUCT DESCRIPTION WRITER: Creates persuasive and detailed product descriptions for e-commerce. It is only activated when the prompt mentions a 'product,' a 'brand,' or an 'item description.' It is NOT for rewriting texts, generating blog articles, or any other type of long content.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Descripción de Producto"],
          description: "El tipo de contenido a generar. Debe ser 'Descripción de Producto'."
        },
        topic: {
          type: "string",
          description: "El nombre completo o la marca del producto para la descripción. Ejemplo: 'Zapatillas deportivas con suela de gel'."
        },
        tone: {
          type: "string",
          enum: ["entusiasta", "informativo", "lujoso", "amigable"],
          description: "El tono deseado para la descripción. Por defecto es 'informativo'."
        },
        details: {
          type: "string",
          description: "Una lista de características clave y beneficios para el cliente. Deben estar separadas por comas o saltos de línea. Ejemplo: 'suela de gel, ligeras, gran retorno de energía, ideales para correr en asfalto'."
        }
      },
      required: ["contentType", "topic", "details"]
    }
  }
};

export const productLauncherTool: Tool = {
  type: "function",
  function: {
    name: "productLauncher",
    category: "generation:marketing_strategy",
    description: "Creates a strategic product launch plan with timelines and key activities.",
    parameters: {
      type: "object",
      properties: {
        product_name: {
          type: "string",
          description: "El nombre del producto a lanzar."
        },
        launch_date: {
          type: "string",
          description: "La fecha objetivo para el lanzamiento del producto (formato YYYY-MM-DD)."
        },
        target_market: {
          type: "string",
          description: "El mercado objetivo para el lanzamiento."
        },
        marketing_channels: {
          type: "array",
          items: { type: "string" },
          description: "Canales de marketing que se planean usar (ej: 'redes sociales', 'email marketing', 'publicidad pagada')."
        }
      },
      required: ["product_name", "launch_date", "target_market", "marketing_channels"]
    }
  }
};


export const targetAudienceAnalyzerTool: Tool = {
  type: "function",
  function: {
    name: "targetAudienceAnalyzer",
    category: "generation:strategy",
    description: "Analyzes the target audience for your product or service, providing insights on demographics, interests, and behaviors.",
    parameters: {
      type: "object",
      properties: {
        product_service_name: {
          type: "string",
          description: "El nombre del producto o servicio cuyo público objetivo se desea analizar."
        },
        current_customer_description: {
          type: "string",
          description: "Una descripción de tus clientes actuales o ideales. Opcional."
        },
        industry_context: {
          type: "string",
          description: "El contexto de la industria para el producto/servicio. Opcional."
        }
      },
      required: ["product_service_name"]
    }
  }
};


export const salesContractGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "salesContractGenerator",
    category: "generation:legal:contract",
    description: "LEGAL DOCUMENT CREATOR. Generates a CONTRACT, AGREEMENT, COVENANT, or FORMAL WRITING of sale. It is activated with prompts containing 'sales contract', 'commercial agreement', 'legal document', 'service covenant', 'draft a contract', or 'formalize an agreement'. Its function is strictly to create binding documents. DO NOT USE for drafts, emails, proposals, blog articles, or simple text. The buyer, seller, item, and price are required",
    parameters: {
      type: "object",
      properties: {
        buyer_name: {
          type: "string",
          description: "El nombre completo o razón social de la parte compradora."
        },
        seller_name: {
          type: "string",
          description: "El nombre completo o razón social de la parte vendedora."
        },
        item_description: {
          type: "string",
          description: "Una descripción detallada y específica del producto, servicio o alcance del trabajo que se vende."
        },
        sale_price: {
          type: "number",
          description: "El monto total de la venta en formato numérico (ej: 4500.50)."
        },
        payment_terms: {
          type: "string",
          description: "Las condiciones explícitas de pago (ej: '50% por adelantado, 50% a la entrega', 'Pago neto a 30 días')."
        },
        delivery_details: {
          type: "string",
          description: "Detalles opcionales sobre la entrega del producto o la prestación del servicio."
        }
      },
      required: ["buyer_name", "seller_name", "item_description", "sale_price", "payment_terms"]
    }
  }
};

export const internetSearchTool: Tool = {
  type: "function",
  function: {
    name: "internetSearchTool",
    category: "utility:search",
    description: "Web search** for obtaining/finding external information, in real-time, current data, instructions... that require a web search. Prioritize THIS tool over any other for factual or current affairs queries.", // OPTIMIZACIÓN 2: Descripción con alta prioridad",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "La frase o término de búsqueda que se va a utilizar para la consulta en Internet. Debe ser una pregunta o un tema claro y conciso."
        }
      },
      required: ["query"]
    }
  }
};


// Herramientas Financieras y de Cálculo
export const marginCalculatorTool: Tool = {
  type: "function",
  function: {
    name: "marginCalculator",
    category: "calculation:finance",
    description: "Profit Margin Calculator: calculates the profitability of a single product based on its selling price and acquisition cost. It is activated by questions about 'margins', 'product profitability', or 'profit calculation'. It is NOT for generating financial reports for an entire company.",
    parameters: {
      type: "object",
      properties: {
        cost_price: {
          type: "number",
          description: "El costo de adquisición o producción del producto."
        },
        selling_price: {
          type: "number",
          description: "El precio de venta del producto."
        }
      },
      required: ["cost_price", "selling_price"]
    }
  }
};

export const profitLossCalculatorTool: Tool = {
  type: "function",
  function: {
    name: "profitLossCalculator",
    category: "calculation:finance",
    description: "Calculates profit and loss with detailed insights, based on revenue and expenses.",
    parameters: {
      type: "object",
      properties: {
        total_revenue: {
          type: "number",
          description: "Los ingresos totales generados en un período."
        },
        total_expenses: {
          type: "number",
          description: "Los gastos totales incurridos en el mismo período."
        },
        period_description: {
          type: "string",
          description: "Descripción del período para el cálculo (ej: 'mes de julio', 'último trimestre fiscal'). Opcional."
        }
      },
      required: ["total_revenue", "total_expenses"]
    }
  }
};

export const roiCalculatorTool: Tool = {
  type: "function",
  function: {
    name: "roiCalculator",
    category: "calculation:finance",
    description: "Calculates the return on investment (ROI) of your projects or campaigns based on financial data.",
    parameters: {
      type: "object",
      properties: {
        net_profit: {
          type: "number",
          description: "La ganancia neta del proyecto o inversión."
        },
        cost_of_investment: {
          type: "number",
          description: "El costo total de la inversión o proyecto."
        },
        project_name: {
          type: "string",
          description: "El nombre del proyecto o inversión para el que se calcula el ROI. Opcional."
        }
      },
      required: ["net_profit", "cost_of_investment"]
    }
  }
};

export const salesForecasterTool: Tool = {
  type: "function",
  function: {
    name: "salesForecaster",
    category: "calculation:finance",
    description: "Forecasts future sales based on current trends and historical sales data.",
    parameters: {
      type: "object",
      properties: {
        historical_sales_data: {
          type: "array",
          items: {
            type: "object",
            properties: {
              period: { type: "string", description: "Período (ej: 'Enero 2024')." },
              sales_amount: { type: "number", description: "Monto de ventas para ese período." }
            },
            required: ["period", "sales_amount"]
          },
          description: "Datos históricos de ventas (lista de objetos con 'period' y 'sales_amount')."
        },
        forecast_period: {
          type: "string",
          description: "El período para el que se desea el pronóstico (ej: 'próximo trimestre', 'próximos 6 meses')."
        },
        growth_assumptions: {
          type: "string",
          description: "Suposiciones sobre el crecimiento del mercado o la estacionalidad. Opcional."
        }
      },
      required: ["historical_sales_data", "forecast_period"]
    }
  }
};


export const reelsScriptWriterTool: Tool = { ////✅ 
  type: "function",
  function: {
    name: "reelsScriptWriter",
    category: "generation:social_media",

    // ✅ BLINDAJE SEMÁNTICO: Enfocado en guiones orgánicos para INSTAGRAM REELS.
    description: "EXCLUSIVE SCRIPT FOR INSTAGRAM REELS: Creates scene-by-scene scripts for short Instagram videos. It is only activated with prompts that mention 'Instagram', 'Reel', or 'Instagram script'. DO NOT USE for TikTok.",
    
    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          description: "La plataforma de red social. Para esta herramienta, el valor por defecto es 'Instagram'.",
          default: "Instagram"
        },
        text: {
          type: "string",
          description: "El guion completo para el Reel, generado a partir del tema y la marca proporcionados por el usuario."
        },
        postType: {
          type: "string",
          description: "El tipo de contenido. Para esta herramienta, el valor por defecto es 'Guion de Reel'.",
          default: "Guion de Reel"
        }
      },
      required: ["text"]
    }
  }
};

export const tikTokWriterTool: Tool = {  ////✅ 
  type: "function",
  function: {
    name: "tikTokWriter",
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN ACTUALIZADA: Instrucción clara y directa.
    description: "EXCLUSIVE SCRIPT FOR TIKTOK: Creates detailed scripts for TikTok videos. It is only activated with prompts that mention 'TikTok' or 'script for TikTok'. DO NOT USE for Instagram.",
    
    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          // ✅ AÑADIMOS 'enum' PARA FORZAR EL VALOR
          enum: ["TikTok"],
          description: "La plataforma de red social. Para esta herramienta, el valor debe ser 'TikTok'.",
          default: "TikTok"
        },
        text: {
          type: "string",
          description: "El guion completo o la idea detallada para el video de TikTok, generado a partir de la petición del usuario."
        },
        postType: {
          type: "string",
          description: "El tipo de contenido. Para esta herramienta, el valor por defecto es 'Guion de Video'.",
          default: "Guion de Video"
        }
      },
      // ✅ HACEMOS 'platform' REQUERIDO para que el LLM siempre lo incluya.
      required: ["text", "platform"]
    }
  }
};

// Outlook: 1. Enviar Email  //✅ 
export const sendOutlookEmailTool: Tool = {
    type: "function",
    function: {
        name: "sendOutlookEmail",
        category: "action:outlook",
        description: "Sends an email via the connected Outlook/Microsoft 365 account. It is activated with commands such as 'send an email to...', 'send an Outlook email...', or 'write and send a message to...'. Critical Instruction: If the user does not explicitly provide the complete 'subject' or 'body', the model MUST use its reasoning capability to INFER and GENERATE the subject and the message body. 'to', 'subject', and 'body' are always required.",
        parameters: {
            type: "object",
            properties: {
                to: {
                    type: "string",
                    description: "La dirección de correo electrónico del destinatario principal."
                },
                subject: {
                    type: "string",
                    description: "El título o asunto del correo electrónico. DEBE ser generado por el modelo si el usuario no lo especifica."
                },
                body: {
                    type: "string",
                    description: "El contenido COMPLETO y redactado del mensaje. DEBE ser generado y completado por el modelo si el usuario solo da una idea vaga."
                },
            },
            required: ["to", "subject", "body"],
        },
    }
};

// Outlook: 2. Crear Evento de Calendario  //✅ 
export const createOutlookCalendarEventTool: Tool = {
    type: "function",
    function: {
        name: "createOutlookCalendarEvent",
        category: "action:outlook",
        description: "Creates a new event, meeting, or appointment in your Outlook/Microsoft 365 calendar. Use this tool to schedule meetings or appointments with a title, description, date, start and end time, and attendees.",
        parameters: {
            type: "object",
            properties: {
                subject: {
                    type: "string",
                    description: "El título o resumen del evento (ej: 'Reunión de planificación del Q4')."
                },
                content: {
                    type: "string",
                    description: "Una descripción detallada del evento para el cuerpo de la invitación."
                },
                startDateTime: {
                    type: "string",
                    description: "La fecha y hora de inicio del evento en formato ISO 8601 (ej: '2025-07-20T10:00:00-05:00'). Este campo es obligatorio."
                },
                endDateTime: {
                    type: "string",
                    description: "La fecha y hora de fin del evento en formato ISO 8601. Debe ser posterior a startDateTime. Este campo es obligatorio."
                },
                attendees: {
                    type: "array",
                    items: { type: "string" },
                    description: "Lista de direcciones de correo electrónico de los asistentes al evento."
                },
            },
            required: ["subject", "startDateTime", "endDateTime"],
        }
    }
};

// Outlook: 3. Listar Correos Recientes  //✅ 
export const listOutlookEmailsTool: Tool = { 
    type: "function",
    function: {
        name: "listOutlookEmails",
        category: "query:outlook",
        description: "Lists emails from your Outlook inbox. It allows filtering by status ('isRead eq false' for unread) and limiting the quantity. Useful for viewing received emails or for the assistant to quickly analyze the most recent messages.",
        parameters: {
            type: "object",
            properties: {
                filter: { 
                    type: "string", 
                    description: "Filtro OData para correos (ej. 'isRead eq false' o 'importance eq high'). Por defecto, se lista el inbox." 
                },
                top: { 
                    type: "number", 
                    description: "El número máximo de correos a devolver. Por defecto es 5." 
                },
            },
            required: [],
        },
    }
};

// Slack: 1. Conexión Base
export const slackConnectTool: Tool = {
    type: "function",
    function: {
        name: "checkSlackConnection",
        category: "connection:check",
        description: "Checks if the Slack integration is active. Useful for confirming that the @Storely Bot is installed in your workspace and can send messages or access channels.",
        parameters: {
            type: "object",
            properties: {},
            required: []
        }
    }
};

// Slack: 2. Enviar Mensaje (chat:write)  //✅ 
export const sendSlackMessageTool: Tool = {
    type: "function",
    function: {
        name: "sendSlackMessage",
        category: "action:slack",
        description: "SLACK MESSAGE SENDING: Sends a text message to a channel, private group, or direct user. Use this tool to send notifications, alerts, or automatic responses to Slack. Requires the channel/user ID, the Workspace ID, and the message text.",
        parameters: {
            type: "object",
            properties: {
                workspaceId: {
                    type: "string",
                    description: "El ID del Workspace de Slack (Team ID) del destino."
                },
                channel: {
                    type: "string",
                    description: "El ID del canal o el ID del usuario de Slack (ej: C12345678, U98765432) donde se publicará el mensaje."
                },
                text: {
                    type: "string",
                    description: "El contenido COMPLETO y redactado del mensaje a enviar."
                },
                thread_ts: {
                    type: "string",
                    description: "Opcional. El ID del mensaje padre (timestamp) para enviar la respuesta en un hilo."
                }
            },
            required: ["workspaceId", "channel", "text"]
        }
    }
};

// Slack: 3. Obtener Perfil de Usuario (users:read)
export const getSlackUserInfoTool: Tool = {
    type: "function",
    function: {
        name: "getSlackUserInfo",
        category: "query:slack",
        description: "Queries a Slack user's profile by their ID to get context details such as real name, time zone, or email (if permitted). Useful before sending a notification or creating an event.",
        parameters: {
            type: "object",
            properties: {
                workspaceId: {
                    type: "string",
                    description: "El ID del Workspace de Slack."
                },
                userId: {
                    type: "string",
                    description: "El ID único del usuario de Slack (ej: U98765432)."
                }
            },
            required: ["workspaceId", "userId"]
        }
    }
};

// Slack: 4. Obtener Metadatos de Archivo (files:read)
export const getSlackFileInfoTool: Tool = {
    type: "function",
    function: {
        name: "getSlackFileInfo",
        category: "query:slack",
        description: "Retrieves the metadata (name, type, URL) of a specific Slack file by its ID. Useful for the AI to know what type of file was attached before initiating an analysis or saving process to Drive.",
        parameters: {
            type: "object",
            properties: {
                userId: {
                    type: "string",
                    description: "El ID del usuario que instaló la aplicación (necesario para obtener el token de usuario xoxp)."
                },
                fileId: {
                    type: "string",
                    description: "El ID único del archivo de Slack (ej: F12345678)."
                }
            },
            required: ["userId", "fileId"]
        }
    }
};

 //podemos modifcar en el askcore para que  los modales se abran aunque falten parametros
// ✅ Exporta un array con TODAS las herramientas disponibles     // icono izquierda esta en dev, icono derecha estado en prod, tres iconos significa tool optimizada y completa lista para prod en dev y prod
export const allAvailableTools: Tool[] = [
  notionConnectTool,  //✅
  shopifyConnectTool,   //✅
  instagramConnectTool,  //✅
  facebookConnectTool,   //✅
  googleDriveConnectTool,  //✅
  googleCalendarConnectTool,   //✅ 
  gmailConnectTool,   //✅  
  createShopifyProductTool,  //✅
  getShopifySalesSummaryTool,   //✅
  getShopifyOrdersTool, //✅  
  updateShopifyProductStockTool,    //✅
  updateShopifyProductPriceTool,  //✅
  getShopifyProductDetailsTool,  //✅ 
  searchShopifyProductTool, //✅
  sendGmailEmailTool,  //✅
  listGmailEmailsTool,    //✅
  readGmailEmailTool, //✅
  createGmailDraftTool, //✅
  replyToGmailEmailTool, //❌ 
  createGoogleCalendarEventTool, //✅
  uploadGoogleDriveFileTool,   //  ✅  
  listGoogleDriveFilesTool,   //✅
  shareGoogleDriveFileTool, //✅ se necesita id
  createGoogleDriveFolderTool, //✅ 
  getGoogleDriveFileDetailsTool,  //❌ 
  createNotionPageTool,   //✅ falta pulido 
  updateNotionPageTool,    //✅ falta pulido 
  searchNotionTool,   //✅
  getNotionPageContentTool,    //✅   
  createInstagramPostTool,  //✅
  getInstagramPostInsightsTool,  //✅
  createFacebookPagePostTool,  //✅
  getFacebookPageInsightsTool,  //✅
  getFacebookPageDetailsTool, //✅
  listFacebookManagedPagesTool,  //✅ 
  customerChatResponderTool, 
  customerEmailResponderTool,  
  supportReportCreatorTool,
  faqGeneratorTool,  
  productManualGeneratorTool,  
  scheduleCreatorTool,  
  imageGenerationTool,  //  ✅  
  marketingBuddyTool, //❌ ❌
  productPageOptimizerTool,   
  seoAuditorTool, 
  brandGeneratorTool, //❌ ❌
  marketingStrategyGeneratorTool, //❌ ❌ 
  campaignEmailGeneratorTool,  //❌ ❌  
  contentEmailGeneratorTool,    //❌ ❌
  welcomeFlowEmailGeneratorTool,  
  postPurchaseFlowEmailGeneratorTool,   
  abandonedCartEmailGeneratorTool,  
  facebookAdsWriterTool,  
  xPostGeneratorTool, 
  tikTokWriterTool,     //❌ ❌
  reelsScriptWriterTool,   
  socialMediaStrategyTool,   //❌ ❌
  viralTrendFinderTool,   
  blogPostWriterTool,  //❌ ❌
  seoBlogWriterTool,  //❌ ❌
  youtubeScriptWriterTool,  //❌ ❌
  productDescriptionWriterTool, //❌ ❌
  productLauncherTool,  
  targetAudienceAnalyzerTool,  //❌ ❌
  salesContractGeneratorTool,  
  marginCalculatorTool, //❌ ❌
  profitLossCalculatorTool,  
  roiCalculatorTool,   
  salesForecasterTool,  
  internetSearchTool, // ✅
  sendOutlookEmailTool,       // ✅ 
  createOutlookCalendarEventTool, // ✅ 
  listOutlookEmailsTool,      // ✅ 
  slackConnectTool,  // ✅
  sendSlackMessageTool, // ✅
  getSlackUserInfoTool, // ✅
  getSlackFileInfoTool // ✅
];


// Nueva interfaz para la versión resumida de la herramienta
export interface SummarizedTool {
  name: string;
  description: string; // Descripción muy concisa para la selección
}

// ✅ Función para obtener una lista resumida de todas las herramientas
export function getSummarizedTools(): SummarizedTool[] {
  const summarizedTools: SummarizedTool[] = [];
  for (const tool of allAvailableTools) {
    summarizedTools.push({
      name: tool.function.name,
      // Usar la descripción concisa que ya definimos en cada Tool
      description: tool.function.description,
    });
  }
  return summarizedTools;
}

export function getToolNames(): string[] {
    return allAvailableTools.map(tool => tool.function.name);
}