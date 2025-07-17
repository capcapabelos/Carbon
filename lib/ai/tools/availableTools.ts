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


// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA NOTION ---

// Notion: 1. Crear Página
export const createNotionPageTool: Tool = {
  type: "function",
  function: {
    name: "createNotionPage",
    description: "Crea una nueva página en Notion. Se puede crear como página independiente o como un elemento dentro de una base de datos existente. Es OBLIGATORIO proporcionar el ID de la página o base de datos padre (parent_id) donde se creará la nueva página.",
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
          // ⭐ CAMBIO QUIRÚRGICO en la descripción: Eliminar el placeholder literal y enfatizar UUID.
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
    description: "Actualiza el contenido o las propiedades de una página existente en Notion. Requiere el ID de la página y los datos a actualizar.",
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
          // additionalProperties: true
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
    description: "Busca **contenido existente** (páginas o bases de datos) en Notion por título o una palabra clave. Útil para encontrar información o verificar si un documento ya existe. NO usar para crear contenido nuevo.",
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
    description: "Obtiene el contenido de una página específica de Notion como texto plano o Markdown. Útil para leer notas, documentos o descripciones.",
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
    description: "Crea y publica un nuevo post de imagen o video en un perfil de Instagram Business vinculado a una página de Facebook. Se requiere el ID de la página de Facebook asociada y la URL del medio o el base64 de la imagen. La URL debe ser pública.",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: {
          type: "string",
          description: "El ID de la página de Facebook a la que está vinculada la cuenta de Instagram Business. Se puede obtener con listFacebookManagedPages."
        },
        media_url: {
          type: "string",
          description: "La URL de la imagen o video a publicar. Esta URL debe ser públicamente accesible. Opcional si se proporciona image_base64."
        },
        caption: {
          type: "string",
          description: "El texto del pie de foto (descripción) para el post de Instagram. Opcional."
        },
        is_video: {
          type: "boolean",
          description: "True si el medio es un video, falso si es una imagen. Por defecto es falso (imagen).",
          default: false
        },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64. Útil si la imagen se carga directamente desde el usuario y no desde una URL pública. El asistente inyectará esto automáticamente si un archivo es adjuntado. NO NECESITAS PEDIR AL USUARIO ESTO."
        }
      },
      required: ["facebook_page_id"] // media_url o image_base64 serán validados en el endpoint
    }
  }
};

// Instagram: 2. Obtener Métricas de Publicación
export const getInstagramPostInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getInstagramPostInsights",
    description: "Obtiene métricas y estadísticas de rendimiento para un post específico de Instagram (ej: likes, comentarios, alcance, impresiones). Requiere el ID del post de Instagram (media_id) y el ID de la página de Facebook asociada.",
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
          // ⭐ CORRECCIÓN QUIRÚRGICA: Eliminar la propiedad 'default' aquí
          // default: ["likes", "comments_count", "reach", "impressions"] 
        }
      },
      required: ["instagram_media_id", "facebook_page_id"]
    }
  }
};

// Instagram: 3. Obtener Perfil de Negocio
export const getInstagramBusinessProfileTool: Tool = {
  type: "function",
  function: {
    name: "getInstagramBusinessProfile",
    description: "Obtiene información básica de la cuenta de Instagram Business vinculada a una página de Facebook (ej: nombre de usuario, biografía, recuento de seguidores, ID de la cuenta de Instagram).",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: {
          type: "string",
          description: "El ID de la página de Facebook a la que está vinculada la cuenta de Instagram Business."
        }
      },
      required: ["facebook_page_id"]
    }
  }
};

// Instagram: 4. Listar Publicaciones Recientes
export const listInstagramRecentPostsTool: Tool = {
  type: "function",
  function: {
    name: "listInstagramRecentPosts",
    description: "Lista las publicaciones más recientes de una cuenta de Instagram Business vinculada a una página de Facebook. Útil para ver el historial de contenido publicado.",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: {
          type: "string",
          description: "El ID de la página de Facebook a la que está vinculada la cuenta de Instagram Business."
        },
        limit: {
          type: "number",
          description: "El número máximo de publicaciones a devolver. Por defecto es 10.",
          default: 10
        }
      },
      required: ["facebook_page_id"]
    }
  }
};

// --- NUEVAS DEFINICIONES DE HERRAMIENTAS DE ACCIÓN PARA FACEBOOK ---

// Facebook: 1. Publicar Post en Página
export const createFacebookPagePostTool: Tool = {
  type: "function",
  function: {
    name: "createFacebookPagePost",
    description: "Crea y publica un nuevo post de texto, imagen o video en una página de Facebook gestionada por el usuario. Se requiere el ID de la página.",
    parameters: {
      type: "object",
      properties: {
        page_id: {
          type: "string",
          description: "El ID de la página de Facebook donde se publicará el post. Se puede obtener con listFacebookManagedPages."
        },
        message: {
          type: "string",
          description: "El texto principal del post."
        },
        link_url: {
          type: "string",
          description: "Una URL para adjuntar al post. Opcional."
        },
        image_url: {
          type: "string",
          description: "La URL de una imagen para adjuntar al post. Debe ser públicamente accesible. Opcional si se proporciona image_base64."
        },
        video_url: {
          type: "string",
          description: "La URL de un video para adjuntar al post. Debe ser públicamente accesible. Opcional."
        },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64. Útil si la imagen se carga directamente desde el usuario y no desde una URL pública. El asistente inyectará esto automáticamente si un archivo es adjuntado. NO NECESITAS PEDIR AL USUARIO ESTO."
        }
      },
      required: ["page_id", "message"]
    }
  }
};

// Facebook: 2. Obtener Métricas de Página

  export const getFacebookPageInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageInsights",
    description: "Obtiene métricas de rendimiento para una página específica de Facebook (ej: fans, alcance, impresiones). Requiere el ID de la página.",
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
          // ⭐ CORRECCIÓN QUIRÚRGICA: Eliminar la propiedad 'default' aquí
          // default: ["page_fans", "page_impressions", "page_post_engagements"]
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
    description: "Obtiene detalles básicos de una página de Facebook gestionada por el usuario (ej: nombre, categoría, URL). Requiere el ID de la página.",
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
    description: "Lista todas las páginas de Facebook que el usuario puede gestionar con su cuenta conectada. Útil para obtener los IDs de página antes de realizar otras acciones.",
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
    description: "Crea una nueva publicación en LinkedIn. Se puede publicar en el perfil personal o en una página de empresa. Incluye texto, y opcionalmente una URL o una imagen (adjunta por el usuario).",
    parameters: {
      type: "object",
      properties: {
        text_content: {
          type: "string",
          description: "El contenido principal del post de LinkedIn."
        },
        visibility: {
          type: "string",
          enum: ["PUBLIC", "CONNECTIONS"], // Más opciones si la API lo permite
          description: "La visibilidad del post ('PUBLIC' para todos, 'CONNECTIONS' para conexiones). Por defecto es 'PUBLIC'.",
          default: "PUBLIC"
        },
        target_urn: {
          type: "string",
          description: "El URN del perfil personal (ej: 'urn:li:person:YOUR_ID') o de la página de empresa (ej: 'urn:li:organization:YOUR_ORG_ID') donde se publicará. Si no se proporciona, se intentará publicar en el perfil personal del usuario autenticado. Se puede obtener el URN de las herramientas 'getLinkedInPersonalProfile' o 'listLinkedInManagedOrganizations'."
        },
        share_url: {
          type: "string",
          description: "Una URL para adjuntar al post. Opcional."
        },
        image_url: {
          type: "string",
          description: "La URL de una imagen a adjuntar al post. Debe ser públicamente accesible. Opcional si se proporciona image_base64. LinkedIn requiere que las imágenes estén previamente subidas a un servicio accesible por URL."
        },
        image_base64: {
          type: "string",
          description: "El contenido de la imagen en formato Base64. El asistente inyectará esto automáticamente si un archivo es adjuntado. Este será procesado por el endpoint para subir la imagen a LinkedIn antes de crear el post. NO NECESITAS PEDIR AL USUARIO ESTO."
        }
      },
      required: ["text_content"]
    }
  }
};

// LinkedIn: 2. Obtener Perfil Personal
export const getLinkedInPersonalProfileTool: Tool = {
  type: "function",
  function: {
    name: "getLinkedInPersonalProfile",
    description: "Obtiene información básica del perfil personal de LinkedIn del usuario autenticado (ej: ID, nombre, apellido, foto de perfil). Útil para obtener el URN del perfil para publicaciones.",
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
    description: "Obtiene detalles de una página de empresa específica de LinkedIn (ej: nombre, URL, número de seguidores, ID de la organización). Requiere el ID de la organización (URN).",
    parameters: {
      type: "object",
      properties: {
        organization_urn: { // Cambiado a URN para consistencia con LinkedIn API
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
    description: "Lista las páginas de empresa de LinkedIn que el usuario puede gestionar con su cuenta conectada. Útil para obtener los URNs de las organizaciones para publicaciones o detalles.",
    parameters: {
      type: "object",
      properties: {},
      required: []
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
  // --- Nuevas herramientas de Notion ---
  createNotionPageTool,
  updateNotionPageTool,
  searchNotionTool,
  getNotionPageContentTool,
  // --- Nuevas herramientas de Instagram ---
  createInstagramPostTool,
  getInstagramPostInsightsTool,
  getInstagramBusinessProfileTool,
  listInstagramRecentPostsTool,
  // --- Nuevas herramientas de Facebook ---
  createFacebookPagePostTool,
  getFacebookPageInsightsTool,
  getFacebookPageDetailsTool,
  listFacebookManagedPagesTool,
  // --- Nuevas herramientas de LinkedIn ---
  createLinkedInPostTool,
  getLinkedInPersonalProfileTool,
  getLinkedInOrganizationDetailsTool,
  listLinkedInManagedOrganizationsTool,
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