import { BaseTester, type TestResult } from './base';

const TELEGRAM_API_BASE = 'https://api.telegram.org';

class TelegramTester extends BaseTester {
  service = 'telegram';
  supportedTypes = ['accessToken', 'telegramApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken;
    const baseUrl = credentials.baseUrl || TELEGRAM_API_BASE;

    if (!accessToken) return { success: false, error: 'Access Token is required' };

    try {
      const response = await fetch(`${baseUrl}/bot${accessToken}/getMe`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      const data = await response.json();

      if (!response.ok || !data.ok) {
        return { success: false, error: data.description || 'Invalid Telegram Bot Token' };
      }

      return {
        success: true,
        // SOLUCIÓN TS2353
        data: {
          message: 'Telegram Bot Token is valid',
          botId: data.result.id,
          botName: data.result.first_name,
          username: data.result.username,
        },
      };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to connect to Telegram' };
    }
  }
}

export const telegramTester = new TelegramTester();
