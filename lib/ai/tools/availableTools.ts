// lib/ai/tools/availableTools.ts

// ✅ ÚNICA FUENTE DE VERDAD: Definición de la interfaz Tool
// Es CRÍTICO que 'type' sea el literal "function" para la validación de TypeScript y OpenAI.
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
    description: "Verifica si la integración con Notion está activa y el asistente puede interactuar con bases de datos o páginas.",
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
    description: "Verifica si la integración con Shopify está activa y el asistente puede interactuar con la tienda, productos o pedidos.",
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
    description: "Verifica si la integración con Instagram está activa y el asistente puede acceder a datos de la cuenta o publicaciones.",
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
    description: "Verifica si la integración con Facebook (páginas, anuncios, etc.) está activa y el asistente puede interactuar.",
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
    description: "Verifica si la integración con Google Drive está activa y el asistente puede gestionar archivos o carpetas.",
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
    description: "Verifica si la integración con Google Calendar está activa y el asistente puede gestionar eventos o calendarios.",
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
    description: "Verifica si la integración con Gmail está activa y el asistente puede gestionar correos electrónicos.",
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
    description: "Verifica si la integración con LinkedIn está activa y el asistente puede acceder a datos de perfil o publicaciones.",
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
    description: "Crea un nuevo producto en la tienda Shopify del usuario. Útil para añadir nuevos artículos al catálogo de la tienda con un nombre, precio, descripción, y opcionalmente una imagen. Si se proporciona una imagen, el LLM debe asegurarse de incluir el base64 de la misma.",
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
          description: "La imagen del producto en formato Base64, incluyendo el prefijo MIME (ej: 'data:image/jpeg;base64,...'). Este campo es opcional."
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
    description: "Obtiene un resumen de ventas de la tienda Shopify (ingresos totales, número de pedidos, valor medio de pedido) para un período de tiempo específico. Útil para informes rápidos de rendimiento y análisis financiero.",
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
    description: "Obtiene una lista de pedidos de la tienda Shopify, opcionalmente filtrados por estado o cantidad. Útil para la gestión y seguimiento de pedidos.",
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
    description: "Actualiza el nivel de inventario de un producto específico en Shopify. Requiere el ID numérico del producto y la nueva cantidad de stock.",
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
    description: "Actualiza el precio de venta de un producto específico en Shopify. Requiere el ID numérico del producto y el nuevo precio.",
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

// Shopify: 6. Publicar/Archivar Producto
export const publishShopifyProductTool: Tool = {
  type: "function",
  function: {
    name: "publishShopifyProduct",
    description: "Cambia el estado de publicación de un producto en Shopify (por ejemplo, publicarlo, ponerlo en borrador o archivarlo). Requiere el ID numérico del producto y el nuevo estado deseado.",
    parameters: {
      type: "object",
      properties: {
        productId: {
          type: "string",
          description: "El ID numérico único del producto de Shopify cuyo estado de publicación se desea cambiar."
        },
        status: {
          type: "string",
          description: "El nuevo estado de publicación del producto.",
          enum: ["active", "draft", "archived"] // Opciones de estado de Shopify
        }
      },
      required: ["productId", "status"]
    }
  }
};

// Shopify: 7. Cumplir Pedido
export const fulfillShopifyOrderTool: Tool = {
  type: "function",
  function: {
    name: "fulfillShopifyOrder",
    description: "Marca un pedido de Shopify como cumplido (enviado) y, opcionalmente, añade información de seguimiento. Requiere el ID numérico del pedido.",
    parameters: {
      type: "object",
      properties: {
        orderId: {
          type: "string",
          description: "El ID numérico único del pedido de Shopify que se desea cumplir."
        },
        trackingNumber: {
          type: "string",
          description: "El número de seguimiento para este cumplimiento. Opcional si el transportista no lo proporciona aún."
        },
        trackingCompany: {
          type: "string",
          description: "El nombre de la empresa de transporte (ej: 'Correos', 'DHL', 'UPS'). Opcional."
        }
      },
      required: ["orderId"]
    }
  }
};

// Shopify: 8. Obtener Detalles de Producto (Descripción del parámetro clarificada)
export const getShopifyProductDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getShopifyProductDetails",
    description: "Obtiene todos los detalles disponibles de un producto específico en Shopify. **Requiere el ID numérico único del producto de Shopify.** Útil para obtener información detallada sobre un artículo del catálogo.",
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
    description: "Busca productos en la tienda Shopify por su título o una parte de él. Devuelve una lista de productos que coinciden con la consulta, incluyendo sus IDs y nombres. Útil cuando se necesita encontrar un producto por su nombre para luego realizar otra acción.",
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
    description: "Envía un correo electrónico a uno o varios destinatarios. Incluye opciones para asunto, cuerpo, CC, BCC y adjuntos.",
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
    description: "Lista correos electrónicos de la bandeja de entrada o de una búsqueda específica. Permite filtrar por cadena de búsqueda o etiquetas.",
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
    description: "Lee el contenido completo de un correo electrónico específico. Requiere el ID único del correo.",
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
    description: "Crea un borrador de correo electrónico con destinatarios, asunto, cuerpo y adjuntos opcionales.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Lista de direcciones de correo electrónico de los destinatarios principales." },
        subject: { type: "string", description: "El asunto del borrador." },
        body: { type: "string", description: "El contenido del cuerpo del borrador (puede ser HTML o texto plano)." },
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
          description: "Lista opcional de archivos adjuntos."
        },
      },
      required: [],
    },
  },
};

// Gmail: 5. Responder Email
export const replyToGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "replyToGmailEmail",
    description: "Responde a un correo electrónico existente. Permite responder a todos los destinatarios originales.",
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

// Gmail: 6. Añadir Etiqueta a Email
export const addGmailLabelToEmailTool: Tool = {
  type: "function",
  function: {
    name: "addGmailLabelToEmail",
    description: "Añade una etiqueta a un correo electrónico específico. Requiere el ID del correo y el nombre de la etiqueta.",
    parameters: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "El ID del correo electrónico al que se desea añadir la etiqueta." },
        label_name: { type: "string", description: "El nombre de la etiqueta a añadir (ej. 'Importante', 'Trabajo')." },
      },
      required: ["email_id", "label_name"],
    },
  },
};

// Gmail: 7. Eliminar Etiqueta de Email
export const removeGmailLabelFromEmailTool: Tool = {
  type: "function",
  function: {
    name: "removeGmailLabelFromEmail",
    description: "Elimina una etiqueta de un correo electrónico específico. Requiere el ID del correo y el nombre de la etiqueta.",
    parameters: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "El ID del correo electrónico del que se desea eliminar la etiqueta." },
        label_name: { type: "string", description: "El nombre de la etiqueta a eliminar." },
      },
      required: ["email_id", "label_name"],
    },
  },
};

// Gmail: 8. Listar Etiquetas
export const listGmailLabelsTool: Tool = {
  type: "function",
  function: {
    name: "listGmailLabels",
    description: "Lista todas las etiquetas disponibles en la cuenta de Gmail del usuario.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
};

// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE GOOGLE CALENDAR ---

// Calendar: 1. Crear Evento
export const createGoogleCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "createGoogleCalendarEvent",
    description: "Crea un nuevo evento en el calendario principal del usuario de Google Calendar. Útil para agendar reuniones, citas o recordatorios.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "El título o resumen del evento (ej: 'Reunión con Cliente')."
        },
        start_time: {
          type: "string",
          description: "La fecha y hora de inicio del evento en formato ISO 8601 (ej: '2025-07-20T10:00:00Z' para UTC o '2025-07-20T10:00:00-05:00' para zona horaria específica)."
        },
        end_time: {
          type: "string",
          description: "La fecha y hora de fin del evento en formato ISO 8601. Debe ser posterior a start_time."
        },
        description: {
          type: "string",
          description: "Una descripción detallada del evento."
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

// Calendar: 2. Listar Eventos
export const listGoogleCalendarEventsTool: Tool = {
  type: "function",
  function: {
    name: "listGoogleCalendarEvents",
    description: "Lista los eventos del calendario principal del usuario de Google Calendar para un período de tiempo o una consulta específica. Útil para consultar la agenda.",
    parameters: {
      type: "object",
      properties: {
        time_min: {
          type: "string",
          description: "La fecha y hora de inicio mínima para filtrar eventos en formato ISO 8601 (ej: '2025-07-20T00:00:00Z'). Por defecto es la hora actual."
        },
        time_max: {
          type: "string",
          description: "La fecha y hora de fin máxima para filtrar eventos en formato ISO 8601 (ej: '2025-07-20T23:59:59Z'). Por defecto es 24 horas después de time_min."
        },
        query: {
          type: "string",
          description: "Una cadena de texto para buscar eventos por título, descripción o ubicación."
        },
        max_results: {
          type: "number",
          description: "El número máximo de eventos a devolver. Por defecto es 10.",
          default: 10
        },
      },
      required: []
    }
  }
};

// Calendar: 3. Actualizar Evento
export const updateGoogleCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "updateGoogleCalendarEvent",
    description: "Actualiza los detalles de un evento existente en el calendario principal de Google Calendar. Requiere el ID del evento y los campos a modificar.",
    parameters: {
      type: "object",
      properties: {
        event_id: {
          type: "string",
          description: "El ID único del evento a actualizar."
        },
        summary: {
          type: "string",
          description: "El nuevo título o resumen del evento."
        },
        start_time: {
          type: "string",
          description: "La nueva fecha y hora de inicio en formato ISO 8601."
        },
        end_time: {
          type: "string",
          description: "La nueva fecha y hora de fin en formato ISO 8601."
        },
        description: {
          type: "string",
          description: "La nueva descripción del evento."
        },
        location: {
          type: "string",
          description: "La nueva ubicación del evento."
        },
        attendees: {
          type: "array",
          items: {
            type: "string"
          },
          description: "Lista actualizada de direcciones de correo electrónico de los asistentes."
        },
      },
      required: ["event_id"] // Requiere al menos el ID, los demás son opcionales para la actualización
    }
  }
};

// Calendar: 4. Eliminar Evento
export const deleteGoogleCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "deleteGoogleCalendarEvent",
    description: "Elimina un evento específico del calendario principal del usuario de Google Calendar. Requiere el ID del evento.",
    parameters: {
      type: "object",
      properties: {
        event_id: {
          type: "string",
          description: "El ID único del evento a eliminar."
        }
      },
      required: ["event_id"]
    }
  }
};


// --- DEFINICIONES DE HERRAMIENTAS DE ACCIÓN DE GOOGLE DRIVE ---

// Drive: 1. Subir Archivo
export const uploadGoogleDriveFileTool: Tool = {
  type: "function",
  function: {
    name: "uploadGoogleDriveFile",
    description: "Sube un archivo (documento o imagen) a Google Drive del usuario. Este asistente gestionará automáticamente la extracción del contenido del archivo adjunto proporcionado por el usuario. **NO NECESITAS PEDIR AL USUARIO EL CONTENIDO BASE64, NI INTENTAR GENERARLO.** Simplemente usa esta herramienta si el usuario ha adjuntado un archivo y su intención es subirlo a Drive. Proporciona el `filename`, `mime_type` (si puedes inferirlo del adjunto) y opcionalmente el `parent_folder_id`.",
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
        // ⭐ ¡IMPORTANTE! content_base64 ya no está aquí como un parámetro que el LLM deba generar.
        // Se gestiona mediante la inyección en askCore.ts
      },
      required: ["filename", "mime_type"] // Solo estos son requeridos para que el LLM llame a la función
    }
  }
};

// Drive: 2. Listar Archivos/Carpetas
export const listGoogleDriveFilesTool: Tool = {
  type: "function",
  function: {
    name: "listGoogleDriveFiles",
    description: "Lista archivos y carpetas en Google Drive del usuario. Se puede filtrar por consulta, tipo MIME o un ID de carpeta específica. Útil para buscar documentos o ver contenido de carpetas.",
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
    description: "Comparte un archivo o carpeta en Google Drive con una persona específica, otorgándole un rol (lector, editor, comentador).",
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
    description: "Crea una nueva carpeta en Google Drive. Opcionalmente, puede especificar una carpeta padre.",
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
    description: "Obtiene detalles completos de un archivo o carpeta específica en Google Drive, incluyendo su URL de visualización web.",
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
  publishShopifyProductTool,
  fulfillShopifyOrderTool,
  getShopifyProductDetailsTool,
  searchShopifyProductTool,
  sendGmailEmailTool,
  listGmailEmailsTool,
  readGmailEmailTool,
  createGmailDraftTool,
  replyToGmailEmailTool,
  addGmailLabelToEmailTool,
  removeGmailLabelFromEmailTool,
  listGmailLabelsTool,
  // --- Nuevas herramientas de Google Calendar ---
  createGoogleCalendarEventTool,
  listGoogleCalendarEventsTool,
  updateGoogleCalendarEventTool,
  deleteGoogleCalendarEventTool,
  // --- Nuevas herramientas de Google Drive ---
  uploadGoogleDriveFileTool,
  listGoogleDriveFilesTool,
  shareGoogleDriveFileTool,
  createGoogleDriveFolderTool,
  getGoogleDriveFileDetailsTool,
];