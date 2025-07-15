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

// ⭐ NUEVA HERRAMIENTA: Shopify - Buscar Productos por Nombre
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
  searchShopifyProductTool, // ¡Añadida la nueva herramienta de búsqueda!
];