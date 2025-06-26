'use client';

import { useState, useEffect } from 'react'; // Importa useEffect
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css'; // Adjust path if needed
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';

// Define an interface for your integration objects for better type safety
interface Integration {
  id: string;
  name: string;
  description: string;
  logo: string;
  status: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
  lastSuccessfulConnection: string | null;
  lastError?: string | null;
}

export default function ConnectionsSettings() {
  const { isLoaded, user } = useUser();
  const userId = user?.id;
  const { darkMode } = useDarkMode();
  const { gmail, shopify, facebook, notion, drive, instagram, linkedin, calendar, refetch } = useIntegrationStatus(userId ?? '');

  const [isReconnecting, setIsReconnecting] = useState(false); // 1. Estado real para Gmail

  // Dummy data for integrations. In a real app, this would come from an API.
  // 2. Reemplaza el objeto Gmail en initialIntegrations
  const initialIntegrations: Integration[] = [
    {
      id: 'shopify',
      name: 'Shopify',
      description: '',
      logo: '/logos/shopify-white.png', // Assuming white logo works for both modes or you handle dynamic loading
      status: shopify.connected,// 'connected', 'disconnected', 'error', 'pending'
      lastSuccessfulConnection: '2025-06-04T10:30:00Z',
      lastError: null,
    },
    {
      id: 'linkedin',
      name: 'Linkedin',
      description: '',
      logo: '/logos/linkedin.png', // Assuming white logo works for both modes or you handle dynamic loading
      status: linkedin?.connected,
      lastSuccessfulConnection: null,
      lastError: null,
    },
    {
      id: 'calendar',
      name: 'Google Calendar',
      description: '',
      logo: '/logos/calendar.png',
      status: calendar.connected,
      lastSuccessfulConnection: '2025-05-20T14:00:00Z',
      lastError: calendar.error,
    },
    {
      id: 'facebook',
      name: 'Facebook Ads',
      description: '.',
      logo: '/logos/facebook.png',
      status: facebook.connected,
      lastSuccessfulConnection: '2025-06-03T09:15:00Z',
      lastError: null,
    },
    {
      id: 'instagram',
      name: 'Instagram Business',
      description: '',
      logo: '/logos/instagram.png',
      status: instagram.connected,
      lastSuccessfulConnection: '2025-06-01T11:00:00Z',
      lastError: 'Invalid API Key',
    },
    {
      id: 'gmail',
      name: 'Gmail',
      description: '',
      logo: '/logos/gmail.png',
      // Estado de Gmail basado en la variable de estado real
      status: gmail.connected,
      lastSuccessfulConnection: gmail.connected ? new Date().toISOString() : null, // Puedes ajustar esto para que tome la fecha real del backend
      lastError: null,
    },
    {
      id: 'drive',
      name: 'Google Drive',
      description: '',
      logo: '/logos/drive.png',
      status: drive.connected,
      lastSuccessfulConnection: '2025-06-02T13:00:00Z',
      lastError: null,
    },
    {
      id: 'notion',
      name: 'Notion',
      description: '',
      logo: '/logos/notion.png',
      status: notion.connected,
      lastSuccessfulConnection: '2025-05-15T09:00:00Z',
      lastError: null,
    },
  ];

  // Ahora, el estado de las integraciones se inicializa con los datos actualizados, incluyendo Gmail
  const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);

  // Vuelve a actualizar el estado de Gmail en 'integrations' cuando 'gmailConnected' cambie
  useEffect(() => {
    setIntegrations(prevIntegrations =>
      prevIntegrations.map(integration => {
        // Update Gmail status
        if (integration.id === 'gmail') {
          return {
            ...integration,
            status: gmail.connected,
            lastSuccessfulConnection: gmail.connected ? new Date().toISOString() : null,
            lastError: gmail.error,
          };
        }

        // Update Gmail status
        if (integration.id === 'drive') {
          return {
            ...integration,
            status: drive.connected,
            error: drive.error,
            lastSuccessfulConnection: drive?.connected ? new Date().toISOString() : null,
            lastError: drive.error,
          };
        }

        // Update Gmail status
        if (integration.id === 'instagram') {
          return {
            ...integration,
            status: instagram?.connected,
            lastSuccessfulConnection: instagram?.connected ? new Date().toISOString() : null,
            lastError: instagram.error,
          };
        }

        // Update Notion status
        if (integration.id === 'notion') {
          return {
            ...integration,
            status: notion?.connected,
            lastSuccessfulConnection: notion.connected ? new Date().toISOString() : null,
            lastError: notion.error,
          };
        }
        if (integration.id === 'shopify') {
          return {
            ...integration,
            status: shopify?.connected,
            lastSuccessfulConnection: shopify.connected ? new Date().toISOString() : null,
            lastError: shopify.error,
          };
        }
        if (integration.id === 'facebook') {
          return {
            ...integration,
            status: facebook?.connected,
            lastSuccessfulConnection: facebook?.connected ? new Date().toISOString() : null,
            lastError: facebook.error,
          };
        }
        if (integration.id === 'calendar') {
          return {
            ...integration,
            status: calendar?.connected,
            lastSuccessfulConnection: calendar?.connected ? new Date().toISOString() : null,
            lastError: null,
          };
        }
         if (integration.id === 'linkedin') {
          return {
            ...integration,
            status: linkedin?.connected,
            lastSuccessfulConnection: linkedin?.connected ? new Date().toISOString() : null,
            lastError: null,
          };
        }
        return integration;
      })
    );
  }, [facebook, gmail, drive, shopify, notion, instagram, calendar, linkedin]);

  console.log(integrations)

  // Helper function to get status CSS class
  const getStatusClass = (status: Integration['status']) => {
    switch (status) {
      case 'connected':
        return styles.connected;
      case 'disconnected':
        return styles.disconnected;
      case 'error':
      case 'pending': // Both 'error' and 'pending' use the 'attention' style
        return styles.attention;
      default:
        return '';
    }
  };

  // Helper function to get status text
  const getStatusText = (status: Integration['status']) => {
    switch (status) {
      case 'connected':
        return 'Connected';
      case 'disconnected':
        return 'Disconnected';
      case 'error':
        return 'Error';
      case 'pending':
        return 'Pending Setup';
      default:
        return '';
    }
  };

  // 3. Reemplaza handleDisconnect con lógica real para Gmail
  const handleDisconnect = async (id: string) => {
    if (window.confirm('Are you sure you want to disconnect this integration?')) {
      if (id === 'gmail') {
        try {
          await fetch(`/api/integrations/gmail/disconnect?userId=${userId}`, { method: 'DELETE', });
          setSelectedIntegration(null); // Cierra la vista detallada
          // No es necesario window.location.reload() si actualizas el estado local correctamente
        } catch (error) {
          console.error("Error disconnecting Gmail:", error);
          // Puedes añadir lógica para mostrar un mensaje de error al usuario
        }
        refetch();
        return;
      }
      if (id === 'notion') {
        try {
          await fetch(`/api/integrations/notion/disconnect?userId=${userId}`, { method: 'DELETE', });
          // setNotionStatus({
          //   connected: false,
          //   workspace: '',
          //   lastUsed: null,
          //   isLoading: false
          // }); // Actualiza el estado local
          setSelectedIntegration(null); // Cierra la vista detallada
          // No es necesario window.location.reload() si actualizas el estado local correctamente
        } catch (error) {
          console.error("Error disconnecting notion:", error);
          // Puedes añadir lógica para mostrar un mensaje de error al usuario
        }
        refetch();
        return;
      }
      try {
        await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { method: 'DELETE', });
        // setStatus({ ...status, [id]: { connected: false } }); // Actualiza el estado local
        setSelectedIntegration(null); // Cierra la vista detallada
        // No es necesario window.location.reload() si actualizas el estado local correctamente
      } catch (error) {
        console.error("Error disconnecting: " + id, error);
        // Puedes añadir lógica para mostrar un mensaje de error al usuario
      }
      refetch();


      // lógica mock para el resto
      setIntegrations(integrations.map(i =>
        i.id === id ? { ...i, status: 'disconnected', lastError: null } : i
      ));
      setSelectedIntegration(null);
    }
  };

  // 3. Reemplaza handleReconnect con lógica real para Gmail
  const handleReconnect = async (id: string) => {
    if (!userId) {
      console.warn("userId not available. Cannot initiate Gmail OAuth.");
      alert("User not authenticated. Cannot connect to Gmail.");
      return;
    }

    try {

      if (id === 'notion') {
        const redirectUri = `${window.location.origin}/api/integrations/notion/callback`
        window.location.href = `https://api.notion.com/v1/oauth/authorize?
    client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
        return;
      }

      // Show loading state if needed (add to your component state)
      setIsReconnecting(true);
      if (id === 'shopify') {
        window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=prueba-storely.myshopify.com`;
        return;
      }
      // Initiate OAuth flow - using your existing connect endpoint
      const response = await fetch(`/api/integrations/${id}/connect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId }),
      });
      console.log(response);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const { authUrl } = await response.json();

      console.log(authUrl);

      // Store the current URL to return after OAuth flow
      sessionStorage.setItem('preOAuthUrl', window.location.href);

      // Redirect to Google OAuth
      window.location.href = authUrl;

    } catch (error) {
      console.error(`Error reconnecting ${id}:`, error);
      alert(`Error connecting to ${id}. Please try again.`);
    } finally {
      setIsReconnecting(false);
    }
  };

  // Handler for testing connection (se mantiene igual, es mock)
  const handleTestConnection = async (id: string) => {
    // Simulate a test connection. In a real app, this would be an API call.
    if (id !== 'gmail' && id !== 'notion' && id !== 'shopify' && id !== 'facebook' && id !== 'drive') {
      alert(`Testing connection for ${integrations.find(int => int.id === id)?.name}... (Simulated Success!)`); // Only handle Gmail for now
      return
    }
    try {

      let reqData: Record<string, any> = { userId };
      if (id === 'shopify') {
        reqData.shop = 'prueba-storely.myshopify.com';
      }
      const response = await fetch(`/api/integrations/${id}/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(reqData), // Make sure you have currentUserId available
      });

      const data = await response.json();
      if (response.ok) {
        alert(`Connection test successful! Connected to: ${data.email || id}`);
      } else {
        throw new Error(data.message || 'Connection test failed');
      }
    } catch (error) {
      console.error('Connection test error:', error);
      alert(`Connection test failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  };

  // Helper function to format date
  const formatDate = (isoString: string | null) => {
    if (!isoString) return 'N/A';
    const date = new Date(isoString);
    return date.toLocaleString();
  };

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}>
      <h1 className={`${styles.title} ${darkMode ? styles.dark : styles.light}`}>Connections</h1>
      <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>Manage preferences and tokens for your active integrations. For full integration management, visit the dedicated Integrations section.</p>

      <hr className={styles.horizontalRule} />

      {/* Conditional rendering based on whether an integration is selected */}
      {!selectedIntegration ? (
        // Grid view for all integrations
        <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
          <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>Your Activated Integrations</h2>
          <div className={styles.connectionsGrid}>
            {integrations.map((integration) => (
              <div
                key={integration.id}
                className={`${styles.connectionCard} ${darkMode ? styles.dark : styles.light}`}
                onClick={() => setSelectedIntegration(integration)} // This updates selectedIntegration
              >
                <div className={styles.connectionHeader}>
                  <Image
                    src={integration.logo}
                    alt={`${integration.name} Logo`}
                    width={48}
                    height={48}
                    className={styles.connectionLogo}
                  />
                  <span className={styles.appName}>{integration.name}</span>
                </div>
                <div className={styles.connectionStatus}>
                  <span className={`${styles.statusIndicator} ${getStatusClass(integration.status)}`}></span>
                  <span className={`${styles.statusText} ${getStatusClass(integration.status)}`}>{getStatusText(integration.status)}</span>
                </div>
                <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`}>
                  {integration.description.length > 90 ? integration.description.substring(0, 90) + '...' : integration.description}
                </p>
                <div className={`${styles.lastActivity} ${darkMode ? styles.dark : styles.light}`}>
                  <span>Last Connected:</span> {formatDate(integration.lastSuccessfulConnection)}
                  {integration.lastError && (
                    <div style={{ color: '#dc3545', fontSize: '0.8rem', marginTop: '0.5rem' }}>
                      <span>Last Error:</span> {integration.lastError}
                    </div>
                  )}
                </div>
                <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`}>
                  {integration.status === 'connected' && (
                    <>
                      <button
                        className={`${styles.button} ${styles.danger}`}
                        onClick={(e) => { e.stopPropagation(); handleDisconnect(integration.id); }}
                      >
                        Disconnect
                      </button>
                      {/* <button
                        className={`${styles.button} ${styles.secondary}`}
                        onClick={(e) => { e.stopPropagation(); handleTestConnection(integration.id); }}
                      >
                        Test
                      </button> */}
                    </>
                  )}
                  {(integration.status === 'disconnected' || integration.status === 'error' || integration.status === 'pending') && (
                    <button
                      className={`${styles.button} ${styles.primary}`}
                      onClick={(e) => { e.stopPropagation(); handleReconnect(integration.id); }}
                    >
                      {integration.status === 'pending' ? 'Complete Setup' : 'Reconnect'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        // Detailed view for a single selected integration
        selectedIntegration && (
          <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
            <button className={`${styles.button} ${styles.secondary}`} onClick={() => setSelectedIntegration(null)} style={{ marginBottom: '1.5rem' }}>
              ← Back to Connections
            </button>
            <div className={styles.connectionHeader}>
              <Image
                src={selectedIntegration.logo}
                alt={`${selectedIntegration.name} Logo`}
                width={64}
                height={64}
                className={styles.connectionLogo}
              />
              <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>{selectedIntegration.name}</h2>
            </div>
            <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>{selectedIntegration.description}</p>

            <div className={styles.connectionStatus} style={{ fontSize: '1.1rem', marginBottom: '1rem' }}>
              <span className={`${styles.statusIndicator} ${getStatusClass(selectedIntegration.status)}`}></span>
              <span className={`${styles.statusText} ${getStatusClass(selectedIntegration.status)}`}>Status: {getStatusText(selectedIntegration.status)}</span>
            </div>

            <div className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1.5rem' }}>
              <p><strong>Last Successful Connection:</strong> {formatDate(selectedIntegration.lastSuccessfulConnection)}</p>
              {selectedIntegration.lastError && (
                <p style={{ color: '#dc3545' }}><strong>Last Error:</strong> {selectedIntegration.lastError}</p>
              )}
            </div>

            <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`} style={{ borderTop: 'none', paddingTop: '0' }}>
              {selectedIntegration.status === 'connected' && (
                <>
                  <button
                    className={`${styles.button} ${styles.danger}`}
                    onClick={() => handleDisconnect(selectedIntegration.id)}
                  >
                    Disconnect
                  </button>
                  <button
                    className={`${styles.button} ${styles.secondary}`}
                    onClick={() => handleTestConnection(selectedIntegration.id)}
                  >
                    Test Connection
                  </button>
                </>
              )}
              {(selectedIntegration.status === 'disconnected' || selectedIntegration.status === 'error' || selectedIntegration.status === 'pending') && (
                <button
                  className={`${styles.button} ${styles.primary}`}
                  onClick={() => handleReconnect(selectedIntegration.id)}
                >
                  {selectedIntegration.status === 'pending' ? 'Complete Setup' : 'Reconnect'}
                </button>
              )}
              <a href="/dashboard/integrations" className={`${styles.button} ${styles.secondary}`} style={{ textDecoration: 'none', textAlign: 'center' }}>
                Manage Integration
              </a>
            </div>
          </div>
        )
      )}
    </div>
  );
}