// lib/ai/tools/availableTools.ts

// ✅ ÚNICA FUENTE DE VERDAD: Definición de la interfaz Tool
export interface Tool {
  type: "function";
  function: {
    name: string;
    description: string;
    category: string;
    parameters: {
      type: "object";
      properties: {
        [key: string]: {
          type: "string" | "number" | "boolean" | "array" | "object";
          description: string;
          enum?: string[];
          default?: string | number | boolean;
          items?: any;
          properties?: any;
        };
      };
      required?: string[];
    };
  };
}

// ==========================================
// SHOPIFY TOOLS (7 tools)
// ==========================================

export const createShopifyProductTool: Tool = {
  type: "function",
  function: {
    name: "createShopifyProduct",
    category: "action:shopify",
    description: "SHOPIFY API TOOL: Creates a new product in store. Activated by 'create product', 'add product' phrases.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Product name (e.g., 'Cotton T-Shirt')" },
        price: { type: "number", description: "Sale price (e.g., 25.99)" },
        description: { type: "string", description: "Detailed product description" }
      },
      required: ["name", "price", "description"]
    }
  }
};

export const getShopifySalesSummaryTool: Tool = {
  type: "function",
  function: {
    name: "getShopifySalesSummary",
    category: "query:shopify",
    description: "Retrieve sales summary: revenue, orders, average order value. Periods: today, yesterday, last 7 days, this/last month/year.",
    parameters: {
      type: "object",
      properties: {
        period: {
          type: "string",
          description: "Time period for summary",
          enum: ["hoy", "ayer", "últimos 7 días", "este mes", "el mes pasado", "este año", "el año pasado"]
        }
      },
      required: ["period"]
    }
  }
};

export const getShopifyOrdersTool: Tool = {
  type: "function",
  function: {
    name: "getShopifyOrders",
    category: "query:shopify",
    description: "Retrieve order list. Filter by status: open, closed, cancelled, unfulfilled, fulfilled.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          description: "Order status filter",
          enum: ["any", "open", "closed", "cancelled", "unfulfilled", "fulfilled"]
        },
        limit: { type: "number", description: "Max orders to return (default: 5)" }
      },
      required: []
    }
  }
};

export const updateShopifyProductStockTool: Tool = {
  type: "function",
  function: {
    name: "updateShopifyProductStock",
    category: "action:shopify",
    description: "Update inventory level of existing product. Requires product ID and new stock quantity.",
    parameters: {
      type: "object",
      properties: {
        productId: { type: "string", description: "Shopify product ID (e.g., '12345678901234')" },
        newStock: { type: "number", description: "New stock quantity (non-negative integer)" }
      },
      required: ["productId", "newStock"]
    }
  }
};

export const updateShopifyProductPriceTool: Tool = {
  type: "function",
  function: {
    name: "updateShopifyProductPrice",
    category: "action:shopify",
    description: "Update product selling price. Requires numeric product ID and new price.",
    parameters: {
      type: "object",
      properties: {
        productId: { type: "string", description: "Shopify product ID" },
        newPrice: { type: "number", description: "New sale price (positive number)" }
      },
      required: ["productId", "newPrice"]
    }
  }
};

export const getShopifyProductDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getShopifyProductDetails",
    category: "query:shopify",
    description: "Retrieve all details for specific product. Requires unique numeric product ID.",
    parameters: {
      type: "object",
      properties: {
        productId: { type: "string", description: "Shopify product ID (not product name)" }
      },
      required: ["productId"]
    }
  }
};

export const searchShopifyProductTool: Tool = {
  type: "function",
  function: {
    name: "searchShopifyProduct",
    category: "query:shopify",
    description: "Search products by title. Returns list with IDs and names.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Full or partial product title to search" }
      },
      required: ["query"]
    }
  }
};

// ==========================================
// GMAIL TOOLS (4 tools)
// ==========================================

export const sendGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "sendGmailEmail",
    category: "action:gmail",
    description: "Send professional emails. CRITICAL: If user is vague, model MUST draft complete subject and body.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Recipient emails ['contact@company.com']" },
        subject: { type: "string", description: "Email subject. Generate if not provided." },
        body: { type: "string", description: "Complete email content. Draft professionally if user brief." },
        cc: { type: "array", items: { type: "string" }, description: "CC recipients (optional)" },
        bcc: { type: "array", items: { type: "string" }, description: "BCC recipients (optional)" },
        attachments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              filename: { type: "string", description: "File name with extension" },
              content: { type: "string", description: "Base64 encoded file content" }
            },
            required: ["filename", "content"]
          },
          description: "Optional attachments"
        }
      },
      required: ["to", "subject", "body"]
    }
  }
};

export const listGmailEmailsTool: Tool = {
  type: "function",
  function: {
    name: "listGmailEmails",
    category: "query:gmail",
    description: "List emails from inbox. Filter by search string or labels.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: 'Search string (e.g., "from:sender@example.com", "subject:meeting")' },
        max_results: { type: "number", description: "Max emails to return (default: 10)", default: 10 },
        labels: { type: "array", items: { type: "string" }, description: 'Filter labels ["INBOX", "UNREAD"]' }
      },
      required: []
    }
  }
};

export const readGmailEmailTool: Tool = {
  type: "function",
  function: {
    name: "readGmailEmail",
    category: "query:gmail",
    description: "Read full email content. Requires unique email ID.",
    parameters: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "Unique email ID to read" }
      },
      required: ["email_id"]
    }
  }
};

export const createGmailDraftTool: Tool = {
  type: "function",
  function: {
    name: "createGmailDraft",
    category: "action:gmail",
    description: "GMAIL ACTION: Creates and saves email draft in Gmail. Interacts with Gmail API.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Draft recipients" },
        subject: { type: "string", description: "Draft subject" },
        body: { type: "string", description: "Draft message body" },
        cc: { type: "array", items: { type: "string" }, description: "CC recipients (optional)" },
        bcc: { type: "array", items: { type: "string" }, description: "BCC recipients (optional)" }
      },
      required: ["to", "subject", "body"]
    }
  }
};

// ==========================================
// GOOGLE CALENDAR TOOLS (1 tool)
// ==========================================

export const createGoogleCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "createGoogleCalendarEvent",
    category: "action:calendar",
    description: "Create event or reminder in Google calendar. Schedule meetings, appointments, alerts.",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Event title (e.g., 'Client Meeting')" },
        start_time: { type: "string", description: "Start date/time ISO 8601 (e.g., '2025-07-20T10:00:00Z')" },
        end_time: { type: "string", description: "End date/time ISO 8601 (must be after start_time)" },
        description: { type: "string", description: "Detailed event description" },
        location: { type: "string", description: "Physical or virtual location" },
        attendees: { type: "array", items: { type: "string" }, description: "Attendee email addresses" }
      },
      required: ["summary", "start_time", "end_time"]
    }
  }
};

// ==========================================
// GOOGLE DRIVE TOOLS (4 tools)
// ==========================================

export const uploadGoogleDriveFileTool: Tool = {
  type: "function",
  function: {
    name: "uploadGoogleDriveFile",
    category: "action:drive",
    description: "Upload file to Google Drive. Requires filename and MIME type.",
    parameters: {
      type: "object",
      properties: {
        filename: { type: "string", description: "File name in Drive (e.g., 'Monthly Report.pdf')" },
        mime_type: { type: "string", description: "MIME type (e.g., 'application/pdf', 'image/png')" },
        parent_folder_id: { type: "string", description: "Drive folder ID (optional, defaults to root)" }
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
    description: "List Drive files/folders. Search by query, type, or folder.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: 'Search string (e.g., \'name contains "report"\')' },
        mime_type: { type: "string", description: "Filter by MIME type" },
        folder_id: { type: "string", description: "Specific folder ID to list" },
        max_results: { type: "number", description: "Max results (default: 10)", default: 10 }
      },
      required: []
    }
  }
};

export const shareGoogleDriveFileTool: Tool = {
  type: "function",
  function: {
    name: "shareGoogleDriveFile",
    category: "action:drive",
    description: "Share Drive file/folder with permissions: viewer, editor, commenter.",
    parameters: {
      type: "object",
      properties: {
        file_id: { type: "string", description: "File/folder ID to share" },
        recipient_email: { type: "string", description: "Recipient email address" },
        role: { type: "string", description: "Permission role", enum: ["reader", "writer", "commenter"] }
      },
      required: ["file_id", "recipient_email", "role"]
    }
  }
};

export const createGoogleDriveFolderTool: Tool = {
  type: "function",
  function: {
    name: "createGoogleDriveFolder",
    category: "action:drive",
    description: "Create new folder in Google Drive. Optional parent folder.",
    parameters: {
      type: "object",
      properties: {
        folder_name: { type: "string", description: "New folder name" },
        parent_folder_id: { type: "string", description: "Parent folder ID (optional)" }
      },
      required: ["folder_name"]
    }
  }
};

// ==========================================
// NOTION TOOLS (4 tools)
// ==========================================

export const createNotionPageTool: Tool = {
  type: "function",
  function: {
    name: "createNotionPage",
    category: "action:notion",
    description: "NOTION API: Create new page. Activated by 'create page in Notion', 'add note in Notion'.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Page title" },
        content: {
          type: "array",
          items: { type: "string", description: "Text block with Markdown" },
          description: "Page content as LIST OF BLOCKS with Markdown syntax"
        },
        parent_id: { type: "string", description: "Parent database/page ID" }
      },
      required: ["title", "content"]
    }
  }
};

export const updateNotionPageTool: Tool = {
  type: "function",
  function: {
    name: "updateNotionPage",
    category: "action:notion",
    description: "Update Notion page content or properties. Requires page ID.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page ID (32-char UUID)" },
        new_content: { type: "string", description: "New content in Markdown (appends to existing)" },
        properties_to_update: { type: "object", description: "Page properties to update (JSON)" }
      },
      required: ["page_id"]
    }
  }
};

export const searchNotionTool: Tool = {
  type: "function",
  function: {
    name: "searchNotion",
    category: "query:notion",
    description: "Search existing Notion pages/databases by title or keyword.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search term" },
        filter_property: {
          type: "string",
          enum: ["page", "database", "all"],
          description: "Object type: page, database, or all (default: all)"
        }
      },
      required: ["query"]
    }
  }
};

export const getNotionPageContentTool: Tool = {
  type: "function",
  function: {
    name: "getNotionPageContent",
    category: "query:notion",
    description: "Retrieve Notion page content as text or Markdown.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Notion page ID" }
      },
      required: ["page_id"]
    }
  }
};

// ==========================================
// INSTAGRAM TOOLS (2 tools)
// ==========================================

export const createInstagramPostTool: Tool = {
  type: "function",
  function: {
    name: "createInstagramPost",
    category: "action:instagram",
    description: "INSTAGRAM POST: CREATE and PUBLISH image/video post. Commands: 'post photo', 'create post'.",
    parameters: {
      type: "object",
      properties: {
        facebook_page_id: { type: "string", description: "Facebook Page ID linked to Instagram Business" },
        media_url: { type: "string", description: "Image/video URL (if not using base64)" },
        caption: { type: "string", description: "Post caption (optional)" },
        is_video: { type: "boolean", description: "True if video, false if image (default: false)" },
        image_base64: { type: "string", description: "Image in Base64 (system-managed)" }
      },
      required: ["facebook_page_id"]
    }
  }
};

export const getInstagramPostInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getInstagramPostInsights",
    category: "query:instagram",
    description: "Retrieve Instagram post metrics: likes, comments, reach, impressions.",
    parameters: {
      type: "object",
      properties: {
        instagram_media_id: { type: "string", description: "Instagram post (media) ID" },
        facebook_page_id: { type: "string", description: "Linked Facebook Page ID" },
        metric_types: {
          type: "array",
          items: { type: "string" },
          description: "Metrics list: likes, comments_count, reach, impressions"
        }
      },
      required: ["instagram_media_id", "facebook_page_id"]
    }
  }
};

// ==========================================
// FACEBOOK TOOLS (4 tools)
// ==========================================

export const createFacebookPagePostTool: Tool = {
  type: "function",
  function: {
    name: "createFacebookPagePost",
    category: "action:facebook",
    description: "FACEBOOK POST: Publish post on Facebook Page. Requires real Page ID.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Facebook Page ID (UUID)" },
        message: { type: "string", description: "Post text (optional)" },
        link_url: { type: "string", description: "Link URL (optional)" },
        image_url: { type: "string", description: "Image URL (if not base64)" },
        video_url: { type: "string", description: "Video URL (if not base64)" },
        image_base64: { type: "string", description: "Image/video in Base64 (auto-injected)" }
      },
      required: ["page_id"]
    }
  }
};

export const getFacebookPageInsightsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageInsights",
    category: "query:facebook",
    description: "FACEBOOK METRICS: Retrieve Page performance data (followers, reach). NOT for content creation.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Facebook Page ID" },
        metric_types: {
          type: "array",
          items: { type: "string" },
          description: "Metrics: page_fans, page_impressions, page_post_engagements"
        },
        period: {
          type: "string",
          enum: ["day", "week", "days_28", "lifetime"],
          description: "Time period (default: day)"
        }
      },
      required: ["page_id"]
    }
  }
};

export const getFacebookPageDetailsTool: Tool = {
  type: "function",
  function: {
    name: "getFacebookPageDetails",
    category: "query:facebook",
    description: "Retrieve Facebook Page details: name, category, URL.",
    parameters: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Facebook Page ID" }
      },
      required: ["page_id"]
    }
  }
};

export const listFacebookManagedPagesTool: Tool = {
  type: "function",
  function: {
    name: "listFacebookManagedPages",
    category: "query:facebook",
    description: "List all Facebook Pages you manage. Get Page IDs for actions.",
    parameters: {
      type: "object",
      properties: {},
      required: []
    }
  }
};

// ==========================================
// OUTLOOK TOOLS (3 tools)
// ==========================================

export const sendOutlookEmailTool: Tool = {
  type: "function",
  function: {
    name: "sendOutlookEmail",
    category: "action:outlook",
    description: "Send Outlook/Microsoft 365 email. CRITICAL: Model MUST generate subject and body if not provided.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email address" },
        subject: { type: "string", description: "Email subject (must be generated if missing)" },
        body: { type: "string", description: "Complete message body (must be generated if vague)" }
      },
      required: ["to", "subject", "body"]
    }
  }
};

export const createOutlookCalendarEventTool: Tool = {
  type: "function",
  function: {
    name: "createOutlookCalendarEvent",
    category: "action:outlook",
    description: "Create Outlook/Microsoft 365 calendar event. Schedule meetings/appointments.",
    parameters: {
      type: "object",
      properties: {
        subject: { type: "string", description: "Event title" },
        content: { type: "string", description: "Event description" },
        startDateTime: { type: "string", description: "Start date/time ISO 8601" },
        endDateTime: { type: "string", description: "End date/time ISO 8601 (after start)" },
        attendees: { type: "array", items: { type: "string" }, description: "Attendee emails" }
      },
      required: ["subject", "startDateTime", "endDateTime"]
    }
  }
};

export const listOutlookEmailsTool: Tool = {
  type: "function",
  function: {
    name: "listOutlookEmails",
    category: "query:outlook",
    description: "List Outlook inbox emails. Filter by status (e.g., 'isRead eq false').",
    parameters: {
      type: "object",
      properties: {
        filter: { type: "string", description: "OData filter (e.g., 'isRead eq false')" },
        top: { type: "number", description: "Max emails to return (default: 5)" }
      },
      required: []
    }
  }
};

// ==========================================
// SLACK TOOLS (3 tools)
// ==========================================

export const sendSlackMessageTool: Tool = {
  type: "function",
  function: {
    name: "sendSlackMessage",
    category: "action:slack",
    description: "SLACK MESSAGING: Send message to channel/group/user. Requires workspace ID, channel ID, text.",
    parameters: {
      type: "object",
      properties: {
        workspaceId: { type: "string", description: "Slack Workspace (Team) ID" },
        channel: { type: "string", description: "Channel or user ID (C12345678, U98765432)" },
        text: { type: "string", description: "Complete message text" },
        thread_ts: { type: "string", description: "Parent message timestamp for thread reply (optional)" }
      },
      required: ["workspaceId", "channel", "text"]
    }
  }
};

export const getSlackUserInfoTool: Tool = {
  type: "function",
  function: {
    name: "getSlackUserInfo",
    category: "query:slack",
    description: "Query Slack user profile: name, timezone, email. Useful before notifications.",
    parameters: {
      type: "object",
      properties: {
        workspaceId: { type: "string", description: "Slack Workspace ID" },
        userId: { type: "string", description: "Slack user ID (U98765432)" }
      },
      required: ["workspaceId", "userId"]
    }
  }
};

export const getSlackFileInfoTool: Tool = {
  type: "function",
  function: {
    name: "getSlackFileInfo",
    category: "query:slack",
    description: "Retrieve Slack file metadata: name, type, URL. Useful before analysis.",
    parameters: {
      type: "object",
      properties: {
        userId: { type: "string", description: "User ID (for xoxp token)" },
        fileId: { type: "string", description: "Slack file ID (F12345678)" }
      },
      required: ["userId", "fileId"]
    }
  }
};

// ==========================================
// UTILITY TOOLS (2 tools)
// ==========================================

export const imageGenerationTool: Tool = {
  type: "function",
  function: {
    name: "imageGeneration",
    category: "generation:image",
    description: "Generate new image from text description. Create visual content from scratch.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Detailed image description" },
        style: { type: "string", description: "Art style (photorealistic, cartoon, oil, cyberpunk)" },
        aspect_ratio: {
          type: "string",
          enum: ["1:1", "16:9", "9:16"],
          description: "Image aspect ratio (default: 1:1)",
          default: "1:1"
        },
        num_images: { type: "number", description: "Number of images (default: 1)", default: 1 }
      },
      required: ["prompt"]
    }
  }
};

export const internetSearchTool: Tool = {
  type: "function",
  function: {
    name: "internetSearchTool",
    category: "utility:search",
    description: "Web search for real-time external information. Prioritize for factual/current queries.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Clear search query or topic" }
      },
      required: ["query"]
    }
  }
};

// ==========================================
// NATIVE TOOLS ARRAY (32 tools)
// ==========================================

export const nativeTools: Tool[] = [
  // Shopify (7)
  createShopifyProductTool,
  getShopifySalesSummaryTool,
  getShopifyOrdersTool,
  updateShopifyProductStockTool,
  updateShopifyProductPriceTool,
  getShopifyProductDetailsTool,
  searchShopifyProductTool,
  // Gmail (4)
  sendGmailEmailTool,
  listGmailEmailsTool,
  readGmailEmailTool,
  createGmailDraftTool,
  // Google Calendar (1)
  createGoogleCalendarEventTool,
  // Google Drive (4)
  uploadGoogleDriveFileTool,
  listGoogleDriveFilesTool,
  shareGoogleDriveFileTool,
  createGoogleDriveFolderTool,
  // Notion (4)
  createNotionPageTool,
  updateNotionPageTool,
  searchNotionTool,
  getNotionPageContentTool,
  // Instagram (2)
  createInstagramPostTool,
  getInstagramPostInsightsTool,
  // Facebook (4)
  createFacebookPagePostTool,
  getFacebookPageInsightsTool,
  getFacebookPageDetailsTool,
  listFacebookManagedPagesTool,
  // Outlook (3)
  sendOutlookEmailTool,
  createOutlookCalendarEventTool,
  listOutlookEmailsTool,
  // Slack (3)
  sendSlackMessageTool,
  getSlackUserInfoTool,
  getSlackFileInfoTool,
  // Utility (2)
  imageGenerationTool,
  internetSearchTool
];

// ==========================================
// N8N DYNAMIC INTEGRATION
// ==========================================

interface N8nNodeType {
  name: string;
  displayName: string;
  description: string;
  version: number;
  properties: Array<{
    displayName: string;
    name: string;
    type: string;
    default?: any;
    required?: boolean;
    description?: string;
    options?: Array<{ name: string; value: string }>;
  }>;
}

/**
 * Proveedor de Tools dinámicas desde N8n
 */
class N8nToolsProvider {
  private baseUrl: string;
  private apiKey: string;
  private cachedTools: Tool[] | null = null;
  private cacheTimestamp: number = 0;
  private CACHE_TTL = 3600000; // 1 hora

  constructor() {
    this.baseUrl = process.env.N8N_BASE_URL || 'http://localhost:5678/api/v1';
    this.apiKey = process.env.N8N_API_KEY || '';
  }

  /**
   * Obtiene TODOS los node types disponibles en n8n
   */
  async getN8nTools(): Promise<Tool[]> {
    const now = Date.now();
    
    if (this.cachedTools && (now - this.cacheTimestamp) < this.CACHE_TTL) {
      console.log(`📦 [N8N] Cache válido: ${this.cachedTools.length} tools`);
      return this.cachedTools;
    }

    try {
      console.log('🔄 [N8N] Sincronizando node types desde n8n...');
      
      // Obtener node types desde n8n
      const response = await fetch(`${this.baseUrl}/node-types/all`, {
        headers: {
          'X-N8N-API-KEY': this.apiKey,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        console.error('❌ [N8N] API error:', response.statusText);
        return [];
      }

      const data = await response.json();
      const nodeTypes: N8nNodeType[] = Array.isArray(data) ? data : (data.data || []);
      
      console.log(`📊 [N8N] ${nodeTypes.length} node types encontrados`);

      // Filtrar y convertir nodes relevantes
      this.cachedTools = nodeTypes
        .filter(node => this.isRelevantNode(node))
        .flatMap(node => this.convertNodeToTools(node));

      this.cacheTimestamp = now;
      
      console.log(`✅ [N8N] ${this.cachedTools.length} tools generadas desde n8n`);
      
      return this.cachedTools;

    } catch (error: any) {
      console.error('❌ [N8N] Error sincronizando:', error.message);
      return [];
    }
  }

  /**
   * Filtra nodes que NO son relevantes
   */
  private isRelevantNode(node: N8nNodeType): boolean {
    const ignoredPrefixes = ['n8n-nodes-base.start', 'n8n-nodes-base.error', 'n8n-nodes-base.webhook'];
    const ignoredKeywords = ['trigger', 'wait', 'schedule', 'cron', 'function', 'code', 'set', 'if'];
    
    const name = node.name.toLowerCase();
    const isIgnored = ignoredPrefixes.some(prefix => name.startsWith(prefix.toLowerCase()));
    const hasIgnoredKeyword = ignoredKeywords.some(kw => name.includes(kw));
    
    return !isIgnored && !hasIgnoredKeyword;
  }

  /**
   * Convierte un node de n8n a una o más Tools
   */
  private convertNodeToTools(node: N8nNodeType): Tool[] {
    const tools: Tool[] = [];
    
    // Detectar si el node tiene múltiples operaciones
    const operationProperty = node.properties.find(p => 
      p.name === 'operation' || p.name === 'resource'
    );
    
    if (operationProperty && operationProperty.options && operationProperty.options.length > 0) {
      // Crear una tool por cada operación
      operationProperty.options.forEach(op => {
        tools.push(this.createToolForOperation(node, op.value, op.name));
      });
    } else {
      // Crear una tool genérica para el node
      tools.push(this.createGenericTool(node));
    }
    
    return tools;
  }

  /**
   * Crea una tool específica para una operación
   */
  private createToolForOperation(node: N8nNodeType, operation: string, operationName: string): Tool {
    const category = this.inferCategory(node.name);
    const cleanNodeName = this.extractServiceName(node.name);
    
    const relevantProps = node.properties.filter(p => 
      p.name !== 'operation' && 
      p.name !== 'resource' &&
      !p.name.startsWith('_')
    );
    
    const properties: any = {};
    const required: string[] = [];
    
    relevantProps.forEach(prop => {
      properties[prop.name] = {
        type: this.mapN8nTypeToJsonSchema(prop.type),
        description: prop.description || `${prop.displayName} parameter`,
        ...(prop.options && { enum: prop.options.map(o => o.value) }),
        ...(prop.default !== undefined && { default: prop.default })
      };
      
      if (prop.required) {
        required.push(prop.name);
      }
    });

    return {
      type: 'function',
      function: {
        name: `n8n_${cleanNodeName}_${this.sanitizeName(operation)}`,
        description: `[N8N - ${cleanNodeName}] ${operationName}: ${node.description || `Perform ${operation} operation`}`,
        category,
        parameters: {
          type: 'object',
          properties,
          ...(required.length > 0 && { required })
        }
      }
    };
  }

  /**
   * Crea una tool genérica
   */
  private createGenericTool(node: N8nNodeType): Tool {
    const category = this.inferCategory(node.name);
    const cleanNodeName = this.extractServiceName(node.name);
    
    const properties: any = {};
    const required: string[] = [];
    
    node.properties.forEach(prop => {
      if (!prop.name.startsWith('_')) {
        properties[prop.name] = {
          type: this.mapN8nTypeToJsonSchema(prop.type),
          description: prop.description || `${prop.displayName} parameter`,
          ...(prop.options && { enum: prop.options.map(o => o.value) }),
          ...(prop.default !== undefined && { default: prop.default })
        };
        
        if (prop.required) {
          required.push(prop.name);
        }
      }
    });

    return {
      type: 'function',
      function: {
        name: `n8n_${cleanNodeName}`,
        description: `[N8N - ${cleanNodeName}] ${node.description || node.displayName}`,
        category,
        parameters: {
          type: 'object',
          properties,
          ...(required.length > 0 && { required })
        }
      }
    };
  }

  /**
   * Extrae el nombre del servicio
   */
  private extractServiceName(nodeName: string): string {
    const parts = nodeName.split('.');
    return parts[parts.length - 1];
  }

  /**
   * Mapea tipos de n8n a JSON Schema
   */
  private mapN8nTypeToJsonSchema(n8nType: string): string {
    const typeMap: Record<string, string> = {
      string: 'string',
      number: 'number',
      boolean: 'boolean',
      options: 'string',
      multiOptions: 'array',
      collection: 'array',
      fixedCollection: 'object',
      json: 'object',
      dateTime: 'string'
    };
    return typeMap[n8nType] || 'string';
  }

  /**
   * Infiere la categoría basada en el nombre
   */
  private inferCategory(nodeName: string): string {
    const serviceName = this.extractServiceName(nodeName).toLowerCase();
    
    const categoryMap: Record<string, string> = {
      'gmail': 'action:gmail',
      'google': 'action:google',
      'sheets': 'action:sheets',
      'drive': 'action:drive',
      'calendar': 'action:calendar',
      'slack': 'action:slack',
      'notion': 'action:notion',
      'asana': 'action:asana',
      'trello': 'action:trello',
      'jira': 'action:jira',
      'airtable': 'action:airtable',
      'shopify': 'action:shopify',
      'hubspot': 'action:hubspot',
      'salesforce': 'action:salesforce',
      'discord': 'action:discord',
      'telegram': 'action:telegram',
      'twitter': 'action:twitter',
      'x': 'action:twitter',
      'linkedin': 'action:linkedin',
      'facebook': 'action:facebook',
      'instagram': 'action:instagram',
      'youtube': 'action:youtube',
      'stripe': 'action:stripe',
      'paypal': 'action:paypal',
      'twilio': 'action:twilio',
      'sendgrid': 'action:sendgrid',
      'mailchimp': 'action:mailchimp',
      'zendesk': 'action:zendesk',
      'intercom': 'action:intercom',
      'clickup': 'action:clickup',
      'monday': 'action:monday',
      'pipedrive': 'action:pipedrive'
    };

    for (const [key, category] of Object.entries(categoryMap)) {
      if (serviceName.includes(key)) {
        return category;
      }
    }

    return 'action:n8n';
  }

  /**
   * Sanitiza nombre
   */
  private sanitizeName(name: string): string {
    return name
      .replace(/[^a-zA-Z0-9]/g, '_')
      .replace(/__+/g, '_')
      .toLowerCase();
  }

  /**
   * Fuerza recarga del caché
   */
  async refreshCache(): Promise<void> {
    this.cachedTools = null;
    this.cacheTimestamp = 0;
    await this.getN8nTools();
  }
}

export const n8nProvider = new N8nToolsProvider();

// ==========================================
// UNIFIED TOOLS FUNCTIONS
// ==========================================

/**
 * Obtiene TODAS las tools (nativas + n8n)
 */
export async function getAllAvailableTools(): Promise<Tool[]> {
  const n8nTools = await n8nProvider.getN8nTools();
  
  console.log(`📊 [TOOLS] Total disponibles: ${nativeTools.length + n8nTools.length}`);
  console.log(`   - Nativas: ${nativeTools.length}`);
  console.log(`   - N8n: ${n8nTools.length}`);
  
  return [...nativeTools, ...n8nTools];
}

/**
 * Busca una tool por nombre
 */
export async function getToolByName(name: string): Promise<Tool | undefined> {
  const allTools = await getAllAvailableTools();
  return allTools.find(tool => tool.function.name === name);
}

/**
 * Versión resumida para prompts
 */
export interface SummarizedTool {
  name: string;
  description: string;
}

export async function getSummarizedTools(): Promise<SummarizedTool[]> {
  const allTools = await getAllAvailableTools();
  return allTools.map(tool => ({
    name: tool.function.name,
    description: tool.function.description
  }));
}

export function getToolNames(): string[] {
  return nativeTools.map(tool => tool.function.name);
}

// Exportar array para compatibilidad (deprecado - usar getAllAvailableTools)
export const allAvailableTools = nativeTools;