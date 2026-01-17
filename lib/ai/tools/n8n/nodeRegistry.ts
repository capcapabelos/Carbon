// lib/n8n/nodeRegistry.ts

export type NodeCategory = 'popular' | 'communication' | 'productivity' | 'marketing' | 'data' | 'other';

export interface NodeDefinition {
  name: string;
  displayName: string;
  description: string;
  icon?: string;
  category: NodeCategory;
  packageName?: string;
}

// 🎯 Lista de nodos disponibles de n8n
export function getAvailableNodes(): NodeDefinition[] {
  return [
    // ⭐ Popular
    {
      name: 'n8n-nodes-base.telegram',
      displayName: 'Telegram',
      description: 'Send messages and manage bots',
      icon: '📱',
      category: 'popular',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.googleSheets',
      displayName: 'Google Sheets',
      description: 'Read and write spreadsheet data',
      icon: '📊',
      category: 'popular',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.httpRequest',
      displayName: 'HTTP Request',
      description: 'Make HTTP requests to any URL',
      icon: '🌐',
      category: 'popular',
      packageName: 'n8n-nodes-base'
    },
    
    // 💬 Communication
    {
      name: 'n8n-nodes-base.slack',
      displayName: 'Slack',
      description: 'Send messages and manage channels',
      icon: '💬',
      category: 'communication',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.discord',
      displayName: 'Discord',
      description: 'Send messages to Discord channels',
      icon: '🎮',
      category: 'communication',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.whatsapp',
      displayName: 'WhatsApp',
      description: 'Send WhatsApp messages',
      icon: '📞',
      category: 'communication',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.twilio',
      displayName: 'Twilio',
      description: 'Send SMS and make calls',
      icon: '📲',
      category: 'communication',
      packageName: 'n8n-nodes-base'
    },
    
    // ✅ Productivity
    {
      name: 'n8n-nodes-base.asana',
      displayName: 'Asana',
      description: 'Manage tasks and projects',
      icon: '✅',
      category: 'productivity',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.trello',
      displayName: 'Trello',
      description: 'Manage boards and cards',
      icon: '📋',
      category: 'productivity',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.notion',
      displayName: 'Notion',
      description: 'Create and update pages',
      icon: '📝',
      category: 'productivity',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.airtable',
      displayName: 'Airtable',
      description: 'Manage database records',
      icon: '🗄️',
      category: 'productivity',
      packageName: 'n8n-nodes-base'
    },
    
    // 📢 Marketing
    {
      name: 'n8n-nodes-base.mailchimp',
      displayName: 'Mailchimp',
      description: 'Manage email campaigns',
      icon: '📧',
      category: 'marketing',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.hubspot',
      displayName: 'HubSpot',
      description: 'Manage CRM and marketing',
      icon: '🎯',
      category: 'marketing',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.facebookAds',
      displayName: 'Facebook Ads',
      description: 'Manage ad campaigns',
      icon: '📣',
      category: 'marketing',
      packageName: 'n8n-nodes-base'
    },
    
    // 📊 Data
    {
      name: 'n8n-nodes-base.googleAnalytics',
      displayName: 'Google Analytics',
      description: 'Track website analytics',
      icon: '📈',
      category: 'data',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.mysql',
      displayName: 'MySQL',
      description: 'Query and manage databases',
      icon: '🗃️',
      category: 'data',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.postgres',
      displayName: 'PostgreSQL',
      description: 'Query and manage databases',
      icon: '🐘',
      category: 'data',
      packageName: 'n8n-nodes-base'
    },
    
    // 🔧 Other
    {
      name: 'n8n-nodes-base.stripe',
      displayName: 'Stripe',
      description: 'Process payments',
      icon: '💳',
      category: 'other',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.github',
      displayName: 'GitHub',
      description: 'Manage repositories and issues',
      icon: '🐙',
      category: 'other',
      packageName: 'n8n-nodes-base'
    },
    {
      name: 'n8n-nodes-base.zoom',
      displayName: 'Zoom',
      description: 'Schedule and manage meetings',
      icon: '🎥',
      category: 'other',
      packageName: 'n8n-nodes-base'
    },
  ];
}

// 🔍 Buscar nodo por nombre
export function getNodeByName(nodeName: string): NodeDefinition | undefined {
  return getAvailableNodes().find(node => node.name === nodeName);
}

// 📁 Obtener nodos por categoría
export function getNodesByCategory(category: NodeCategory): NodeDefinition[] {
  return getAvailableNodes().filter(node => node.category === category);
}
