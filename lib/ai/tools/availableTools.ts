// lib/ai/tools/availableTools.ts

export interface Tool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: {
        [key: string]: {
          type: "string" | "number" | "boolean" | "array" | "object";
          description: string;
          enum?: string[];
        };
      };
      required?: string[];
    };
  };
}

// --- Herramientas de "Conexión Base" para tus 8 Aplicaciones ---

// 1. Notion
export const notionConnectTool: Tool = {
  type: "function",
  function: {
    name: "checkNotionConnection",
    description: "Verifica si la integración con Notion está activa y el asistente puede interactuar con bases de datos o páginas.",
    parameters: {
      type: "object",
      properties: {}, // No necesita parámetros
      required: []
    }
  }
};

// 2. Shopify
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

// 3. Instagram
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

// 4. Facebook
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

// 5. Google Drive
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

// 6. Google Calendar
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

// 7. Gmail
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

// 8. LinkedIn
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

// Exporta un array con todas las herramientas disponibles
export const allAvailableTools: Tool[] = [
  notionConnectTool,
  shopifyConnectTool,
  instagramConnectTool,
  facebookConnectTool,
  googleDriveConnectTool,
  googleCalendarConnectTool,
  gmailConnectTool,
  linkedinConnectTool,
];