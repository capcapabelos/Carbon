// lib/ai/tools/availableTools.ts

// ✅ ÚNICA FUENTE DE VERDAD: Definición de la interfaz Tool
export interface Tool {
  type: "function";
  function: {
    name: string; // Nombre único de la función (ej: "checkShopifyConnection")
    description: string; // Descripción en lenguaje natural para el LLM
    parameters: { // Schema JSON para los argumentos de la función
      type: "object";
      properties: {
        [key: string]: {
          type: "string" | "number" | "boolean" | "array" | "object";
          description: string;
          enum?: string[]; // Si el parámetro tiene valores predefinidos
          default?: string | number | boolean; // Permite un valor por defecto para el parámetro
          items?: { // Añade la propiedad 'items' para arrays
            type: "string" | "number" | "boolean" | "array" | "object";
            description?: string;
            enum?: string[];
            properties?: { [key: string]: any }; // Añade 'properties' para objetos dentro de arrays
            required?: string[];
          };
          properties?: { // Añade la propiedad 'properties' para objetos directos
            [key: string]: {
              type: "string" | "number" | "boolean" | "array" | "object";
              description: string;
              enum?: string[];
              default?: string | number | boolean; // También para propiedades anidadas si aplica
              items?: { // Permite items anidados también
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
      required?: string[]; // Parámetros obligatorios
    };
  };
}

// --- Definiciones de Herramientas de "Conexión Base" para tus 8 Aplicaciones ---

export const notionConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkNotionConnection",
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
    description: "Verifica si la integración con Instagram está activa. Permite al asistente acceder a datos de tu cuenta de Instagram Business o publicaciones. Útil para diagnosticar problemas de conexión a Instagram.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

export const facebookConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkFacebookConnection",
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
    description: "Crea un **nuevo producto** en tu tienda Shopify. Usa esta herramienta para **añadir productos** al catálogo, especificando su nombre, precio, descripción y una imagen (opcionalmente en Base64).",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "El nombre o título exacto del producto (ej: 'Camiseta de Algodón Orgánico')."
        },
        price: {
          type: "number",
          description: "El precio de venta del producto en la moneda predeterminada de la tienda (ej: 29.99). Debe ser un número."
        },
        description: {
          type: "string",
          description: "Una descripción detallada del producto (ej: 'Camiseta suave y transpirable, ideal para el verano. Fabricada con 100% algodón orgánico.')."
        },
        image_base64: {
          type: "string",
          description: "La imagen del producto en formato Base64, incluyendo el prefijo MIME (ej: 'data:image/jpeg;base64,...'). Este campo es opcional. NO NECESITAS PEDIR ESTO AL USUARIO; se gestiona automáticamente si adjunta un archivo."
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
    description: "Envía un **correo electrónico** a uno o varios destinatarios. Permite especificar asunto, cuerpo, CC, BCC y adjuntos. Usa esta herramienta para **mandar emails**.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Lista de direcciones de correo electrónico de los destinatarios principales." },
        subject: { type: "string", description: "El asunto del correo electrónico." },
        body: { type: "string", description: "El contenido del cuerpo del correo electrónico (puede ser HTML o texto plano)." },
        cc: { type: "array", items: { type: "string" }, description: "Lista opcional de direcciones de correo electrónico para copia (CC)." },
        bcc: { type: "array", items: { type: "string" }, description: "Lista opcional de direcciones de correo electrónico para copia oculta (BCC)." },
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
          description: "Lista opcional de archivos adjuntos. Cada objeto debe tener `filename` y `content` (base64)."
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
export const createGmailDraftTool: Tool = {
  type: "function",
  function: {
    name: "createGmailDraft",
    // Sugerencia de descripción mejorada:
    description: "Genera y guarda un **nuevo borrador de correo electrónico** en Gmail. Puedes especificar destinatarios, asunto, cuerpo y adjuntos. Esta herramienta es para **preparar un email para su revisión o envío posterior**, no lo envía directamente ni lo usa para responder a un hilo existente.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Lista de direcciones de correo electrónico de los destinatarios principales del borrador." },
        subject: { type: "string", description: "El asunto del borrador del correo." },
        body: { type: "string", description: "El contenido del cuerpo del borrador (puede ser HTML o texto plano)." },
        cc: { type: "array", items: { type: "string" }, description: "Lista opcional de direcciones de correo electrónico para copia (CC) del borrador." },
        bcc: { type: "array", items: { type: "string" }, description: "Lista opcional de direcciones de correo electrónico para copia oculta (BCC) del borrador." },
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
          description: "Lista opcional de archivos adjuntos para el borrador."
        },
      },
      required: ["to", "subject", "body"], // Agregado 'to', 'subject', 'body' como requeridos si siempre quieres que tengan estos campos
    },
  },
};

// Gmail: 5. Responder Email
export const replyToGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "replyToGmailEmail",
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
    description: "Sube un **archivo (documento o imagen)** a tu Google Drive. Usa esta herramienta para **guardar documentos** o **subir imágenes** a tu Drive. Requiere el nombre del archivo, su tipo MIME y el **contenido real del archivo codificado en Base64**.",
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
        // --- ¡CAMBIO CLAVE AQUÍ! ---
        content_base64: {
          type: "string",
          description: "El contenido del archivo codificado en Base64. **Es esencial que este sea el contenido binario del archivo adjunto, no un nombre de archivo ni una URL.** El asistente debe obtener este contenido del archivo adjunto proporcionado por el usuario."
        },
        // --- FIN CAMBIO CLAVE ---
        parent_folder_id: {
          type: "string",
          description: "El ID de la carpeta en Google Drive donde se subirá el archivo. Si no se proporciona, se subirá a la raíz de My Drive."
        },
      },
      // --- ¡CAMBIO CLAVE AQUÍ! Se añade content_base64 a los campos requeridos ---
      required: ["filename", "mime_type", "content_base64"]
    }
  }
};

// Drive: 2. Listar Archivos/Carpetas
export const listGoogleDriveFilesTool: Tool = {
  type: "function",
  function: {
    name: "listGoogleDriveFiles",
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
    description: "Crea una nueva página de Notion , pregunta por El **ID REAL y existente** de la base de datos o página padre en Notion donde se creará la nueva página, si el usurio no te lo dá (ej: 'c9f8d7b6-5e4c-3a2b-1d0e-9f8c7b6a5d4e'). **Este ID NO debe ser inventado; si no lo tienes, debes preguntar al usuario o buscarlo con otra herramienta.",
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
          description: "El ID REAL de la base de datos (para is_database_item: true) o el ID REAL de la página padre (para is_database_item: false) donde se creará la nueva página. Debe ser un formato UUID (ej: 'c9f8d7b6-5e4c-3a2b-1d0e-9f8c7b6a5d4e')."
        },
        is_database_item: {
          type: "boolean",
          description: "Establecer a 'true' si la nueva página es un elemento dentro de una base de datos. Por defecto es 'false'.",
          default: false
        },
        properties: {
          type: "object",
          description: "Un objeto JSON con las propiedades de la página si es un elemento de base de datos (ej: { 'Estado': { 'name': 'En progreso' } }). Las claves deben ser los nombres o IDs de las propiedades de la base de datos.",
        }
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
    description: "Crea y **publica un nuevo post de imagen o video** en tu perfil de Instagram Business. Requiere el **ID REAL de la página de Facebook asociada (UUID numérico)**. Si el usuario no proporciona un ID válido (ej. solo el nombre o una URL), el asistente debe intentar obtenerlo con 'listFacebookManagedPages' o, si no es posible, **preguntar al usuario por el ID numérico exacto**. Para el contenido del post, se prefiere usar **'image_base64' (inyectado automáticamente si hay un adjunto)** sobre 'media_url'.",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: {
          type: "string",
          description: "El ID REAL (UUID numérico) de la página de Facebook vinculada a la cuenta de Instagram Business. **Es crucial que sea un ID existente y que la integración tenga permisos.**"
        },
        media_url: {
          type: "string",
          description: "La URL de la imagen o video a publicar. Debe ser públicamente accesible y directa al archivo. **Usar solo si NO se proporciona 'image_base64'.**"
        },
        caption: {
          type: "string",
          description: "El texto del pie de foto (descripción) para el post de Instagram. Opcional."
        },
        is_video: {
          type: "boolean",
          description: "True si el medio es un video, falso si es una imagen. Por defecto es falso (imagen)."
        },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64 (incluyendo el prefijo data:...). **Importante: El asistente inyectará esto automáticamente si un archivo de imagen es adjuntado. NO PIDAS AL USUARIO ESTO directamete; asume que está disponible si adjunta un archivo.**"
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
    description: "Crea y **publica un nuevo post (texto, con enlace, imagen o video) en una página de Facebook que gestionas**. Requiere el **ID REAL de la página de Facebook (UUID numérico)**. Si el usuario no proporciona un ID válido (ej. solo el nombre o una URL), el asistente debe intentar obtenerlo con 'listFacebookManagedPages' o, si no es posible, **preguntar al usuario por el ID numérico exacto**. Si el post incluye una imagen/video, se prefiere usar **'image_base64' (inyectado automáticamente si hay un adjunto)** sobre 'image_url' o 'video_url'.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID REAL (UUID numérico) de la página de Facebook donde se publicará el post. **Es crucial que sea un ID existente y que la integración tenga permisos.**"
        },
        message: { type: "string", description: "El texto principal del post. Opcional." },
        link_url: { type: "string", description: "Una URL de enlace para adjuntar al post. Opcional." },
        image_url: { type: "string", description: "URL de la imagen. Debe ser públicamente accesible. **Usar solo si NO se proporciona 'image_base64'.**" },
        video_url: { type: "string", description: "URL del video. Debe ser públicamente accesible. **Usar solo si NO se proporciona 'image_base64'.**" },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen/video en formato Base64 (para publicaciones directas). **El asistente inyectará esto automáticamente si un archivo es adjuntado. NO PIDAS AL USUARIO ESTO directamete.**"
        }
      },
      required: ["page_id"] // Mensaje o medio serán validados en el endpoint
    }
  }
};

// Facebook: 2. Obtener Métricas de Página
export const getFacebookPageInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageInsights",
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
    description: "Crea y **publica un nuevo post de texto, con enlace o con imagen/video** en tu perfil personal o en una página de LinkedIn que gestionas. Requiere 'text_content' y 'visibility' para posts de texto simple. Si es un post en una organización, se necesita 'target_urn' (ID de la organización). Si el post incluye una imagen/video, se prefiere usar **'image_base64' (inyectado automáticamente si hay un adjunto)** sobre 'image_url'.",
    parameters: {
      type: "object",
      properties: {
        text_content: { type: "string", description: "El texto principal del post. Requerido para posts de solo texto." },
        visibility: { type: "string", enum: ["PUBLIC", "CONNECTIONS"], description: "La visibilidad del post. 'PUBLIC' para todos, 'CONNECTIONS' para tus conexiones. Por defecto es 'PUBLIC'." },
        target_urn: {
          type: "string",
          description: "El URN (ID) de la organización o perfil personal donde se publicará el post (ej: 'urn:li:organization:12345'). **Si no lo conoces, usa 'getLinkedInPersonalProfile' o 'listLinkedInManagedOrganizations' para obtenerlo, o pregunta al usuario.**"
        },
        share_url: { type: "string", description: "Una URL de enlace para adjuntar al post. Opcional." },
        image_url: { type: "string", description: "URL de la imagen. Debe ser públicamente accesible. **Usar solo si NO se proporciona 'image_base64'.**" },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64 (para publicaciones directas). **El asistente inyectará esto automáticamente si un archivo de imagen es adjuntado. NO PIDAS AL USUARIO ESTO directamete.**"
        }
      },
      // Requerir al menos 'text_content' o 'image_base64'/'image_url' en tu endpoint
      required: ["text_content", "visibility"] 
    }
  }
};

// LinkedIn: 2. Obtener Perfil Personal
export const getLinkedInPersonalProfileTool: Tool = {
  type: "function",
  function: {
    name: "getLinkedInPersonalProfile",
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
    description: "Lista las **páginas de empresa de LinkedIn que puedes gestionar** con tu cuenta. Útil para **obtener los URNs de las organizaciones** para publicaciones o detalles.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};


// ✅ Exporta un array con TODAS las herramientas disponibles
export const allAvailableTools: Tool[] = [
  notionConnectTool, //✅ 
  shopifyConnectTool, //✅
  instagramConnectTool, //✅
  facebookConnectTool, //✅
  googleDriveConnectTool, //✅
  googleCalendarConnectTool, //✅
  gmailConnectTool, //✅
  linkedinConnectTool, //✅
  createShopifyProductTool, //✅
  getShopifySalesSummaryTool, //✅
  getShopifyOrdersTool, //✅
  updateShopifyProductStockTool, //✅ solo acepta ID del producto 
  updateShopifyProductPriceTool, //✅ solo acepta ID del producto  //REFINAR COMPORTAMIENTO 
  getShopifyProductDetailsTool, //✅ solo acepta ID del producto
  searchShopifyProductTool, //✅
  sendGmailEmailTool, //✅
  listGmailEmailsTool, //✅ tenemos que añadir una accion para responder a emails de maner masiva y tnemeos que añadir un promt para cuadno el llm no encuntra herrmanenta no confunda al usurio diciendo que lo ha echo
  readGmailEmailTool, //✅ tenemos que mejorar mucho el refinecontext para que el llm sea capaz de enlazar los emnjsaes anteriores con la query actual y no se pierda por ejemplo , si yo le doy el correo de mi padre con typo y le digo dime el ultimo mensaje que me puso, y me dice que no encontro ninguno (porque hay un typo en el correo) y yo sin ningun contetxo le pongo en la siguiente query tan solo el correo bien sin ningun conettxo que es lo que haria el usurio, no va a llamar a la tool correcta porque le falta conexto enriquecido.
  createGmailDraftTool, //✅
  replyToGmailEmailTool, //❌
  // --- Nuevas herramientas de Google Calendar ---
  createGoogleCalendarEventTool,  //✅
  // --- Nuevas herramientas de Google Drive ---
  uploadGoogleDriveFileTool, //✅
  listGoogleDriveFilesTool, //✅
  shareGoogleDriveFileTool, //❌ necesita ID y permiso de lectua (verificar)
  createGoogleDriveFolderTool, //✅
  getGoogleDriveFileDetailsTool, //❌ necesita id del file o no lo encuentra
  // --- Nuevas herramientas de Notion ---
  createNotionPageTool, //✅ pero le tiens que dar la url de una pagina existente para que funciones
  updateNotionPageTool, //✅ igual 
  searchNotionTool,  //❌
  getNotionPageContentTool, //✅ necesitas a url de la pagina, hacer video tipo video de drive demostrando como se hace para que los usurios vean
  // --- Nuevas herramientas de Instagram ---
  createInstagramPostTool, //❌
  getInstagramPostInsightsTool, //❌
  // --- Nuevas herramientas de Facebook ---
  createFacebookPagePostTool, //❌
  getFacebookPageInsightsTool, //❌
  getFacebookPageDetailsTool, //❌
  listFacebookManagedPagesTool, //❌
  // --- Nuevas herramientas de LinkedIn ---
  createLinkedInPostTool, //❌
  getLinkedInPersonalProfileTool, //❌
  getLinkedInOrganizationDetailsTool, //❌
  listLinkedInManagedOrganizationsTool, //❌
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