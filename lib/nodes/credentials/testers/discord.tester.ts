// lib/credentials/testers/discord.tester.ts
// Tester de credenciales para Discord

import { BaseTester, TestResult } from './base';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

export class DiscordTester extends BaseTester {
  service = 'discord';
  supportedTypes = ['bot_token', 'webhook', 'discordBotApi', 'discordWebhookApi', 'discordOAuth2Api'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    // Normalizar tipo de credencial
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'bot_token':
        return this.testBotToken(credentials);
      case 'webhook':
        return this.testWebhook(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'discordBotApi' || type === 'bot_token') return 'bot_token';
    if (type === 'discordWebhookApi' || type === 'webhook') return 'webhook';
    if (type === 'discordOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }
  
  private async testBotToken(credentials: Record<string, any>): Promise<TestResult> {
    const botToken = credentials.botToken || credentials.token;
    
    if (!botToken) {
      return { success: false, error: 'Bot Token is required' };
    }

    try {
      // Probar obteniendo info del bot
      const response = await this.fetchWithTimeout(`${DISCORD_API_BASE}/users/@me`, {
        headers: {
          'Authorization': `Bot ${botToken}`,
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return { 
          success: false, 
          error: error.message || `Discord API error: ${response.status}` 
        };
      }

      const botInfo = await response.json();
      
      // También obtener los guilds para mostrar info útil
      const guildsResponse = await this.fetchWithTimeout(`${DISCORD_API_BASE}/users/@me/guilds`, {
        headers: {
          'Authorization': `Bot ${botToken}`,
        },
      });

      const guilds = guildsResponse.ok ? await guildsResponse.json() : [];

      return {
        success: true,
        data: {
          bot: {
            id: botInfo.id,
            username: botInfo.username,
            discriminator: botInfo.discriminator,
            avatar: botInfo.avatar,
          },
          guildsCount: guilds.length,
          guilds: guilds.slice(0, 5).map((g: any) => ({
            id: g.id,
            name: g.name,
          })),
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return { success: false, error: 'Connection timeout' };
      }
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
  
  private async testWebhook(credentials: Record<string, any>): Promise<TestResult> {
    const webhookUrl = credentials.webhookUrl || credentials.webhookUri;
    
    if (!webhookUrl) {
      return { success: false, error: 'Webhook URL is required' };
    }
    
    if (!webhookUrl.includes('discord.com/api/webhooks')) {
      return { success: false, error: 'Invalid Discord Webhook URL format' };
    }

    try {
      const response = await this.fetchWithTimeout(webhookUrl);

      if (!response.ok) {
        return { success: false, error: 'Invalid webhook URL' };
      }

      const webhookInfo = await response.json();

      return {
        success: true,
        data: {
          webhook: {
            id: webhookInfo.id,
            name: webhookInfo.name,
            channelId: webhookInfo.channel_id,
            guildId: webhookInfo.guild_id,
          },
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return { success: false, error: 'Connection timeout' };
      }
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    // OAuth2 requiere un flujo completo, solo validamos que los campos existen
    const { clientId, clientSecret } = credentials;
    
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    // No podemos testear OAuth2 sin hacer el flujo completo
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
      },
    };
  }
}

export const discordTester = new DiscordTester();
