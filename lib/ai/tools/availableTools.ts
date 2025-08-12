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

export const linkedinConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkLinkedInConnection",
    category: "connection:check",
    description: "Verifica si la integración con LinkedIn está activa. El asistente puede acceder a datos de perfil personal o publicaciones. Útil para confirmar la conexión a LinkedIn.",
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
    category: "generation:productivity", // Se mantiene en su categoría

    // ✅ PASO 2.B: RESTRICCIÓN NEGATIVA EXPLÍCITA
    description: "HERRAMIENTA DE API PARA SHOPIFY: Su única función es usar la API de Shopify para crear un PRODUCTO en una tienda. Se activa con la frase exacta 'crea un producto en shopify'. Abre el modal 'ShopifyProductModal'. NO USAR para generar guías, manuales de usuario o cualquier otro tipo de documento de texto largo.",
    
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
        image_base64: {
          type: "string",
          description: "La imagen del producto en formato Base64 (Opcional, gestionado por el sistema)."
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
    description: "Actualiza el **nivel de inventario (stock)** de un producto específico en Shopify. Requiere el ID numérico del producto y la nueva cantidad de stock. Usa esta herramienta para **cambiar la cantidad disponible** de un producto.",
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

    // ---- ENDURECIMIENTO SEMÁNTICO APLICADO ----
    description: "ACCIÓN FINAL DE GMAIL: NO redacta borradores ni genera contenido. Su única función es enviar un correo electrónico cuando el usuario ya ha proporcionado TODOS los datos necesarios: la dirección del destinatario (to), el asunto (subject) y el cuerpo del mensaje (body). Usar solo como el último paso, cuando la orden es 'envía este correo'.",
    
    parameters: {
      type: "object",
      properties: {
        to: {
          type: "array",
          items: { type: "string" },
          description: "La dirección de correo electrónico del destinatario principal. Por ejemplo: ['ejemplo@gmail.com']"
        },
        subject: {
          type: "string",
          description: "El título o asunto del correo electrónico. Debe ser una línea corta y descriptiva."
        },
        body: {
          type: "string",
          description: "El contenido completo del mensaje que se va a enviar."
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
              content: { type: "string", description: "El contenido del archivo adjunto codificado en base64. El sistema lo gestiona si el usuario adjunta un archivo." },
            },
            required: ["filename", "content"],
          },
          description: "Opcional. Una lista de archivos para adjuntar al correo."
        },
      },
      required: ["to", "subject", "body"],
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
    description: "Sube un **archivo (documento o imagen)** a tu Google Drive. Usa esta herramienta para **guardar documentos** o **subir imágenes** a tu Drive. Requiere el nombre del archivo y su tipo MIME. El contenido del archivo se obtiene directamente de los adjuntos del usuario.",
    parameters: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description: "El nombre que se le dará al archivo en Google Drive (ej: 'Reporte Mensual.pdf'). Si el usuario proporciona un archivo adjunto, este debe ser el nombre original del archivo adjunto o un nombre apropiado derivado."
        },
        mime_type: {
          type: "string",
          description: "El tipo MIME del archivo (ej: 'application/pdf', 'image/png', 'text/plain'). Si el usuario proporciona un archivo adjunto, este debe ser el tipo MIME detectado del archivo adjunto. Ejemplos comunes: 'application/pdf', 'image/jpeg', 'image/png', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' (para .docx), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' (para .xlsx)."
        },
        parent_folder_id: {
          type: "string",
          description: "El ID de la carpeta en Google Drive donde se subirá el archivo. Si no se proporciona, se subirá a la raíz de My Drive."
        },
      },
      required: ["filename", "mime_type"]
    }
  }
};

// Drive: 2. Listar Archivos/Carpetas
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
          description: "El ID de la carpeta padre donde se creará la nueva carpeta. Si no se proporciona, se creará en la raíz de My Drive."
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
    category: "query:drive",
    description: "Obtiene **detalles completos de un archivo o carpeta específica** en Google Drive, incluyendo su URL de visualización web. Usa esta herramienta para **conseguir el enlace de un documento** o **información sobre un archivo/carpeta**.",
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
    // ✅ 1. CAMBIO INTENCIONADO: La movemos a la categoría a la que el enrutador se dirige.
    category: "generation:productivity",
    // ✅ 2. DESCRIPCIÓN HIPERESPECÍFICA: La blindamos para que se active solo con "Notion".
    description: "HERRAMIENTA DE PRODUCTIVIDAD PARA NOTION: Usa la API de Notion para crear una nueva página. Es la herramienta específica para la plataforma Notion. Se activa con frases como 'crea una pagina de notion' o 'añade una nota en notion'. Abre el modal 'NotionPageModal'. NO usar para Shopify.",
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "El título de la nueva página de Notion."
        },
        content: {
          type: "string",
          description: "El contenido inicial de la página en formato Markdown o texto plano. Opcional."
        },
        parent_id: {
          type: "string",
          description: "El ID REAL de la base de datos o página padre donde se creará la nueva página. Si no lo tienes, debes preguntar al usuario."
        },
        // ... el resto de los parámetros se mantienen igual
      },
      required: ["title", "parent_id"]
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
          description: "El ID de la página de Notion a actualizar."
        },
        new_content: {
          type: "string",
          description: "El nuevo contenido en formato Markdown o texto plano para la página. Sobrescribirá o se añadirá al contenido existente según la implementación. Opcional."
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
    description: "ACCIÓN DE PUBLICAR EN INSTAGRAM: Su única función es crear y publicar un post de IMAGEN o VIDEO. Se activa con órdenes directas como 'publica esta foto en Instagram' o 'crea un post para Instagram'. NO es para generar planes o estrategias de contenido a largo plazo.",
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
    category: "query:facebook",
    description: "Obtiene **métricas de rendimiento** para una página específica de Facebook (ej: fans, alcance, impresiones). Requiere el ID de la página. Útil para **analizar el rendimiento de tu página de Facebook**.",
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

export const commentResponderTool: Tool = {
  type: "function",
  function: {
    name: "commentResponder",
    category: "generation:support",
    description: "Responde comentarios en redes sociales al instante con mensajes personalizados.",
    parameters: {
      type: "object",
      properties: {
        comment_text: {
          type: "string",
          description: "El texto del comentario de red social al que se va a responder."
        },
        platform: {
          type: "string",
          enum: ["Facebook", "Instagram", "TikTok", "LinkedIn", "X", "YouTube"],
          description: "La plataforma de red social donde se publicó el comentario."
        },
        response_type: {
          type: "string",
          enum: ["agradecimiento", "informacion", "resolucion", "promocion", "general"],
          description: "Tipo de respuesta deseada."
        }
      },
      required: ["comment_text", "platform"]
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

// Herramientas de Productividad y Contenido General
export const meetingNotesGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "meetingNotesGenerator",
    category: "generation:productivity",
    
    // ✅ DESCRIPCIÓN CON RESTRICCIONES: Evitamos que sea elegida por error.
    description: "GENERADOR DE NOTAS DE REUNIÓN: NO interactúa con Shopify. NO crea productos. Su única función es procesar el texto de una transcripción de una reunión y generar un resumen. Usar solo cuando el usuario pida explícitamente resumir una reunión o tomar notas de una transcripción.",
    
    parameters: {
      type: "object",
      properties: {
        transcript: {
          type: "string",
          description: "La transcripción completa de la reunión."
        },
        key_topics: {
          type: "array",
          items: { type: "string" },
          description: "Temas clave o puntos de acción específicos a extraer de la transcripción."
        },
        format: {
          type: "string",
          enum: ["bullet_points", "summary", "action_items"],
          description: "Formato deseado para las notas (ej: 'bullet_points', 'summary', 'action_items').",
          default: "summary"
        }
      },
      required: ["transcript"]
    }
  }
};

// En availableTools.ts
export const emailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "emailGenerator",
    category: "generation:marketing_email", // Categoría final

    // ✅ BLINDAJE SEMÁNTICO: Definición ultra-específica para comunicación UNO-A-UNO.
    description: "EMAIL DIRECTO Y PERSONAL (UNO-A-UNO): Es la herramienta principal para redactar un correo a una persona o entidad específica. Ideal para disculpas a clientes, seguimientos de reuniones o contacto personal. NO usar para newsletters, boletines informativos o envíos masivos (uno-a-muchos).",
    
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          description: "El tipo de contenido. Por defecto es 'Correo Electrónico'.",
          default: "Correo Electrónico"
        },
        topic: {
          type: "string",
          description: "El ASUNTO del correo electrónico."
        },
        generatedContent: {
          type: "string",
          description: "El CUERPO completo del correo electrónico."
        },
        tone: {
          type: "string",
          description: "Tono deseado para el correo. Opcional."
        },
      },
      required: ["topic", "generatedContent"]
    }
  }
};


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

export const toneChangerTool: Tool = {
  type: "function",
  function: {
    name: "toneChanger",
    category: "generation:productivity",
    description: "Cambia el tono y formato de un texto dado.",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "El texto original a modificar."
        },
        new_tone: {
          type: "string",
          description: "El nuevo tono deseado para el texto (ej: 'formal', 'casual', 'persuasivo', 'humorístico', 'académico')."
        },
        new_format: {
          type: "string",
          description: "El nuevo formato deseado (ej: 'párrafos', 'puntos clave', 'lista numerada', 'guion de video'). Opcional."
        }
      },
      required: ["text", "new_tone"]
    }
  }
};

export const websiteTranslatorTool: Tool = {
  type: "function",
  function: {
    name: "websiteTranslator",
    category: "generation:productivity",
    description: "Traduce tu sitio web a un nuevo idioma. Requiere la URL del sitio y el idioma de destino. Ideal para expansión internacional.",
    parameters: {
      type: "object",
      properties: {
        website_url: {
          type: "string",
          description: "La URL del sitio web a traducir."
        },
        target_language: {
          type: "string",
          description: "El idioma al que se desea traducir el sitio web (ej: 'inglés', 'francés', 'alemán')."
        }
      },
      required: ["website_url", "target_language"]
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
    description: "GENERADOR DE DOCUMENTACIÓN TÉCNICA: NO es para crear productos en una tienda. Su única función es crear contenido largo y estructurado como un 'manual de usuario', 'guía de inicio rápido' o 'documento de soporte'. Extrae el nombre del producto para el parámetro 'topic' y todas las características a explicar para el parámetro 'generatedContent'.",
    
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
    description: "Genera un plan de horario detallado basado en las tareas y el tiempo disponible. Utiliza esta herramienta para organizar una agenda semanal o diaria, planificar un proyecto o estructurar tu tiempo de forma efectiva.",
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

export const studyHelperTool: Tool = {
  type: "function",
  function: {
    name: "studyHelper",
    category: "generation:planning",
    description: "Genera un plan de estudio detallado basado en las tareas y el tiempo disponible. Utiliza esta herramienta para organizar una sesión de estudio o un horario de aprendizaje. El plan de estudio se construye a partir de una lista de tareas, su duración y su prioridad.",
    parameters: {
      type: "object",
      properties: {
        planType: {
          type: "string",
          description: "El tipo de plan a generar (por ejemplo, 'horario de estudio', 'sesión de repaso')."
        },
        topic: {
          type: "string",
          description: "El tema o el objetivo principal del estudio (ej. 'Preparación para el examen de cálculo')."
        },
        duration: {
          type: "string",
          description: "La duración total o estimada del plan (ej. 'una semana', '4 horas')."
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
          description: "Fecha de inicio para la planificación (formato YYYY-MM-DD). Este campo es obligatorio."
        }
      },
      // ✅ CORRECCIÓN CLAVE: 'objective' se ha eliminado de los parámetros requeridos
      // y 'start_date' se ha añadido.
      required: ["planType", "topic", "tasks", "start_date"]
    }
  }
};

export const mealPlannerTool: Tool = {
  type: "function",
  function: {
    name: "mealPlanner",
    category: "generation:planning",
    description: "PLAN DE COMIDAS Y DIETAS: Genera un plan de comidas detallado y personalizado, incluyendo recetas, calorías y preferencias dietéticas. Su única función es crear menús o planes de alimentación. NO USAR para generar ideas de negocio o estrategias de marketing.",
    parameters: {
      type: "object",
      properties: {
        planType: {
          type: "string",
          description: "El tipo de plan de comidas (ej. 'Plan de comidas saludable', 'Plan de dieta Keto')."
        },
        topic: {
          type: "string",
          description: "El tema o el objetivo principal de la dieta (ej. 'Recetas para una dieta alta en proteínas')."
        },
        tasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Nombre de la comida o receta." },
              duration_minutes: { type: "number", description: "Tiempo de preparación en minutos." },
              priority: { type: "string", enum: ["alta", "media", "baja"], description: "Prioridad de la comida." },
              due_date: { type: "string", description: "Opcional. Fecha o momento de la comida." }
            },
            required: ["name", "duration_minutes", "priority"]
          },
          description: "Lista de comidas o recetas a planificar, con nombre, duración estimada y prioridad."
        },
        start_date: {
          type: "string",
          description: "Fecha de inicio para el plan de comidas (formato YYYY-MM-DD)."
        },
        dietary_preferences: {
          type: "string",
          description: "Detalles adicionales sobre preferencias dietéticas, alergias o restricciones. Opcional."
        }
      },
      required: ["planType", "topic", "tasks"]
    }
  }
};

export const workoutPlannerTool: Tool = {
  type: "function",
  function: {
    name: "workoutPlanner",
    category: "generation:planning",
    description: "Crea un plan de entrenamiento completo y personalizado. Usa esta herramienta para generar un plan de ejercicios basado en el tipo de plan, tema (objetivo), duración y detalles específicos.",
    parameters: {
      type: "object",
      properties: {
        planType: {
          type: "string",
          description: "El tipo de plan a generar, por ejemplo, 'entrenamiento', 'rutina', 'dieta'."
        },
        topic: {
          type: "string",
          description: "El tema o el objetivo principal del plan de entrenamiento (ej. 'Ganar masa muscular', 'Perder peso')."
        },
        duration: {
          type: "string",
          description: "La duración total o por sesión del plan (ej. '4 semanas', '60 minutos por sesión')."
        },
        specifics: {
          type: "string",
          description: "Detalles específicos del plan, incluyendo ejercicios, series, repeticiones, descanso y equipamiento. Por ejemplo: '3-4 series de 8-12 repeticiones, peso desafiante, 60-90 segundos de descanso'."
        }
      },
      required: ["planType", "topic", "duration", "specifics"]
    }
  }
};

export const tripPlannerTool: Tool = {
  type: "function",
  function: {
    name: "tripPlanner",
    category: "generation:planning",
    description: "Planifica un itinerario de viaje detallado según destino y duración. Genera un itinerario de viaje completo y lo coloca en el parámetro 'generatedItinerary'.",
    parameters: {
      type: "object",
      properties: {
        destination: {
          type: "string",
          description: "El destino del viaje (ej: 'París, Francia', 'Kioto, Japón')."
        },
        duration_days: {
          type: "number",
          description: "Duración del viaje en días."
        },
        interests: {
          type: "array",
          items: { type: "string" },
          description: "Intereses del viajero (ej: 'museos', 'gastronomía', 'naturaleza', 'vida nocturna')."
        },
        budget_level: {
          type: "string",
          enum: ["económico", "medio", "lujo"],
          description: "Nivel de presupuesto para el viaje. Opcional.",
          default: "medio"
        },
        generatedItinerary: {
          type: "string",
          description: "El itinerario de viaje completo, redactado como un texto unificado para ser insertado en el modal."
        },
      },
      // ✅ CORRECCIÓN: 'generatedItinerary' NO es un parámetro de entrada.
      required: ["destination", "duration_days"]
    }
  }
};


export const birthdayOrganizerTool: Tool = {
  type: "function",
  function: {
    name: "birthdayOrganizer",
    category: "generation:planning",
    description: "Organiza una celebración de cumpleaños memorable basada en preferencias de la persona. Genera un plan detallado y lo coloca en el parámetro 'generatedPlan'.",
    parameters: {
      type: "object",
      properties: {
        planType: {
          type: "string",
          description: "El tipo de evento de cumpleaños (ej. 'fiesta', 'cena', 'escapada')."
        },
        topic: {
          type: "string",
          description: "El nombre de la persona que cumple años."
        },
        tasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Nombre de la tarea (ej. 'Reservar restaurante', 'Comprar tarta')." },
              duration_minutes: { type: "number", description: "Tiempo estimado para la tarea en minutos." },
              priority: { type: "string", enum: ["alta", "media", "baja"], description: "Prioridad de la tarea." },
            },
            required: ["name", "duration_minutes", "priority"]
          },
          description: "Lista de tareas a planificar para la celebración."
        },
        start_date: {
          type: "string",
          description: "Fecha del evento (formato YYYY-MM-DD). Este campo es obligatorio."
        },
        generatedPlan: {
          type: "string",
          description: "El plan de celebración completo y formateado que se genera. Este campo contendrá la agenda detallada."
        },
      },
      required: ["planType", "topic", "tasks", "start_date"]
    }
  }
};

// Herramientas de Imagen y Contenido Visual
export const removeBackgroundTool: Tool = {
  type: "function",
  function: {
    name: "removeBackground",
    category: "action:image",
    description: "Elimina el fondo de una imagen existente automáticamente. Ideal para fotos de productos o avatares. Esta herramienta requiere una URL de una imagen ya creada.",
    parameters: {
      type: "object",
      properties: {
        image_url: {
          type: "string",
          description: "La URL de la imagen de la que se desea eliminar el fondo. Debe ser públicamente accesible."
        },
        output_format: {
          type: "string",
          enum: ["png", "jpeg"],
          description: "Formato de la imagen de salida. 'png' para transparencia. Por defecto es 'png'.",
          default: "png"
        }
      },
      required: ["image_url"]
    }
  }
};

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
    category: "query:marketing",
    description: "Responde cualquier pregunta relacionada con marketing con respuestas detalladas y estratégicas.",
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

export const landingPageWriterTool: Tool = {
  type: "function",
  function: {
    name: "landingPageWriter",
    // ✅ CATEGORÍA UNIFICADA: La movemos con el resto de herramientas de contenido social y marketing.
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN BLINDADA: Ultra-específica para contenido web largo.
    description: "CONTENIDO LARGO PARA PÁGINA WEB (LANDING PAGE): Su única función es crear el texto completo y persuasivo para una PÁGINA WEB de aterrizaje. Se enfoca en títulos, listas de beneficios y llamadas a la acción extensas. NO USAR para posts cortos de redes sociales, tuits o guiones.",
    
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Landing Page"],
          description: "El tipo de contenido a generar. Debe ser 'Landing Page'."
        },
        product_or_brand_name: {
          type: "string",
          description: "El nombre del producto o servicio para la landing page."
        },
        topic: {
          type: "string",
          description: "El título o propuesta de valor de la landing page."
        },
        tone: {
          type: "string",
          description: "El tono deseado para el texto. Por defecto es 'persuasivo'."
        },
        details: {
          type: "string",
          description: "Detalles adicionales, como el público objetivo, los beneficios clave y la llamada a la acción principal."
        }
      },
      required: ["contentType", "product_or_brand_name", "topic", "details"]
    }
  }
};

export const productPageOptimizerTool: Tool = {
  type: "function",
  function: {
    name: "productPageOptimizer",
    category: "generation:marketing_strategy",
    // ✅ RESTRICCIÓN DE HIERRO: El prepending "REQUIERE UNA URL" es la única condición de activación.
    description: "REQUIERE UNA URL. Su única función es analizar una página de producto **YA EXISTENTE** para optimizar su contenido. Se activa solamente si el usuario proporciona una URL de una página web específica. No se usa para generar estrategias, planes o campañas de lanzamiento.",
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

export const popUpTextGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "popUpTextGenerator",
    // ✅ CATEGORÍA UNIFICADA: La movemos con el resto de herramientas de contenido.
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN BLINDADA: Ultra-específica para ventanas emergentes EN UN SITIO WEB.
    description: "TEXTO PARA VENTANA EMERGENTE (POP-UP) DE UN SITIO WEB: Su única función es crear el texto corto y directo para un pop-up, usualmente para capturar emails u ofrecer descuentos. NO USAR para posts de redes sociales como X/Twitter, Facebook o Instagram.",
    
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Texto de Pop-up"],
          description: "El tipo de contenido a generar. Debe ser 'Texto de Pop-up'."
        },
        product_or_brand_name: {
          type: "string",
          description: "El nombre del producto o marca para el pop-up. Opcional."
        },
        topic: {
          type: "string",
          description: "El tema principal o la oferta del pop-up (ej: '10% de descuento en la primera compra')."
        },
        tone: {
          type: "string",
          description: "El tono deseado para el pop-up. Por defecto es 'urgente'."
        },
        details: {
          type: "string",
          description: "Detalles adicionales, como la llamada a la acción (CTA) y si se debe incluir un factor de urgencia."
        }
      },
      required: ["contentType", "topic", "details"]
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

export const shopifyStoreAnalyzerTool: Tool = {
  type: "function",
  function: {
    name: "shopifyStoreAnalyzer",
    category: "generation:marketing_strategy",
    description: "Analiza tu tienda Shopify y ofrece recomendaciones prácticas para mejorar ventas, productos o experiencia de usuario.",
    parameters: {
      type: "object",
      properties: {
        store_url: {
          type: "string",
          description: "La URL de la tienda Shopify a analizar."
        },
        analysis_focus: {
          type: "string",
          enum: ["ventas", "productos", "experiencia_usuario", "marketing"],
          description: "Área de enfoque principal para el análisis. Por defecto es 'ventas'.",
          default: "ventas"
        }
      },
      required: ["store_url"]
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
        generatedStrategy: {
          type: "string",
          description: "El texto completo de la estrategia de marketing generada."
        },
      },
      required: ["strategyType", "business", "objective", "targetAudience", "generatedStrategy"]
    }
  }
};


export const newsletterStrategyTool: Tool = {
  type: "function",
  function: {
    name: "newsletterStrategy",
    category: "generation:marketing_strategy",
    description: "Crea un calendario mensual de boletines (newsletters) con temas e ideas de publicación.",
    parameters: {
      type: "object",
      properties: {
        industry_or_niche: {
          type: "string",
          description: "La industria o el nicho de tu negocio para el que se creará la estrategia de newsletter."
        },
        target_audience: {
          type: "string",
          description: "El público objetivo de tus newsletters."
        },
        frequency: {
          type: "string",
          enum: ["semanal", "quincenal", "mensual"],
          description: "Frecuencia deseada de los boletines. Por defecto es 'mensual'.",
          default: "mensual"
        },
        num_months: {
          type: "number",
          description: "Número de meses para generar el calendario de newsletters. Por defecto es 1.",
          default: 1
        }
      },
      required: ["industry_or_niche", "target_audience"]
    }
  }
};

export const emailNewsletterWriterTool: Tool = {
  type: "function",
  function: {
    name: "emailNewsletterWriter",
    category: "generation:marketing_email", // Se mantiene en su categoría

    // ✅ BLINDAJE SEMÁNTICO: Definición ultra-específica para comunicación UNO-A-MUCHOS.
    description: "GENERADOR DE NEWSLETTERS (UNO-A-MUCHOS): Su única función es redactar boletines informativos para una lista de suscriptores, tratando varios temas o puntos clave. Se activa con frases como 'crea la newsletter de este mes'. NO usar para contacto personal, individual o de outreach.",
    
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: "El tema principal del boletín."
        },
        key_points: {
          type: "array",
          items: {
            type: "string"
          },
          description: "Una lista de puntos clave o secciones a incluir en el boletín."
        },
        call_to_action: {
          type: "string",
          description: "La llamada a la acción principal del boletín. Opcional."
        },
        tone: {
          type: "string",
          description: "El tono deseado para el boletín. Por defecto es 'informativo'."
        }
      },
      required: ["topic", "key_points"]
    }
  }
};

export const emailCalendarGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "emailCalendarGenerator",
    category: "generation:marketing_strategy",
    description: "Crea un calendario mensual de campañas de email con festivos, eventos relevantes e ideas de contenido.",
    parameters: {
      type: "object",
      properties: {
        month: {
          type: "string",
          description: "El mes para el que se desea generar el calendario (ej: 'Julio', 'Agosto')."
        },
        year: {
          type: "number",
          description: "El año para el que se desea generar el calendario (ej: 2025)."
        },
        industry_focus: {
          type: "string",
          description: "Enfoque de la industria para adaptar festivos y eventos (ej: 'eCommerce', 'moda', 'tecnología'). Opcional."
        },
        target_audience: {
          type: "string",
          description: "El público objetivo de las campañas de email. Opcional."
        }
      },
      required: ["month", "year"]
    }
  }
};

export const campaignEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "campaignEmailGenerator",
    category: "generation:marketing_email",
    description: "Crea correos electrónicos persuasivos para campañas de marketing específicas, basados en tu oferta y objetivos.",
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
    description: "Crea correos electrónicos post-venta diseñados para fidelizar clientes, solicitar reseñas o promocionar productos complementarios.",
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

export const winBackFlowEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "winBackFlowEmailGenerator",
    category: "generation:marketing_email",
    description: "Crea correos para reconectar con clientes pasados mediante temas y ofertas atractivas, buscando reactivar su engagement.",
    parameters: {
      type: "object",
      properties: {
        reason_for_inactivity: {
          type: "string",
          description: "Posible razón por la inactividad del cliente (ej: 'hace tiempo que no compra', 'no ha abierto emails')."
        },
        new_offer_or_feature: {
          type: "string",
          description: "Nueva oferta o característica atractiva para el cliente (ej: 'nuevo producto', 'descuento especial')."
        },
        num_emails_in_flow: {
          type: "number",
          description: "Número deseado de correos en la secuencia de reconexión. Por defecto es 3.",
          default: 3
        }
      },
      required: ["reason_for_inactivity", "new_offer_or_feature"]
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

export const facebookPostWriterTool: Tool = {
  type: "function",
  function: {
    name: "facebookPostWriter",
    category: "generation:social_media",
    
    // ✅ 3. RESTRICCIÓN NEGATIVA: Dejamos claro que esta herramienta es SOLO para Facebook.
    description: "HERRAMIENTA PARA FACEBOOK: Genera el contenido de una publicación específicamente para la plataforma Facebook. NO usar para Instagram. Se activa con prompts que mencionen 'Facebook'.",
    
    parameters: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["Facebook"],
          description: "La plataforma de red social objetivo. Debe ser 'Facebook'."
        },
        text: {
          type: "string",
          description: "El texto principal de la publicación. Incluye el tema, la llamada a la acción y el tono."
        },
        mediaUrl: {
          type: "string",
          description: "URL de una imagen o video para acompañar el post. Opcional."
        },
        postType: {
          type: "string",
          description: "El tipo de contenido de la publicación (ej: 'Post', 'Anuncio', 'Reel'). Opcional."
        },
      },
      required: ["platform", "text"]
    }
  }
};

export const linkedInNukeTool: Tool = {
  type: "function",
  function: {
    name: "linkedInNuke",
    category: "generation:social_media",
    description: "Crea una publicación profesional en LinkedIn según tus indicaciones, ideal para maximizar el engagement.",
    parameters: {
      type: "object",
      properties: {
        post_topic: {
          type: "string",
          description: "El tema principal o el mensaje clave de la publicación de LinkedIn."
        },
        target_goal: {
          type: "string",
          enum: ["engagement", "leads", "marca_personal", "noticias_empresa", "reclutamiento"],
          description: "El objetivo del post (ej: 'engagement', 'generar leads', 'establecer marca personal')."
        },
        industry_focus: {
          type: "string",
          description: "La industria o sector relevante para el post. Opcional."
        },
        call_to_action: {
          type: "string",
          description: "Una llamada a la acción específica para el post. Opcional."
        }
      },
      required: ["post_topic", "target_goal"]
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

export const tikTokWriterTool: Tool = {
  type: "function",
  function: {
    name: "tikTokWriter",
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN ACTUALIZADA: Instrucción clara y directa.
    description: "Genera un guion detallado para un video de TikTok. Basándote en la petición del usuario (marca, objetivo, tendencia), redacta un guion completo y colócalo en el parámetro 'text'. El parámetro 'platform' debe ser 'TikTok'.",
    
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

export const reelsScriptWriterTool: Tool = {
  type: "function",
  function: {
    name: "reelsScriptWriter",
    category: "generation:social_media",

    // ✅ BLINDAJE SEMÁNTICO: Enfocado en guiones orgánicos para INSTAGRAM REELS.
    description: "GUION PARA INSTAGRAM REELS: Crea un guion de video corto y orgánico, escena por escena, para un Reel de Instagram. Ideal para tutoriales, contenido de marca o tendencias. NO USAR para crear texto de anuncios de Facebook.",
    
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

export const socialMediaStrategyTool: Tool = {
  type: "function",
  function: {
    name: "socialMediaStrategy",
    // ✅ CAMBIO CLAVE: Mover a la categoría de posts sociales para competir directamente.
    category: "generation:social_media",
    // ✅ DESCRIPCIÓN ENDURECIDA: Se centra en la planificación y la exclusión de posts individuales.
    description: "HERRAMIENTA DE PLANIFICACIÓN DE REDES SOCIALES: Crea un **calendario de contenido estratégico** y un plan de publicaciones completo para varias plataformas. Su función es **generar un esquema de contenido**, no escribir el texto de posts individuales. Usa esta herramienta para prompts que pidan 'estrategia', 'calendario de contenido' o 'plan de redes sociales'.",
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

export const advertorialWriterTool: Tool = {
  type: "function",
  function: {
    name: "advertorialWriter",
    // ✅ CATEGORÍA UNIFICADA: La movemos con el resto de herramientas de contenido.
    category: "generation:social_media",

    // ✅ DESCRIPCIÓN BLINDADA: Ultra-específica para artículos largos y patrocinados.
    description: "CONTENIDO PATROCINADO (ADVERTORIAL): Su única función es crear un artículo largo que parece contenido editorial pero es publicitario, diseñado para integrarse en blogs o revistas. NO USAR para posts cortos de redes sociales como X/Twitter.",
    
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Advertorial"],
          description: "El tipo de contenido a generar. Debe ser 'Advertorial'."
        },
        product_or_brand_name: {
          type: "string",
          description: "El nombre del producto o servicio para el advertorial."
        },
        topic: {
          type: "string",
          description: "El tema o la narrativa del advertorial."
        },
        tone: {
          type: "string",
          description: "El tono del advertorial, para que se adapte a una publicación editorial. Por defecto es 'editorial'."
        },
        details: {
          type: "string",
          description: "Detalles adicionales como los beneficios clave del producto y el estilo de la publicación donde aparecerá."
        }
      },
      required: ["contentType", "product_or_brand_name", "topic", "details"]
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
    description: "Genera el texto COMPLETO para un artículo de blog. Basándote en el prompt del usuario (tema, tono, consejos), redacta el artículo entero y colócalo en el parámetro 'generatedContent'. El 'topic' debe ser el título del artículo.",
    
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
    description: "Escribe un artículo de blog optimizado para SEO, centrado en palabras clave específicas.",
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
    // ✅ DESCRIPCIÓN REFORZADA: Excluye explícitamente el contexto de ventas y se enfoca en 'video'.
    description: "Genera el guion COMPLETO para un **video de YouTube**. Se activa con prompts que pidan 'guion de video', 'script para mi canal de YouTube' o 'guion para tutorial'. NO es para llamadas de venta o telemarketing.",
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
      required: ["contentType", "topic", "generatedContent", "details"]
    }
  }
};


export const productDescriptionWriterTool: Tool = {
  type: "function",
  function: {
    name: "productDescriptionWriter",
    category: "generation:marketing_text",
    description: "CREADOR DE DESCRIPCIONES DE PRODUCTOS: Es la herramienta principal para redactar una descripción persuasiva y detallada para un producto de comercio electrónico. Se activa con prompts que especifican un nombre de producto y sus características. NO USAR para entradas de blog o artículos largos.",
    parameters: {
      type: "object",
      properties: {
        contentType: {
          type: "string",
          enum: ["Descripción de Producto"],
          description: "El tipo de contenido a generar. Debe ser 'Descripción de Producto'."
        },
        product_or_brand_name: {
          type: "string",
          description: "El nombre del producto para la descripción."
        },
        topic: {
          type: "string",
          description: "Una breve frase o idea que resuma el propósito o la característica principal del producto."
        },
        tone: {
          type: "string",
          enum: ["entusiasta", "informativo", "lujoso", "amigable"],
          description: "El tono deseado para la descripción. Por defecto es 'informativo'."
        },
        details: {
          type: "string",
          description: "Lista de características clave y beneficios para el cliente. Deben estar separadas por comas o saltos de línea."
        }
      },
      required: ["contentType", "product_or_brand_name", "details"]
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

export const winningProductFinderTool: Tool = {
  type: "function",
  function: {
    name: "winningProductFinder",
    category: "query:ecommerce",
    description: "Encuentra ideas de productos ganadores para tu tienda online, basándose en tendencias de mercado, nichos y rentabilidad.",
    parameters: {
      type: "object",
      properties: {
        niche_interest: {
          type: "string",
          description: "Un nicho o categoría de producto de interés para la búsqueda (ej: 'productos ecológicos', 'accesorios para mascotas', 'gadgets tecnológicos')."
        },
        market_trends: {
          type: "string",
          description: "Tendencias de mercado actuales a considerar (ej: 'crecimiento del dropshipping', 'demanda de productos personalizados'). Opcional."
        },
        target_profit_margin: {
          type: "string",
          enum: ["bajo", "medio", "alto"],
          description: "Nivel de margen de beneficio deseado. Por defecto es 'medio'.",
          default: "medio"
        }
      },
      required: ["niche_interest"]
    }
  }
};

export const businessIdeaGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "businessIdeaGenerator",
    category: "generation:strategy",
    description: "GENERADOR DE IDEAS DE NEGOCIO: Genera ideas innovadoras para startups, empresas o proyectos. Se activa con prompts que piden 'ideas de negocio' o 'nichos de mercado'. Su función es estrictamente empresarial. NO USAR para crear planes de comidas, horarios personales o planes de ejercicio.",
    parameters: {
      type: "object",
      properties: {
        industry: {
          type: "string",
          description: "La industria en la que se desea generar ideas de negocio (ej: 'tecnología', 'salud y bienestar', 'alimentación')."
        },
        target_problem: {
          type: "string",
          description: "Un problema específico que la idea de negocio debería resolver. Opcional."
        },
        target_audience: {
          type: "string",
          description: "El público objetivo al que se dirigiría el negocio. Opcional."
        }
      },
      required: ["industry"]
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

export const competitorAnalyzerTool: Tool = {
  type: "function",
  function: {
    name: "competitorAnalyzer",
    category: "generation:strategy",
    description: "Analiza a tus competidores y destaca fortalezas y debilidades, ayudándote a identificar oportunidades estratégicas.",
    parameters: {
      type: "object",
      properties: {
        your_company_name: {
          type: "string",
          description: "El nombre de tu empresa o marca."
        },
        competitor_names: {
          type: "array",
          items: { type: "string" },
          description: "Lista de nombres de tus competidores a analizar."
        },
        analysis_scope: {
          type: "string",
          enum: ["general", "marketing", "productos", "precios", "servicio_cliente"],
          description: "Alcance del análisis (ej: 'marketing', 'productos', 'general'). Por defecto es 'general'.",
          default: "general"
        }
      },
      required: ["your_company_name", "competitor_names"]
    }
  }
};

export const proposalBuilderTool: Tool = {
  type: "function",
  function: {
    name: "proposalBuilder",
    category: "generation:sales",
    description: "Genera una propuesta de negocio completa y persuasiva basada en tu oferta, cliente y objetivos.",
    parameters: {
      type: "object",
      properties: {
        client_name: {
          type: "string",
          description: "El nombre del cliente al que va dirigida la propuesta."
        },
        your_service_offer: {
          type: "string",
          description: "Descripción detallada del servicio o producto que estás ofreciendo."
        },
        client_problem: {
          type: "string",
          description: "El problema que tu servicio/producto resuelve para el cliente."
        },
        expected_results: {
          type: "array",
          items: { type: "string" },
          description: "Los resultados o beneficios esperados para el cliente al aceptar la propuesta."
        },
        budget_estimate: {
          type: "string",
          description: "Estimación de presupuesto o rango de precios. Opcional."
        }
      },
      required: ["client_name", "your_service_offer", "client_problem", "expected_results"]
    }
  }
};

export const salesContractGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "salesContractGenerator",
    category: "generation:sales",
    description: "Formaliza un acuerdo de venta en un documento contractual. Esta herramienta es para crear contratos legales, no para escribir contenido creativo. Requiere nombres de comprador y vendedor, descripción del artículo, precio de venta y términos de pago.",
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

export const coldCallingTool: Tool = {
  type: "function",
  function: {
    name: "coldCalling",
    category: "generation:sales",
    description: "GENERADOR DE GUIONES DE VENTA. Crea un guion de prospección para **llamadas en frío telefónicas**. Se activa con prompts que pidan 'guion para llamada de venta', 'script de prospección' o 'cómo vender por teléfono'. Genera un guion de venta completo y lo coloca en el campo 'generatedScript'. NO es para contenido de video, redes sociales o YouTube.",
    parameters: {
      type: "object",
      properties: {
        product_service: {
          type: "string",
          description: "El producto o servicio que se ofrecerá en la llamada en frío."
        },
        target_audience: {
          type: "string",
          description: "El tipo de prospecto al que se dirige la llamada."
        },
        main_benefit: {
          type: "string",
          description: "El principal beneficio que el prospecto obtendrá."
        },
        call_to_action: {
          type: "string",
          description: "La acción deseada al final de la llamada (ej: 'agendar reunión', 'enviar más información')."
        },
        generatedScript: { // ✅ AÑADIDO: Nuevo campo para el guion de salida
          type: "string",
          description: "El guion completo de la llamada en frío, redactado de forma detallada y listo para usar."
        }
      },
      // ✅ AÑADIDO: 'generatedScript' como parámetro requerido para que el LLM lo genere
      required: ["product_service", "target_audience", "main_benefit", "call_to_action", "generatedScript"]
    }
  }
};

export const closingCallScriptWriterTool: Tool = {
  type: "function",
  function: {
    name: "closingCallScriptWriter",
    category: "generation:sales",
    description: "Crea un guion persuasivo para llamadas de cierre de ventas, abordando objeciones comunes y guiando hacia la conversión.",
    parameters: {
      type: "object",
      properties: {
        product_service: {
          type: "string",
          description: "El producto o servicio que se intenta cerrar la venta."
        },
        common_objections: {
          type: "array",
          items: { type: "string" },
          description: "Objeciones comunes que los clientes suelen tener (ej: 'es muy caro', 'necesito pensarlo', 'no es el momento')."
        },
        key_selling_points: {
          type: "array",
          items: { type: "string" },
          description: "Puntos de venta clave a reforzar durante la llamada."
        },
        call_to_action: {
          type: "string",
          description: "La acción final para cerrar la venta (ej: 'firma del contrato', 'procesar pago')."
        }
      },
      required: ["product_service", "key_selling_points", "call_to_action"]
    }
  }
};

export const discoveryCallScriptWriterTool: Tool = {
  type: "function",
  function: {
    name: "discoveryCallScriptWriter",
    category: "generation:sales",
    description: "Genera un guion para llamadas exploratorias (discovery calls) orientadas a lograr compromisos, entender necesidades del cliente y calificar leads.",
    parameters: {
      type: "object",
      properties: {
        your_solution: {
          type: "string",
          description: "Tu producto o solución que podrías ofrecer."
        },
        target_customer_pain_points: {
          type: "array",
          items: { type: "string" },
          description: "Puntos de dolor o problemas que tu solución resuelve para el cliente."
        },
        desired_outcome_of_call: {
          type: "string",
          description: "El resultado deseado de la llamada (ej: 'agendar siguiente reunión', 'entender presupuesto', 'presentar demo')."
        }
      },
      required: ["your_solution", "target_customer_pain_points", "desired_outcome_of_call"]
    }
  }
};

export const coldEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "coldEmailGenerator",
    category: "generation:sales",
    description: "Escribe un correo frío (cold email) para promover tu producto o servicio, diseñado para captar la atención de prospectos desconocidos.",
    parameters: {
      type: "object",
      properties: {
        product_service_name: {
          type: "string",
          description: "El nombre del producto o servicio que se promocionará."
        },
        target_prospect_type: {
          type: "string",
          description: "El tipo de prospecto al que se dirige el correo (ej: 'empresarios', 'directores de marketing', 'pequeños negocios')."
        },
        value_proposition: {
          type: "string",
          description: "La propuesta de valor clave o el beneficio principal para el prospecto."
        },
        call_to_action: {
          type: "string",
          description: "La llamada a la acción deseada (ej: 'responder a este email', 'agendar una demo', 'visitar nuestro sitio web')."
        }
      },
      required: ["product_service_name", "target_prospect_type", "value_proposition", "call_to_action"]
    }
  }
};

export const followUpEmailGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "followUpEmailGenerator",
    category: "generation:sales",
    description: "Genera un correo de seguimiento persuasivo para un prospecto o cliente después de una interacción previa.",
    parameters: {
      type: "object",
      properties: {
        previous_interaction_context: {
          type: "string",
          description: "Contexto de la interacción previa (ej: 'reunión sobre X', 'envío de propuesta', 'demostración de producto')."
        },
        purpose_of_follow_up: {
          type: "string",
          description: "El propósito del correo de seguimiento (ej: 'confirmar interés', 'aclarar dudas', 'recordatorio de oferta')."
        },
        call_to_action: {
          type: "string",
          description: "La llamada a la acción deseada para este seguimiento."
        }
      },
      required: ["previous_interaction_context", "purpose_of_follow_up", "call_to_action"]
    }
  }
};

export const emailListBuilderTool: Tool = {
  type: "function",
  function: {
    name: "emailListBuilder",
    category: "generation:sales",
    description: "Construye una lista de correos objetivo de posibles clientes basándose en un nicho de mercado o perfil demográfico.",
    parameters: {
      type: "object",
      properties: {
        target_niche_or_demographic: {
          type: "string",
          description: "El nicho de mercado o la descripción demográfica del público objetivo para la lista de correos (ej: 'dueños de pequeños negocios en la industria de la hostelería', 'profesionales de marketing digital')."
        },
        data_sources_to_consider: {
          type: "array",
          items: { type: "string" },
          description: "Fuentes de datos que podrían ser útiles para construir la lista (ej: 'LinkedIn Sales Navigator', 'ferias comerciales', 'directorios online'). Opcional."
        },
        output_format: {
          type: "string",
          enum: ["ideas_de_segmentacion", "estrategias_de_captacion"],
          description: "Formato de la salida (ej: 'ideas_de_segmentacion' para perfiles, 'estrategias_de_captacion' para métodos).",
          default: "ideas_de_segmentacion"
        }
      },
      required: ["target_niche_or_demographic"]
    }
  }
};

export const negotiationAdvisorTool: Tool = {
  type: "function",
  function: {
    name: "negotiationAdvisor",
    category: "generation:sales",
    description: "Ofrece orientación estratégica y consejos para negociar un determinado acuerdo o situación, ayudándote a preparar tus argumentos.",
    parameters: {
      type: "object",
      properties: {
        negotiation_scenario: {
          type: "string",
          description: "Descripción del escenario de negociación (ej: 'negociar un contrato con un nuevo proveedor', 'pedir un aumento salarial', 'cerrar una venta grande')."
        },
        your_goals: {
          type: "array",
          items: { type: "string" },
          description: "Tus objetivos principales en esta negociación."
        },
        other_party_goals: {
          type: "array",
          items: { type: "string" },
          description: "Los posibles objetivos de la otra parte en la negociación."
        },
        leverage_points: {
          type: "array",
          items: { type: "string" },
          description: "Puntos de influencia o ventajas que podrías tener. Opcional."
        }
      },
      required: ["negotiation_scenario", "your_goals", "other_party_goals"]
    }
  }
};

export const customerTestimonialTool: Tool = {
  type: "function",
  function: {
    name: "customerTestimonial",
    category: "generation:marketing_text",
    description: "Redacta un testimonio de cliente convincente para tu producto o servicio, basado en feedback o puntos clave proporcionados.",
    parameters: {
      type: "object",
      properties: {
        customer_name: {
          type: "string",
          description: "El nombre del cliente (opcional, se puede usar 'Cliente Satisfecho' si es anónimo)."
        },
        product_service_used: {
          type: "string",
          description: "El producto o servicio del que se testifica."
        },
        key_benefit_experienced: {
          type: "string",
          description: "El principal beneficio o resultado que el cliente experimentó al usar el producto/servicio."
        },
        problem_solved: {
          type: "string",
          description: "El problema que el producto/servicio ayudó a resolver. Opcional."
        },
        rating: {
          type: "number",
          description: "Una calificación numérica o de estrellas si está disponible (ej: 5). Opcional."
        }
      },
      required: ["product_service_used", "key_benefit_experienced"]
    }
  }
};

export const investorUpdatesEmailWriterTool: Tool = {
  type: "function",
  function: {
    name: "investorUpdatesEmailWriter",
    category: "generation:business", // Se mantiene en su categoría.
    
    // ✅ DESCRIPCIÓN ENDURECIDA: Se define como una acción EXCLUSIVA para inversores.
    description: "ACCIÓN EXCLUSIVA PARA INVERSORES: Su única función es redactar correos formales y profesionales para actualizar a INVERSORES sobre el rendimiento, métricas clave, logros (milestones) y planes futuros de la empresa. NO USAR para marketing, ventas, o atención al cliente.",

    parameters: {
      type: "object",
      properties: {
        company_name: {
          type: "string",
          description: "El nombre de la empresa."
        },
        key_achievements: {
          type: "array",
          items: { type: "string" },
          description: "Logros y hitos clave recientes a destacar en el correo al inversor."
        },
        future_plans: {
          type: "string",
          description: "Planes futuros o próximos pasos para la empresa a comunicar al inversor."
        },
        request_or_next_steps: {
          type: "string",
          description: "Cualquier solicitud o los siguientes pasos esperados de los inversores. Opcional."
        }
      },
      required: ["company_name", "key_achievements", "future_plans"]
    }
  }
};

export const emailOutreachSenderTool: Tool = {
  type: "function",
  function: {
    name: "emailOutreachSender",
    category: "generation:business",
    
    // ---- ENDURECIMIENTO SEMÁNTICO APLICADO ----
    description: "ACCIÓN DE CONTACTO DIRECTO (UNO-A-UNO): NO es para newsletters ni para envíos masivos. Su única función es crear un correo personalizado para iniciar una conversación con una persona o entidad específica (candidatos, influencers, socios). Se activa con frases como 'escríbele a este influencer' o 'contacta con este candidato para una entrevista'.",

    parameters: {
      type: "object",
      properties: {
        recipient_type: {
          type: "string",
          enum: ["candidato", "colaborador", "socio", "influencer"],
          description: "El tipo de destinatario del correo de contacto."
        },
        purpose_of_outreach: {
          type: "string",
          description: "El propósito del contacto (ej: 'ofrecer puesto', 'proponer colaboración', 'solicitar entrevista')."
        },
        personalization_details: {
          type: "string",
          description: "Detalles específicos del destinatario para personalizar el correo (ej: 'trabajos previos', 'intereses compartidos'). Opcional."
        },
        call_to_action: {
          type: "string",
          description: "La llamada a la acción deseada (ej: 'responder con disponibilidad', 'visitar enlace')."
        }
      },
      required: ["recipient_type", "purpose_of_outreach", "call_to_action"]
    }
  }
};

export const vslWriterTool: Tool = {
  type: "function",
  function: {
    name: "vslWriter",
    category: "generation:sales",
    description: "Redacta una carta de ventas en video (VSL) persuasiva para tu producto, diseñada para mantener la atención y motivar a la compra.",
    parameters: {
      type: "object",
      properties: {
        product_service_name: {
          type: "string",
          description: "El nombre del producto o servicio para la VSL."
        },
        target_audience_problem: {
          type: "string",
          description: "El problema principal que tu producto resuelve para el público objetivo."
        },
        solution_benefits: {
          type: "array",
          items: { type: "string" },
          description: "Los beneficios clave de tu producto como solución."
        },
        call_to_action: {
          type: "string",
          description: "La llamada a la acción principal del video (ej: 'Haz clic aquí para comprar', 'Regístrate ahora')."
        },
        urgency_scarcity: {
          type: "boolean",
          description: "Indica si se debe incluir un factor de urgencia o escasez. Por defecto es falso.",
          default: false
        }
      },
      required: ["product_service_name", "target_audience_problem", "solution_benefits", "call_to_action"]
    }
  }
};

export const resumeScreenerTool: Tool = {
  type: "function",
  function: {
    name: "resumeScreener",
    category: "generation:hr",
    description: "Crea una herramienta para filtrar eficientemente currículums, definiendo criterios clave y preguntas de descarte.",
    parameters: {
      type: "object",
      properties: {
        job_title: {
          type: "string",
          description: "El título del puesto para el que se cribarán los currículums."
        },
        key_requirements: {
          type: "array",
          items: { type: "string" },
          description: "Requisitos clave del puesto (ej: '5 años de experiencia', 'dominio de Python', 'certificación PMP')."
        },
        red_flags: {
          type: "array",
          items: { type: "string" },
          description: "Factores de alerta o de descarte en un currículum. Opcional."
        }
      },
      required: ["job_title", "key_requirements"]
    }
  }
};

export const employeeOnboardTool: Tool = {
  type: "function",
  function: {
    name: "employeeOnboard",
    category: "generation:hr",
    description: "Crea un plan de integración (onboarding) personalizado para un nuevo empleado, cubriendo sus primeras semanas y objetivos.",
    parameters: {
      type: "object",
      properties: {
        employee_name: {
          type: "string",
          description: "El nombre del nuevo empleado."
        },
        role: {
          type: "string",
          description: "El puesto o rol del nuevo empleado."
        },
        first_day_tasks: {
          type: "array",
          items: { type: "string" },
          description: "Tareas clave para el primer día del empleado."
        },
        first_week_goals: {
          type: "array",
          items: { type: "string" },
          description: "Objetivos para la primera semana del empleado."
        },
        mentor_name: {
          type: "string",
          description: "El nombre del mentor asignado al nuevo empleado. Opcional."
        }
      },
      required: ["employee_name", "role", "first_day_tasks", "first_week_goals"]
    }
  }
};

export const interviewPlannerTool: Tool = {
  type: "function",
  function: {
    name: "interviewPlanner",
    category: "generation:hr",
    description: "Planifica una entrevista eficiente para un candidato potencial, incluyendo estructura, preguntas y criterios de evaluación.",
    parameters: {
      type: "object",
      properties: {
        job_title: {
          type: "string",
          description: "El título del puesto para el que se realiza la entrevista."
        },
        candidate_experience_level: {
          type: "string",
          enum: ["junior", "mid", "senior"],
          description: "Nivel de experiencia del candidato."
        },
        interview_focus_areas: {
          type: "array",
          items: { type: "string" },
          description: "Áreas clave a evaluar en la entrevista (ej: 'habilidades técnicas', 'resolución de problemas', 'adaptabilidad', 'cultura de empresa')."
        },
        interview_type: {
          type: "string",
          enum: ["inicial", "tecnica", "comportamiento", "final"],
          description: "Tipo de entrevista a planificar. Por defecto es 'inicial'.",
          default: "inicial"
        }
      },
      required: ["job_title", "candidate_experience_level", "interview_focus_areas"]
    }
  }
};

export const jobDescriptionWriterTool: Tool = {
  type: "function",
  function: {
    name: "jobDescriptionWriter",
    category: "generation:hr",
    description: "Crea una descripción de puesto precisa y atractiva para un candidato, detallando responsabilidades, requisitos y beneficios.",
    parameters: {
      type: "object",
      properties: {
        job_title: {
          type: "string",
          description: "El título del puesto de trabajo."
        },
        department: {
          type: "string",
          description: "El departamento al que pertenece el puesto."
        },
        responsibilities: {
          type: "array",
          items: { type: "string" },
          description: "Lista de responsabilidades principales del puesto."
        },
        requirements: {
          type: "array",
          items: { type: "string" },
          description: "Requisitos de experiencia, educación y habilidades para el puesto."
        },
        benefits: {
          type: "array",
          items: { type: "string" },
          description: "Beneficios y ventajas de trabajar en la empresa. Opcional."
        }
      },
      required: ["job_title", "department", "responsibilities", "requirements"]
    }
  }
};

export const linkedInOutreacherTool: Tool = {
  type: "function",
  function: {
    name: "linkedInOutreacher",
    category: "generation:business",
    description: "Genera un correo de contacto personalizado para conexiones de LinkedIn, ideal para networking, colaboraciones o prospección.",
    parameters: {
      type: "object",
      properties: {
        connection_name: {
          type: "string",
          description: "El nombre de la conexión de LinkedIn."
        },
        purpose: {
          type: "string",
          description: "El propósito del mensaje (ej: 'networking', 'propuesta de colaboración', 'presentación de servicio')."
        },
        mutual_interest_or_connection: {
          type: "string",
          description: "Un interés mutuo o conexión para personalizar el mensaje. Opcional."
        },
        call_to_action: {
          type: "string",
          description: "La acción deseada (ej: 'agendar llamada', 'intercambiar ideas')."
        }
      },
      required: ["connection_name", "purpose", "call_to_action"]
    }
  }
};

export const incentivePlanGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "incentivePlanGenerator",
    category: "generation:hr",
    description: "Crea un plan de incentivos eficaz para tu equipo o empleados, diseñado para motivar y recompensar el rendimiento. Usa esta herramienta para generar un plan de incentivos.",
    parameters: {
      type: "object",
      properties: {
        processType: {
          type: "string",
          enum: ["plan de incentivos"],
          description: "El tipo de proceso de RRHH a generar. Debe ser 'plan de incentivos'."
        },
        team_role: {
          type: "string",
          description: "El puesto o rol para el que se crea el plan de incentivos (ej: 'equipo de ventas', 'desarrolladores')."
        },
        department: {
          type: "string",
          description: "El departamento al que pertenece el equipo (ej: 'Ventas', 'Ingeniería')."
        },
        main_goal: {
          type: "string",
          description: "El objetivo principal del plan de incentivos (ej: 'aumentar ventas', 'mejorar retención de clientes')."
        },
        incentive_types: {
          type: "array",
          items: {
            type: "string"
          },
          description: "Una lista de los tipos de incentivos a incluir en el plan (ej: ['bonos trimestrales', 'comisiones', 'reconocimiento público'])."
        },
        // 💡 Nuevo campo añadido para texto largo
        additional_details: {
          type: "string",
          description: "Información extra o contexto detallado para el plan de incentivos."
        }
      },
      required: ["processType", "team_role", "main_goal", "incentive_types"]
    }
  }
};
// Herramientas Financieras y de Cálculo
export const marginCalculatorTool: Tool = {
  type: "function",
  function: {
    name: "marginCalculator",
    category: "calculation:finance",
    description: "Calcula márgenes y rentabilidad de productos de comercio electrónico, basándose en el costo y el precio de venta.",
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

export const financialReporterTool: Tool = {
  type: "function",
  function: {
    name: "financialReporter",
    category: "generation:finance",
    description: "Genera un informe financiero completo a partir de documentos PDF financieros o datos estructurados, destacando métricas clave.",
    parameters: {
      type: "object",
      properties: {
        financial_data_source: {
          type: "string",
          description: "Descripción de la fuente de datos financieros (ej: 'PDF del estado de resultados', 'hoja de cálculo de gastos')."
        },
        report_type: {
          type: "string",
          enum: ["ingresos_gastos", "flujo_caja", "balance_general"],
          description: "Tipo de informe financiero a generar. Por defecto es 'ingresos_gastos'.",
          default: "ingresos_gastos"
        },
        start_date: {
          type: "string",
          description: "Fecha de inicio del período del informe (formato YYYY-MM-DD)."
        },
        end_date: {
          type: "string",
          description: "Fecha de fin del período del informe (formato YYYY-MM-DD)."
        },
        key_metrics_to_highlight: {
          type: "array",
          items: { type: "string" },
          description: "Métricas específicas a destacar en el informe (ej: 'beneficio neto', 'margen bruto'). Opcional."
        }
      },
      required: ["financial_data_source", "start_date", "end_date"]
    }
  }
};

export const balanceSheetGeneratorTool: Tool = {
  type: "function",
  function: {
    name: "balanceSheetGenerator",
    category: "generation:finance",
    description: "Genera un balance financiero a partir de tu estado bancario o datos de activos y pasivos, proporcionando una instantánea de la salud financiera.",
    parameters: {
      type: "object",
      properties: {
        assets_data: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Nombre del activo (ej: 'Efectivo', 'Cuentas por cobrar')." },
              value: { type: "number", description: "Valor del activo." }
            },
            required: ["name", "value"]
          },
          description: "Lista de activos con sus valores."
        },
        liabilities_data: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Nombre del pasivo (ej: 'Cuentas por pagar', 'Préstamos bancarios')." },
              value: { type: "number", description: "Valor del pasivo." }
            },
            required: ["name", "value"]
          },
          description: "Lista de pasivos con sus valores."
        },
        report_date: {
          type: "string",
          description: "La fecha para la cual se genera el balance (formato YYYY-MM-DD). Por defecto es la fecha actual.",
          default: new Date().toISOString().split('T')[0]
        }
      },
      required: ["assets_data", "liabilities_data"]
    }
  }
};


// ✅ Exporta un array con TODAS las herramientas disponibles
export const allAvailableTools: Tool[] = [
  notionConnectTool,
  shopifyConnectTool,
  instagramConnectTool,
  facebookConnectTool,
  googleDriveConnectTool,
  googleCalendarConnectTool,
  gmailConnectTool,
  linkedinConnectTool,
  createShopifyProductTool,
  getShopifySalesSummaryTool,
  getShopifyOrdersTool,
  updateShopifyProductStockTool,
  updateShopifyProductPriceTool,
  getShopifyProductDetailsTool,
  searchShopifyProductTool,
  sendGmailEmailTool,
  listGmailEmailsTool,
  readGmailEmailTool,
  createGmailDraftTool,
  replyToGmailEmailTool,
  createGoogleCalendarEventTool,
  uploadGoogleDriveFileTool,
  listGoogleDriveFilesTool,
  shareGoogleDriveFileTool,
  createGoogleDriveFolderTool,
  getGoogleDriveFileDetailsTool,
  createNotionPageTool,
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
  // --- Nuevas Herramientas Integradas ---
  customerChatResponderTool,
  customerEmailResponderTool,
  commentResponderTool,
  supportReportCreatorTool,
  meetingNotesGeneratorTool,
  emailGeneratorTool,
  faqGeneratorTool,
  toneChangerTool,
  websiteTranslatorTool,
  productManualGeneratorTool,
  scheduleCreatorTool,
  studyHelperTool,
  mealPlannerTool,
  workoutPlannerTool,
  tripPlannerTool,
  birthdayOrganizerTool,
  removeBackgroundTool,
  imageGenerationTool,
  marketingBuddyTool,
  landingPageWriterTool,
  productPageOptimizerTool,
  popUpTextGeneratorTool,
  seoAuditorTool,
  shopifyStoreAnalyzerTool,
  brandGeneratorTool,
  marketingStrategyGeneratorTool,
  newsletterStrategyTool,
  emailNewsletterWriterTool,
  emailCalendarGeneratorTool,
  campaignEmailGeneratorTool,
  contentEmailGeneratorTool,
  welcomeFlowEmailGeneratorTool,
  postPurchaseFlowEmailGeneratorTool,
  abandonedCartEmailGeneratorTool,
  winBackFlowEmailGeneratorTool,
  facebookPostWriterTool,
  facebookAdsWriterTool,
  linkedInNukeTool,
  xPostGeneratorTool,
  tikTokWriterTool,
  reelsScriptWriterTool,
  socialMediaStrategyTool,
  advertorialWriterTool,
  viralTrendFinderTool,
  blogPostWriterTool,
  seoBlogWriterTool,
  youtubeScriptWriterTool,
  productDescriptionWriterTool,
  productLauncherTool,
  winningProductFinderTool,
  businessIdeaGeneratorTool,
  targetAudienceAnalyzerTool,
  competitorAnalyzerTool,
  proposalBuilderTool,
  salesContractGeneratorTool,
  coldCallingTool,
  closingCallScriptWriterTool,
  discoveryCallScriptWriterTool,
  coldEmailGeneratorTool,
  followUpEmailGeneratorTool,
  emailListBuilderTool,
  negotiationAdvisorTool,
  customerTestimonialTool,
  investorUpdatesEmailWriterTool,
  emailOutreachSenderTool,
  vslWriterTool,
  resumeScreenerTool,
  employeeOnboardTool,
  interviewPlannerTool,
  jobDescriptionWriterTool,
  linkedInOutreacherTool,
  incentivePlanGeneratorTool,
  marginCalculatorTool,
  profitLossCalculatorTool,
  roiCalculatorTool,
  salesForecasterTool,
  financialReporterTool,
  balanceSheetGeneratorTool,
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