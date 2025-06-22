'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useSearchParams } from 'next/navigation';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';

// Define a type for integration data
interface Integration {
  id: string;
  name: string;
  description: string;
  logo: string;
  isConnected: boolean;
  connectPath: string;
  loading: boolean;
}

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const userId = user?.id;
  const searchParams = useSearchParams();

  const [shop, setShop] = useState('');
  const [gmailLastUsed, setGmailLastUsed] = useState(null);
  // MODIFICACIÓN PARA NOTION: Estado de conexión de Notion
  const [notionMessage, setNotionMessage] = useState(''); // Para mostrar mensajes específicos de Notion

  // 🔐 Evita doble fetch para los callbacks de OAuth (Gmail y Notion)
  const codeProcessed = useRef(false);

  const { gmail, shopify, facebook, notion, drive, instagram, linkedin, amazon } = useIntegrationStatus(userId ?? '');

  const handleSendGmailEmail = async () => {
    if (!userId) {
      alert("User not authenticated.");
      return;
    }

    const to = 'cliente@email.com';
    const subject = 'Asunto de prueba desde tu IA';
    const message = 'Contenido del correo de prueba enviado desde la integración de Gmail con tu IA.';

    try {
      const res = await fetch('/api/integrations/gmail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          to,
          subject,
          message,
        }),
      });

      if (res.ok) {
        alert('Correo enviado con éxito!');
      } else {
        const errorData = await res.json();
        alert(`Error al enviar el correo: ${errorData.message || res.statusText}`);
      }
    } catch (error) {
      console.error("Error sending Gmail email:", error);
      alert('Error de red al intentar enviar el correo.');
    }
  };

  const handleConnectGmail = async () => {
    if (!userId) {
      console.warn("userId not available. Cannot initiate Gmail OAuth.");
      alert("Usuario no autenticado. No se puede iniciar la conexión con Gmail.");
      return;
    }
    try {
      // Initiate OAuth flow
      const response = await fetch('/api/connections/gmail/oauth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId }),
      });

      if (response.ok) {
        const { authUrl } = await response.json();
        console.log(authUrl);
        window.location.href = authUrl; // Redirect to Google OAuth
      } else {
        throw new Error('Failed to initiate OAuth');
      }
    } catch (error) {
      console.error('Error connecting Gmail:', error);
      alert('Error al conectar con Gmail');
    }
  };

  const handleDisconnectGmail = async () => {
    try {
      const response = await fetch('/api/connections/gmail', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (response.ok) {
        // Update local state
        // setGmailConnected(false);
        // Optionally refresh connection status
        fetchConnectionStatus();
      } else {
        throw new Error('Failed to disconnect');
      }
    } catch (error) {
      console.error('Error disconnecting Gmail:', error);
      alert('Error al desconectar Gmail');
    }
  };

  const fetchConnectionStatus = async () => {
    try {
      const response = await fetch('/api/connections/gmail');
      if (response.ok) {
        const data = await response.json();
        // setGmailConnected(data.connected);
        setGmailLastUsed(data.last_used_at);
      }
    } catch (error) {
      console.error('Error fetching connection status:', error);
    }
  };

  const [integrations, setIntegrations] = useState<Integration[]>([
    {
      id: 'shopify',
      name: 'Shopify',
      description: '',
      logo: '/logos/shopify-white.png',
      isConnected: shopify.connected,
      connectPath: '/api/shopify/auth',
      loading: shopify.isLoading
    },
    {
      id: 'amazon',
      name: 'Amazon Seller Central',
      description: '',
      logo: '/logos/amazon.png',
      isConnected: false,
      connectPath: '/api/amazon/auth',
      loading: amazon.isLoading
    },
    {
      id: 'linkedin',
      name: 'LinkedIn',
      description: '',
      logo: '/logos/linkedin.png',
      isConnected: false, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/linkedin/auth',
      loading: linkedin.isLoading
    },
    {
      id: 'facebook',
      name: 'Facebook Ads',
      description: '',
      logo: '/logos/facebook.png',
      isConnected: facebook.connected, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/facebookads/auth',
      loading: facebook.isLoading
    },
    {
      id: 'instagram',
      name: 'Instagram',
      description: '',
      logo: '/logos/instagram.png',
      isConnected: instagram.connected, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/instagram/auth',
      loading: instagram.isLoading
    },
    {
      id: 'gmail',
      name: 'Gmail',
      description: '',
      logo: '/logos/gmail.png',
      isConnected: gmail.connected, // Usa el estado dinámico de Gmail
      connectPath: '/api/integrations/gmail/auth',
      loading: gmail.isLoading
    },
    {
      id: 'drive',
      name: 'Google Drive',
      description: '',
      logo: '/logos/drive.png',
      isConnected: drive.connected, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/drive/auth',
      loading: drive.isLoading
    },
    {
      id: 'notion',
      name: 'Notion',
      description: '',
      logo: '/logos/notion.png',
      isConnected: notion.connected, // MODIFICACIÓN PARA NOTION: Usa el estado dinámico de Notion
      connectPath: '/api/integrations/notion/auth',
      loading: notion.isLoading
    },
  ]);

  // Actualiza el estado de las integraciones cuando cambian los estados de conexión
  useEffect(() => {
    setIntegrations(prevIntegrations =>
      prevIntegrations.map(integration => {
        if (integration.id === 'gmail') {
          return { ...integration, isConnected: gmail.connected, loading: gmail.isLoading };
        }
        if (integration.id === 'notion') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: notion.connected, loading: notion.isLoading };
        }
        if (integration.id === 'facebook') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: facebook.connected, loading: facebook.isLoading };
        }
        if (integration.id === 'drive') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: drive.connected, loading: drive.isLoading };
        }
        if (integration.id === 'shopify') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: shopify.connected, loading: shopify.isLoading };
        }
        if (integration.id === 'instagram') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: instagram.connected, loading: instagram.isLoading };
        }
        if (integration.id === 'linkedin') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: linkedin.connected, loading: linkedin.isLoading };
        }
        if (integration.id === 'amazon') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: amazon.connected, loading: amazon.isLoading };
        }
        return integration;
      })
    );
  }, [gmail, notion, facebook, drive, shopify, instagram, amazon, linkedin]); // Añadir notionConnected a las dependencias


  const handleConnectIntegration = (integrationId: string) => {
    const integration = integrations.find(int => int.id === integrationId);
    if (!integration) return;

    if (integration.id === 'shopify') {
      if (!shop.endsWith('.myshopify.com')) {
        alert('Dominio de Shopify inválido. Debe terminar en .myshopify.com');
        return;
      }
      window.location.href = `${integration.connectPath}?shop=${shop}`;
    } else if (integration.id === 'gmail') {
      // handleConnectGmail();
    } else if (integration.id === 'notion') { // MODIFICACIÓN PARA NOTION: Nueva condición para Notion
      // handleConnectNotion();
    } else {
      // Para otras integraciones genéricas, usa su connectPath directamente
      window.location.href = integration.connectPath;
    }
  };

  return (
    <div className={`${styles.integrationsPageContainer} ${darkMode ? styles.darkMode : ''}`}>
      {/* Hero Section */}
      <section className={styles.heroSection}>
        <h1 className={styles.heroHeadline}>
          Conecta tus Herramientas Favoritas y <span className={styles.lineBreakMobile}></span> Libera el Potencial de tu IA
        </h1>
        <p className={styles.heroSubheadline}>
          Nuestra IA se integra con tus plataformas clave para automatizar tareas, obtener insights valiosos y optimizar tu negocio como nunca antes.
        </p>
      </section>

      {/* MODIFICACIÓN PARA NOTION: Mensaje de estado de conexión de Notion */}
      {notionMessage && (
        <div className={`mb-4 p-3 rounded-lg text-center ${notion.connected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
          <p>{notionMessage}</p>
        </div>
      )}


      {/* Featured Integrations Section */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Integraciones Destacadas</h2>
        <div className={styles.featuredIntegrationsGrid}>
          {integrations.slice(0, 4).map((integration) => (
            <div
              key={integration.id}
              className={styles.integrationCard}
            >
              <div className={styles.integrationLogoWrapper}>
                <Image
                  src={integration.logo}
                  alt={`${integration.name} Logo`}
                  layout="fill"
                  objectFit="contain"
                />
              </div>
              <h3 className={styles.integrationName}>{integration.name}</h3>
              <p className={styles.integrationDescription}>{integration.description}</p>
              <div className={styles.integrationActions}>
                {
                  integration.loading ? <Spinner color='blue' /> : integration.isConnected ? (
                    <span className={styles.connectedStatus}>
                      Conectado
                    </span>
                  ) : (
                    <div className={styles.shopifyConnectForm}>
                      {integration.id === 'shopify' && (
                        <input
                          type="text"
                          value={shop}
                          onChange={(e) => setShop(e.target.value)}
                          placeholder="tutienda.myshopify.com"
                          className={styles.shopifyInput}
                        />
                      )}
                      <button
                        onClick={() => handleConnectIntegration(integration.id)}
                        className={styles.connectButton}
                      >
                        Conectar {integration.name}
                      </button>
                    </div>
                  )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* All Integrations Section */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Todas las Integraciones</h2>
        <div className={styles.allIntegrationsGrid}>
          {integrations.map((integration) => (
            <div
              key={integration.id}
              className={`${styles.integrationCard} ${styles.smallCard}`}
            >
              <div className={styles.integrationLogoWrapperSmall}>
                <Image
                  src={integration.logo}
                  alt={`${integration.name} Logo`}
                  layout="fill"
                  objectFit="contain"
                />
              </div>
              <h3 className={styles.integrationNameSmall}>{integration.name}</h3>
              <p className={styles.integrationDescriptionSmall}>{integration.description}</p>
              <div className={styles.integrationActions}>
                {integration.loading ? <Spinner color='blue' /> : integration.isConnected ? (
                  <span className={styles.connectedStatusSmall}>
                    Conectado
                  </span>
                ) : <button
                  onClick={() => { }}
                  className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                >
                  Conectar {integration.name}
                </button>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Request New Integration Section */}
      <section className={styles.requestIntegrationSection}>
        <h2 className={styles.requestIntegrationTitle}>¿No encuentras la integración que necesitas?</h2>
        <p className={styles.requestIntegrationDescription}>
          Estamos en constante expansión. Sugiere nuevas integraciones que te gustaría ver y nos pondremos a trabajar en ello.
        </p>
        <button className={styles.suggestButton}>
          Sugerir Integración
        </button>
      </section>
    </div>
  );
}