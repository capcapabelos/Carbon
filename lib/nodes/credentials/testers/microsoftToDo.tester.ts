// lib/nodes/credentials/testers/microsoftToDo.tester.ts
// Tester de credenciales para Microsoft To Do

import { BaseTester, TestResult } from './base';

const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';

export class MicrosoftToDoTester extends BaseTester {
  service = 'microsofttodo';
  supportedTypes = ['oAuth2', 'microsoftToDoOAuth2Api'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testOAuth2(credentials);
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken } = credentials;
    
    // Si tenemos accessToken, probamos directamente
    if (accessToken) {
      return this.testWithAccessToken(accessToken);
    }
    
    // Si no, validamos que existan las credenciales OAuth2
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
        requiredScopes: ['openid', 'offline_access', 'Tasks.ReadWrite'],
      },
    };
  }
  
  private async testWithAccessToken(accessToken: string): Promise<TestResult> {
    try {
      // Probar obteniendo las listas de tareas del usuario
      const response = await this.fetchWithTimeout(`${GRAPH_API_BASE}/me/todo/lists`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return { 
          success: false, 
          error: error.error?.message || `To Do API error: ${response.status}` 
        };
      }

      const data = await response.json();
      
      // Contar tareas totales
      let totalTasks = 0;
      const listsWithTasks = await Promise.all(
        (data.value || []).slice(0, 5).map(async (list: any) => {
          try {
            const tasksResponse = await this.fetchWithTimeout(
              `${GRAPH_API_BASE}/me/todo/lists/${list.id}/tasks?$top=1&$count=true`,
              {
                headers: {
                  'Authorization': `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
              }
            );
            const tasksData = tasksResponse.ok ? await tasksResponse.json() : { value: [] };
            const count = tasksData['@odata.count'] || tasksData.value?.length || 0;
            totalTasks += count;
            return {
              id: list.id,
              displayName: list.displayName,
              isOwner: list.isOwner,
              taskCount: count,
            };
          } catch {
            return {
              id: list.id,
              displayName: list.displayName,
              isOwner: list.isOwner,
              taskCount: 0,
            };
          }
        })
      );

      return {
        success: true,
        data: {
          listsCount: data.value?.length || 0,
          totalTasks,
          lists: listsWithTasks,
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return { success: false, error: 'Connection timeout' };
      }
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
}

export const microsoftToDoTester = new MicrosoftToDoTester();
