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
    description: "Verifica si la integración con Notion está activa y si el asistente puede interactuar con tus bases de datos o páginas. Usa esta herramienta para diagnosticar problemas de conexión o confirmar acceso a Notion.",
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
    description: "Verifica si la integración con Shopify está activa y si el asistente puede acceder a tu tienda, productos, pedidos o clientes. Útil para confirmar la conexión de Shopify.",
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
    description: "Verifica si la integración con Instagram está activa. Permite al asistente acceder a datos de tu cuenta de Instagram Business o publicaciones. Útil para diagnosticar problemas de conexión a Instagram.",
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
    description: "TEXTO PARA ANUNCIOS DE FACEBOOK: Redacta el texto persuasivo (copy) para un ANUNCIO de pago en Facebook. Se enfoca en titulares, cuerpo y llamadas a la acción para convertir. NO USAR para crear guiones de video, Reels, o contenido orgánico.",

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
    description: "Verifica si la integración con Facebook (páginas, anuncios, etc.) está activa. Usa esta herramienta para confirmar que el asistente puede interactuar con tus activos de Facebook.",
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
    description: "Verifica si la integración con Google Drive está activa. El asistente puede gestionar, subir o listar archivos y carpetas en Google Drive. Útil para comprobar la conexión a Drive.",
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
    description: "Verifica si la integración con Google Calendar está activa. Permite al asistente gestionar eventos, crear citas o añadir recordatorios. Útil para confirmar la conexión al Calendario de Google.",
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
    description: "Verifica si la integración con Gmail está activa. El asistente puede enviar, listar o leer correos electrónicos. Útil para comprobar la conexión a Gmail.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};


// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE SHOPIFY ---

// Shopify: 1. Crear Producto
export const createShopifyProductTool: Tool = {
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
export const getShopifySalesSummaryTool: Tool = {
  type: "function",
  function: {
    name: "getShopifySalesSummary",
    category: "query:shopify",
    description: "Obtiene un **resumen de ventas** de tu tienda Shopify, incluyendo ingresos totales, número de pedidos y valor medio de pedido. Útil para informes rápidos de rendimiento o análisis financiero. Puedes especificar el período: 'hoy', 'ayer', 'últimos 7 días', 'este mes', 'el mes pasado', 'este año', 'el año pasado'.",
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
export const getShopifyOrdersTool: Tool = {
  type: "function",
  function: {
    name: "getShopifyOrders",
    category: "query:shopify",
    description: "Obtiene una **lista de pedidos** de tu tienda Shopify. Puedes filtrar por estado ('open', 'closed', 'cancelled', 'unfulfilled', 'fulfilled') y limitar la cantidad. Útil para la gestión y seguimiento de pedidos.",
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
export const updateShopifyProductStockTool: Tool = {
  type: "function",
  function: {
    name: "updateShopifyProductStock",
    category: "action:shopify",
    description: "HERRAMIENTA DE API PARA SHOPIFY: Su única función es actualizar el nivel de inventario (stock) de un producto ya existente. Usa esta herramienta para cambiar la cantidad disponible de un artículo. Requiere el ID del producto y la nueva cantidad de stock. No la uses para crear productos nuevos.",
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
export const updateShopifyProductPriceTool: Tool = {
  type: "function",
  function: {
    name: "updateShopifyProductPrice",
    category: "action:shopify",
    description: "Actualiza el **precio de venta** de un producto específico en Shopify. Requiere el ID numérico del producto y el nuevo precio. Usa esta herramienta para **cambiar el precio** de un artículo en tu tienda.",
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
export const getShopifyProductDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getShopifyProductDetails",
    category: "query:shopify",
    description: "Obtiene todos los **detalles disponibles de un producto específico** en Shopify. Requiere el ID numérico único del producto. Útil para obtener información detallada sobre un artículo del catálogo de tu tienda.",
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
export const searchShopifyProductTool: Tool = {
  type: "function",
  function: {
    name: "searchShopifyProduct",
    category: "query:shopify",
    description: "Busca productos en tu tienda Shopify por su título o una parte de él. Devuelve una lista de productos que coinciden, incluyendo sus IDs y nombres. Útil cuando necesitas **encontrar un producto por nombre** para luego realizar otra acción (ej: 'actualizar stock de X producto').",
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
export const sendGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "sendGmailEmail",
    category: "action:gmail",

    description: "Herramienta para enviar correos electrónicos a una dirección. Se activa con comandos como 'envía un correo a...', 'manda un email a...', o 'escribe y envía un mensaje a...'. **Instrucción Crítica:** Si el usuario no proporciona explícitamente el 'subject' o el 'body' completo, el modelo DEBE utilizar su capacidad de razonamiento e inteligencia artificial para INFERIR y GENERAR un asunto (subject) apropiado y un cuerpo (body) completo, profesional y coherente con la intención del usuario. Siempre se requieren 'to', 'subject' y 'body'.",
    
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
export const listGmailEmailsTool: Tool = {
  type: "function",
  function: {
    name: "listGmailEmails",
    category: "query:gmail",
    description: "Lista **correos electrónicos** de tu bandeja de entrada o de una búsqueda específica. Permite filtrar por cadena de búsqueda o etiquetas. Útil para **ver emails recibidos**.",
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
export const readGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "readGmailEmail",
    category: "query:gmail",
    description: "Lee el **contenido completo de un correo electrónico** específico. Requiere el ID único del correo. Usa esta herramienta para **abrir o leer un email**.",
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
export const createGmailDraftTool: Tool = {
  type: "function",
  function: {
    name: "createGmailDraft",
    
    // ✅ PASO 1: CATEGORÍA DE ACCIÓN. ESTO ES OBLIGATORIO.
    category: "action:gmail",
    
    // ✅ PASO 2: DESCRIPCIÓN ENFOCADA EN LA ACCIÓN, LA API Y LA INTERFAZ DE USUARIO.
    description: "ACCIÓN DE GMAIL: Crea y guarda un borrador de correo directamente en la aplicación Gmail. Esta es la herramienta principal para cualquier orden que implique una acción de 'guardar borrador', 'crear borrador' o 'enviar un borrador'. A diferencia de un simple generador de texto, esta herramienta interactúa con la API de Gmail y abre el modal específico 'GmailDraftModal' para confirmación del usuario.",
    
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
export const replyToGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "replyToGmailEmail",
    category: "action:gmail",
    description: "Responde a un **correo electrónico existente**. Permite responder a todos los destinatarios originales. Usa esta herramienta para **contestar un email**.",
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
export const createGoogleCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "createGoogleCalendarEvent",
    category: "action:calendar",
    description: "Crea un **nuevo evento o recordatorio** en tu calendario principal de Google. Usa esta herramienta para **agendar reuniones**, **citas** o **añadir avisos y recordatorios** con título, fecha, hora, descripción y asistentes.",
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
export const uploadGoogleDriveFileTool: Tool = {
  type: "function",
  function: {
    name: "uploadGoogleDriveFile",
    category: "action:drive",
    description: "Sube un **archivo (documento o imagen)** a tu Google Drive. Usa esta herramienta para **guardar documentos** o **subir imágenes** a tu Drive. Requiere el nombre del archivo y su tipo MIME. **El contenido del archivo se gestiona automáticamente desde los adjuntos del usuario.**",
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

export const listGoogleDriveFilesTool: Tool = {
  type: "function",
  function: {
    name: "listGoogleDriveFiles",
    category: "query:drive",
    description: "Lista **archivos y carpetas** en tu Google Drive. Puedes buscar por consulta, tipo (documento, imagen, carpeta) o en una carpeta específica. Útil para **encontrar documentos**, **ver contenido de carpetas** o **buscar archivos**.",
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
export const shareGoogleDriveFileTool: Tool = {
  type: "function",
  function: {
    name: "shareGoogleDriveFile",
    category: "action:drive",
    description: "Comparte un **archivo o carpeta** en Google Drive con una persona, otorgándole permisos (lector, editor, comentador). Usa esta herramienta para **dar acceso a un documento** o **compartir una carpeta**.",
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
export const createGoogleDriveFolderTool: Tool = {
  type: "function",
  function: {
    name: "createGoogleDriveFolder",
    category: "action:drive",
    description: "Crea una **nueva carpeta** en Google Drive. Puedes especificar una carpeta padre. Útil para **organizar archivos** o **crear directorios**.",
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
    category: "query:drive, analysis:content", // Se añade la categoría de análisis
    description: "Obtiene los detalles (incluyendo el enlace) y **descarga el contenido del archivo para un análisis exhaustivo**. Usa esta herramienta para **resumir, desglosar o extraer los puntos clave** de un documento o carpeta específica. **CRÍTICO:** Solo debe usarse cuando el usuario pida entender o analizar el contenido, no solo ver la fecha de creación.",
    parameters: {
      type: "object",
      properties: {
        file_id: {
          type: "string",
          description: "El ID del archivo o carpeta de Google Drive."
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
        description: "HERRAMIENTA DE PRODUCTIVIDAD PARA NOTION: Usa la API de Notion para crear una nueva página. Esta herramienta es específica y exclusiva para la plataforma Notion. Se activa con frases como 'crea una página en Notion', 'añade una nota en Notion' o 'escribe en mi Notion'.",
        parameters: {
            type: "object",
            properties: {
                title: {
                    type: "string",
                    description: "El título de la nueva página de Notion."
                },
                content: {
                    type: "array", // 🎯 CLAVE DE LA SOLUCIÓN: Generar contenido como una lista de bloques
                    description: "El contenido inicial de la página generado como una **LISTA DE PÁRRAFOS O BLOQUES** (strings). **DEBES usar sintaxis MARKDOWN** (ej: `# Título`, `1. Lista ordenada`, `* Viñeta`, `**Negrita**`) en cada string para estructurar la página de forma profesional. Cada elemento del array debe ser un bloque separado de Notion.",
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
    description: "Actualiza el **contenido o las propiedades de una página existente** en Notion. Requiere el ID de la página y los datos a modificar. Usa esta herramienta para **editar una página** o **cambiar información** en Notion.",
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
    description: "Busca **contenido existente** (páginas o bases de datos) en Notion por título o palabra clave. Útil para **encontrar información** o **verificar si un documento ya existe** en Notion.",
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
    description: "Obtiene el **contenido de una página específica** de Notion como texto plano o Markdown. Útil para **leer notas**, **documentos** o **descripciones** de Notion.",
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
    description: "CREADOR DE POSTS DE INSTAGRAM: Su única función es **CREAR** y **PUBLICAR** un post nuevo de imagen o video en Instagram. Se activa con órdenes directas como 'publica esta foto', 'crea un post para Instagram' o 'haz una publicación'. NO es para responder a comentarios o mensajes existentes.",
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
    description: "Obtiene **métricas y estadísticas de rendimiento** para un post específico de Instagram (ej: likes, comentarios, alcance, impresiones). Requiere el ID del post y el ID de la página de Facebook asociada. Útil para **analizar el rendimiento de publicaciones de Instagram**.",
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
    description: "ACCIÓN PARA PÁGINA DE FACEBOOK: Publica un post de texto, imagen o video directamente en una página de Facebook. Se activa con frases como 'crea un post en facebook'. Abre el modal 'FacebookPagePostModal'. NO USAR para X/Twitter o Instagram.",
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
    description: "ANALIZADOR DE METRICAS DE FACEBOOK: Su única función es **OBTENER** y **ANALIZAR** datos de rendimiento de una página de Facebook, como el **número de seguidores** o el **alcance de las publicaciones**. Se activa con prompts que pregunten por 'rendimiento', 'métricas', 'estadísticas' o 'datos de Facebook'. NO crea, ni publica, ni genera contenido.",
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
    description: "Obtiene **detalles básicos de una página de Facebook** que gestionas (ej: nombre, categoría, URL). Requiere el ID de la página. Útil para **ver información de tu página de Facebook**.",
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
    description: "Lista todas las **páginas de Facebook que puedes gestionar** con tu cuenta conectada. Útil para **obtener los IDs de página** antes de realizar otras acciones (ej: publicar un post).",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA LINKEDIN ---

// LinkedIn: 1. Publicar Post (en perfil o página)
export const createLinkedInPostTool: Tool = {
  type: "function",
  function: {
    name: "createLinkedInPost",
    
    // ✅ 1. CAMBIO CLAVE: La movemos a la categoría donde están las otras herramientas sociales.
    category: "generation:social_media",
    
    // ✅ 2. DESCRIPCIÓN HIPERESPECÍFICA: La blindamos para que se active solo con "LinkedIn".
    description: "ACCIÓN PARA LINKEDIN: Publica un post profesional de texto, imagen o video directamente en un perfil o página de LinkedIn. Es la herramienta específica para la plataforma LinkedIn. Se activa con frases como 'crea un post en linkedin' o 'publica en mi perfil de linkedin'. Abre el modal 'LinkedInPostModal'. NO usar para Instagram o Facebook.",

    parameters: {
      type: "object",
      properties: {
        text_content: { type: "string", description: "El texto principal del post. Requerido para posts de solo texto." },
        visibility: { type: "string", enum: ["PUBLIC", "CONNECTIONS"], description: "La visibilidad del post. 'PUBLIC' para todos, 'CONNECTIONS' para tus conexiones. Por defecto es 'PUBLIC'." },
        target_urn: {
          type: "string",
          description: "El URN (ID) de la organización o perfil personal donde se publicará el post (ej: 'urn:li:organization:12345'). Si no lo conoces, usa otra herramienta para obtenerlo o pregunta al usuario."
        },
        //... el resto de los parámetros se mantienen igual
      },
      required: ["text_content", "visibility"]
    }
  }
};

// LinkedIn: 2. Obtener Perfil Personal
export const getLinkedInPersonalProfileTool: Tool = {
  type: "function",
  function: {
    name: "getLinkedInPersonalProfile",
    category: "query:linkedin",
    description: "Obtiene **información básica de tu perfil personal de LinkedIn** (ej: ID, nombre, apellido, foto de perfil). Útil para **ver tu perfil de LinkedIn** o conseguir tu URN para publicaciones.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

// LinkedIn: 3. Obtener Detalles de Página de Empresa
export const getLinkedInOrganizationDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getLinkedInOrganizationDetails",
    category: "query:linkedin",
    description: "Obtiene **detalles de una página de empresa específica de LinkedIn** (ej: nombre, URL, número de seguidores, ID de la organización). Requiere el ID de la organización (URN). Útil para **ver información de páginas de LinkedIn**.",
    parameters: {
      type: "object",
      properties: {
        organization_urn: {
          type: "string",
          description: "El URN único de la página de empresa de LinkedIn (ej: 'urn:li:organization:12345'). Se puede obtener con listLinkedInManagedOrganizations."
        }
      },
      required: ["organization_urn"]
    }
  }
};

// LinkedIn: 4. Listar Páginas de Empresa Gestionadas
export const listLinkedInManagedOrganizationsTool: Tool = {
  type: "function",
  function: {
    name: "listLinkedInManagedOrganizations",
    category: "query:linkedin",
    description: "Lista las **páginas de empresa de LinkedIn que puedes gestionar** con tu cuenta. Útil para **obtener los URNs de las organizaciones** para publicaciones o detalles.",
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
    
    description: "RESPUESTA RÁPIDA PARA CHAT DE SOPORTE: NO crea manuales de producto. NO genera guías de usuario ni documentación larga. Su única función es redactar respuestas cortas y personalizadas para conversaciones de chat en tiempo real.",
    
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
    description: "Responde eficientemente a correos de clientes existentes. Usar esta herramienta para generar una respuesta a un email que ya has recibido. No usar para crear un correo o borrador nuevo desde cero.",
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
    description: "Genera un informe detallado de soporte basado en feedback de clientes.",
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
    description: "GENERADOR DE PREGUNTAS FRECUENTES (FAQ): Crea un documento estructurado de preguntas y respuestas cortas. Su única función es generar una lista completa de preguntas con sus respuestas para un producto o servicio. NO USAR para generar guiones de video, artículos, entradas de blog o cualquier tipo de contenido largo. Se activa con prompts que piden 'preguntas frecuentes' o 'FAQ' sobre un tema.",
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
    description: "CREADOR DE DOCUMENTOS Y GUÍAS: Su única función es **crear contenido técnico y estructurado** como un 'manual de usuario', 'guía de inicio rápido' o 'documento de soporte'. Se activa con prompts que solicitan **información detallada, instrucciones o un documento completo** sobre un producto o tema específico. NO se usa para generar respuestas cortas ni para responder a comentarios.",
    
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
    description: "GENERADOR DE HORARIOS Y AGENDAS: Su función es crear un plan de actividades o un horario detallado con base en tareas y fechas. Se activa con prompts que pidan 'crear un horario', 'planificar mi semana', o 'organizar mi agenda'. NO se usa para resumir contenido de texto ya existente, como transcripciones de reuniones.",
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


export const imageGenerationTool: Tool = {
  type: "function",
  function: {
    name: "imageGeneration",
    category: "generation:image",
    description: "Genera una imagen completamente nueva a partir de una descripción de texto. Usa esta herramienta para crear contenido visual desde cero, ideal para publicaciones en redes sociales o marketing. No uses esta herramienta para editar imágenes existentes.",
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
    description: "CONSULTOR DE MARKETING: Responde cualquier pregunta estratégica sobre marketing, planes de negocio y optimización de campañas. NO genera contenido ni textos. Proporciona análisis y recomendaciones para mejorar tus resultados.",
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
    description: "OPTIMIZADOR DE PÁGINAS DE PRODUCTO: Requiere una **URL** de una página web **YA EXISTENTE** para analizar y optimizar su contenido. Se activa solamente si el usuario proporciona una URL de una página web específica. No se usa para generar estrategias, planes de redes sociales, o campañas de lanzamiento.",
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
    description: "Realiza una auditoría SEO básica de tu sitio web o página específica, identificando oportunidades de mejora.",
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
    description: "Crea un nombre de marca y define la visión tras ella, incluyendo eslóganes y mensajes clave.",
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
    description: "FÁBRICA DE PLANES DE MARKETING: Su única función es crear desde cero una estrategia de marketing, un plan de lanzamiento o una campaña de crecimiento. Se activa con prompts que pidan la generación de un plan y sus tácticas. Genera el texto completo de la estrategia y colócalo en el campo 'generatedStrategy'. No la uses para analizar páginas web o URLs existentes.",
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
    description: "GENERADOR DE CONTENIDO: Crea correos electrónicos persuasivos para campañas de marketing. Su única función es escribir textos para emails. NO responde a preguntas de estrategia o planificación.",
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
    description: "Genera correos educativos o informativos para tus suscriptores, proporcionando valor y manteniendo el engagement.",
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
    description: "Crea una serie de correos de bienvenida atractivos y efectivos para nuevos suscriptores o clientes.",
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
    description: "FLUJO POST-COMPRA: Diseñado para correos automáticos que se envían DESPUÉS DE UNA VENTA. Ideal para agradecer la compra, pedir una reseña, ofrecer productos complementarios (cross-sell), o proporcionar información de soporte sobre un producto específico.",
    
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
    description: "Crea correos de reenganche efectivos para carritos de compra abandonados, incentivando al cliente a completar la compra.",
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
    description: "Genera el contenido para una publicación en redes sociales, incluyendo el texto, la plataforma, un enlace, y el tipo de contenido. Usa esta herramienta para crear posts genéricos para Facebook, Instagram, LinkedIn, X, etc., que luego el usuario puede revisar en una ventana de confirmación.",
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
    description: "TEXTO PARA X (TWITTER): Su única función es crear publicaciones cortas basadas en texto, ideales para anunciar noticias, compartir enlaces o interactuar con hashtags. NO USAR para contenido visual de Instagram o posts largos de Facebook.",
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
    description: "HERRAMIENTA DE PLANIFICACIÓN Y ESTRATEGIA DE REDES SOCIALES: Crea un **calendario de contenido estratégico** y un plan de publicaciones completo para varias plataformas. Su función es **generar un esquema de contenido**, no escribir el texto de posts individuales. Usa esta herramienta para prompts que pidan 'estrategia', 'calendario de contenido' o 'plan de redes sociales'. **NO** la uses para analizar una URL de un sitio web.",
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
    description: "HERRAMIENTA DE BÚSQUEDA SOCIAL: Encuentra las principales tendencias, videos, audios o temas virales. Se activa específicamente con frases como 'encuentra tendencias virales en TikTok', 'qué es viral en España', o 'búscame las tendencias de la última semana'. Su única función es buscar y listar tendencias. NO crea posts. NO publica contenido. NO interactúa con Instagram para crear.",
    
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
     description: "Genera el texto COMPLETO para un artículo de blog. Basándote en el prompt del usuario (tema, tono, consejos), redacta el artículo entero y colócalo en el parámetro 'generatedContent'. El 'topic' debe ser el título del artículo. NO es para crear documentos formales, contratos o textos legales.",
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
    description: "ESCRITOR DE BLOGS SEO: Escribe un artículo de blog optimizado para posicionamiento en motores de búsqueda. Se activa al solicitar un contenido con palabras clave, estrategia SEO o posicionamiento en Google. NO USAR para descripciones de productos, correos electrónicos o contenido promocional.",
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
    description: "Genera el guion COMPLETO para un **video de YouTube**. Se activa con prompts que pidan 'guion de video', 'script para mi canal de YouTube' o 'guion para tutorial'. NO es para llamadas de venta, telemarketing o prospección telefónica.",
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
    description: "ESCRITOR DE DESCRIPCIONES DE PRODUCTO: Crea descripciones de producto persuasivas y detalladas para comercio electrónico. Se activa solo cuando el prompt menciona un 'producto', una 'marca', o una 'descripción de artículo'. **NO** es para reescribir textos, generar artículos de blog, o cualquier otro tipo de contenido largo.",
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
    description: "Crea un plan estratégico de lanzamiento de producto con cronogramas y actividades clave.",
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
    description: "Analiza el público objetivo de tu producto o servicio, proporcionando insights sobre demografía, intereses y comportamientos.",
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
    description: "CREADOR DE DOCUMENTOS LEGALES. Genera un **CONTRATO**, **ACUERDO**, **PACTO** o **ESCRITO FORMAL** de venta. Se activa con prompts que contengan 'contrato de ventas', 'acuerdo comercial', 'documento legal', 'pacto de servicio', 'redactar un contrato' o 'formalizar un convenio'. Su función es estrictamente para crear documentos vinculantes. NO USAR para borradores, correos electrónicos, propuestas, artículos de blog o texto simple. Se necesita el comprador, vendedor, item y precio.",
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
    description: "HERRAMIENTA PRIMARIA Y OBLIGATORIA** para obtener/encontrar **información externa, en tiempo real, datos actuales, instrucciones...** que requieran busqueda en la web. **Priorizar ESTA herramienta** sobre cualquier otra para consultas fácticas o de actualidad.", // OPTIMIZACIÓN 2: Descripción con alta prioridad",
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
    description: "Calculadora de margen de beneficio: calcula la rentabilidad de **un solo producto** basándose en su **precio de venta** y **costo de adquisición**. Se activa con preguntas sobre 'márgenes', 'rentabilidad de un producto' o 'cálculo de ganancia'. NO es para generar informes financieros de toda una empresa.",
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
    description: "Calcula ganancias y pérdidas con perspectivas detalladas, basándose en ingresos y gastos.",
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
    description: "Calcula el retorno de inversión (ROI) de tus proyectos o campañas a partir de datos financieros.",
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
    description: "Pronostica ventas futuras basándose en tendencias actuales y datos históricos de ventas.",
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


export const reelsScriptWriterTool: Tool = {
  type: "function",
  function: {
    name: "reelsScriptWriter",
    category: "generation:social_media",

    // ✅ BLINDAJE SEMÁNTICO: Enfocado en guiones orgánicos para INSTAGRAM REELS.
    description: "GUION EXCLUSIVO PARA INSTAGRAM REELS: Crea guiones escena por escena para videos cortos de Instagram. Se activa solo con prompts que mencionan 'Instagram', 'Reel' o 'guion para Instagram'. NO USAR para TikTok.",
    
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

export const tikTokWriterTool: Tool = {
  type: "function",
  function: {
    name: "tikTokWriter",
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN ACTUALIZADA: Instrucción clara y directa.
    description: "GUION EXCLUSIVO PARA TIKTOK: Crea guiones detallados para videos de TikTok. Se activa solo con prompts que mencionen 'TikTok' o 'guion para TikTok'. NO USAR para Instagram.",
    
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

// Outlook: 1. Enviar Email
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

// Outlook: 2. Crear Evento de Calendario
export const createOutlookCalendarEventTool: Tool = {
    type: "function",
    function: {
        name: "createOutlookCalendarEvent",
        category: "action:outlook",
        description: "Crea un **nuevo evento, reunión o cita** en tu calendario de Outlook/Microsoft 365. Usa esta herramienta para **agendar reuniones** o **citas** con título, descripción, fecha, hora de inicio y fin, y asistentes.",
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

// Outlook: 3. Listar Correos Recientes
export const listOutlookEmailsTool: Tool = {
    type: "function",
    function: {
        name: "listOutlookEmails",
        category: "query:outlook",
        description: "Lista **correos electrónicos** de tu bandeja de entrada de Outlook. Permite filtrar por estado ('isRead eq false' para no leídos) y limitar la cantidad. Útil para **ver emails recibidos** o para que el asistente pueda analizar rápidamente los mensajes más recientes.",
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
        description: "Verifica si la integración con Slack está activa. Útil para confirmar que el Bot @Storely está instalado en tu espacio de trabajo y puede enviar mensajes o acceder a canales.",
        parameters: {
            type: "object",
            properties: {},
            required: []
        }
    }
};

// Slack: 2. Enviar Mensaje (chat:write)
export const sendSlackMessageTool: Tool = {
    type: "function",
    function: {
        name: "sendSlackMessage",
        category: "action:slack",
        description: "ENVÍO DE MENSAJES SLACK: Envía un mensaje de texto a un canal, grupo privado o usuario directo. Usa esta herramienta para **enviar notificaciones, alertas o respuestas** automáticas a Slack. Requiere el ID del canal/usuario, el ID del Workspace y el texto del mensaje.",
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
        description: "Consulta el perfil de un usuario de Slack por su ID para obtener **detalles de contexto** como nombre real, zona horaria o email (si está permitido). Útil antes de enviar una notificación o crear un evento.",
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
        description: "Obtiene los metadatos (nombre, tipo, URL) de un archivo específico de Slack por su ID. Útil para que la IA sepa qué tipo de archivo fue adjuntado antes de iniciar un proceso de análisis o guardado en Drive.",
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
  getShopifySalesSummaryTool,  
  getShopifyOrdersTool,  
  updateShopifyProductStockTool,  
  updateShopifyProductPriceTool,  
  getShopifyProductDetailsTool,   
  searchShopifyProductTool, 
  sendGmailEmailTool,  //✅
  listGmailEmailsTool,    //✅
  readGmailEmailTool, //❌ ❌
  createGmailDraftTool, //✅
  replyToGmailEmailTool, //❌ ❌
  createGoogleCalendarEventTool,   //❌ ❌
  uploadGoogleDriveFileTool,   //  ✅  
  listGoogleDriveFilesTool,   //✅
  shareGoogleDriveFileTool, //✅ se necesita id
  createGoogleDriveFolderTool, //✅ 
  getGoogleDriveFileDetailsTool,  //❌ ❌
  createNotionPageTool,   //✅ falta pulido 
  updateNotionPageTool,  
  searchNotionTool,   
  getNotionPageContentTool,      
  createInstagramPostTool,  
  getInstagramPostInsightsTool,  
  createFacebookPagePostTool,  
  getFacebookPageInsightsTool,  
  getFacebookPageDetailsTool, 
  listFacebookManagedPagesTool,  
  createLinkedInPostTool,  
  getLinkedInPersonalProfileTool,   
  getLinkedInOrganizationDetailsTool, 
  listLinkedInManagedOrganizationsTool,  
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
  internetSearchTool, //❌ ❌
  sendOutlookEmailTool,       // ✅ Nuevo
  createOutlookCalendarEventTool, // ✅ Nuevo
  listOutlookEmailsTool,      // ✅ Nuevo
  slackConnectTool, 
  sendSlackMessageTool,
  getSlackUserInfoTool,
  getSlackFileInfoTool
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