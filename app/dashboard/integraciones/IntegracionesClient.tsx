'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useSearchParams } from 'next/navigation';

// Define a type for integration data
interface Integration {
  id: string;
  name: string;
  description: string;
  logo: string;
  isConnected: boolean;
  connectPath: string;
}

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const code = searchParams.get('code'); // 'code' from Notion or Gmail
  const status = searchParams.get('status'); // 'status' from Notion callback
  const message = searchParams.get('message'); // 'message' from Notion callback

  const [shop, setShop] = useState('');
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailLastUsed, setGmailLastUsed] = useState(null);
  // MODIFICACIÓN PARA NOTION: Estado de conexión de Notion
  const [notionConnected, setNotionConnected] = useState(false);
  const [notionMessage, setNotionMessage] = useState(''); // Para mostrar mensajes específicos de Notion

  // 🔐 Evita doble fetch para los callbacks de OAuth (Gmail y Notion)
  const codeProcessed = useRef(false);

  // Manejo del estado de conexión de Gmail y el callback de OAuth con delay
  useEffect(() => {
    if (!isLoaded) return;

    console.log('🧩 useEffect ejecutado en IntegracionesClient');
    console.log('🔍 userId:', userId);
    console.log('🔍 code en searchParams:', code);
    console.log('🔍 status en searchParams:', status); // MODIFICACIÓN PARA NOTION
    console.log('🔍 message en searchParams:', message); // MODIFICACIÓN PARA NOTION

    // Función para limpiar los parámetros de la URL
    const cleanUrlParams = () => {
      if (searchParams.has('code') || searchParams.has('status') || searchParams.has('message')) {
        console.log('🧹 Limpiando URL de parámetros...');
        window.history.replaceState({}, '', '/dashboard/integraciones');
      }
    };

    // MODIFICACIÓN PARA NOTION: Verificación del estado de conexión de Notion
    const checkNotionStatus = async () => {
      if (!userId || code || status) { // Si hay 'code' o 'status' en la URL, se espera un callback
        console.log('⏭️ Omitiendo checkNotionStatus: falta userId o hay code/status en URL');
        return;
      }
      try {
        // Asumiendo que tendrás un endpoint similar a Gmail para verificar el estado de Notion
        const res = await fetch('/api/integrations/notion/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        const data = await res.json();
        console.log('🔌 ¿Está conectado Notion?', data.connected);
        setNotionConnected(data.connected);
      } catch (error) {
        console.error('❌ Error al verificar estado de Notion:', error);
      }
    };


    const checkGmailStatus = async () => {
      if (!userId || code || status) { // Si hay 'code' o 'status' en la URL, se espera un callback
        console.log('⏭️ Omitiendo checkGmailStatus: falta userId o hay code/status en URL');
        return;
      }

      try {
        const res = await fetch('/api/integrations/gmail/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        const data = await res.json();
        console.log('🔌 ¿Está conectado Gmail?', data.connected);
        setGmailConnected(data.connected);
      } catch (error) {
        console.error('❌ Error al verificar estado de Gmail:', error);
      }
    };

    const handleGmailOAuthCallback = async () => {
      let effectiveUserId = userId;

      if (!effectiveUserId) {
        const stateParam = searchParams.get('state');
        if (stateParam) {
          console.log('📦 userId recuperado de ?state:', stateParam);
          effectiveUserId = stateParam;
        } else {
          console.warn('⚠️ No se pudo recuperar userId desde Clerk ni desde state param.');
        }
      }

      console.log('🔁 Callback de Gmail detectado');
      console.log('📦 effectiveUserId:', effectiveUserId);
      console.log('📦 code:', code);
      console.log('🔄 codeProcessed.current:', codeProcessed.current);

      if (effectiveUserId && code && !codeProcessed.current) {
        console.log('🚀 Ejecutando POST con code para Gmail:', code); // Ajuste de log
        codeProcessed.current = true;

        try {
          await new Promise((resolve) => setTimeout(resolve, 800));
          console.log('⏳ Espera completada, enviando POST a /api/integrations/gmail/callback');

          const res = await fetch('/api/integrations/gmail/callback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: effectiveUserId, code }),
          });

          if (res.ok) {
            console.log('✅ Callback de Gmail completado exitosamente');
            setGmailConnected(true);
            setNotionMessage(''); // Limpiar cualquier mensaje de Notion si se está procesando Gmail
          } else {
            const errorText = await res.text();
            console.error('❌ Error en respuesta del callback de Gmail:', errorText);
            alert('Error al completar la integración de Gmail. Inténtalo de nuevo.');
          }
        } catch (err) {
          console.error('❌ Error de red o fetch en callback de Gmail:', err);
          alert('Error de red al procesar la conexión de Gmail.');
        } finally {
          cleanUrlParams(); // Limpiar URL después de procesar
        }
      } else {
        console.warn('⚠️ Callback de Gmail no ejecutado: faltan datos o ya fue procesado.');
        console.log('⛔ userId:', effectiveUserId, 'code:', code, 'ya procesado:', codeProcessed.current);
      }
    };

    // MODIFICACIÓN PARA NOTION: Manejo del callback de Notion OAuth
    const handleNotionOAuthCallback = async () => {
      console.log('🔁 Callback de Notion detectado');
      console.log('📦 status:', status, 'message:', message);

      if (status && message && !codeProcessed.current) {
        console.log('🚀 Procesando callback de Notion...');
        codeProcessed.current = true; // Marcar como procesado para evitar doble ejecución

        setNotionConnected(status === 'success');
        setNotionMessage(decodeURIComponent(message)); // Decodificar el mensaje

        // Redirigir la URL para limpiarla después de un breve delay
        await new Promise((resolve) => setTimeout(resolve, 800));
        cleanUrlParams(); // Limpiar URL después de procesar
      } else {
        console.warn('⚠️ Callback de Notion no ejecutado: faltan datos o ya fue procesado.');
      }
    };


    // Lógica para determinar qué callback ejecutar o qué estado verificar
    if (searchParams.has('code') && searchParams.get('state')) { // Asumiendo que Gmail usa 'state' y 'code'
      console.log('🚨 Posible callback de Gmail.');
      handleGmailOAuthCallback();
    } else if (searchParams.has('status') && searchParams.has('message')) { // MODIFICACIÓN PARA NOTION: Detecta callback de Notion
      console.log('🚨 Posible callback de Notion.');
      handleNotionOAuthCallback();
    } else {
      // Si no hay callbacks, verificar estados de ambas integraciones
      checkGmailStatus();
      checkNotionStatus(); // MODIFICACIÓN PARA NOTION
    }
  }, [isLoaded, userId, code, status, message, searchParams]); // Añadir status y message a las dependencias

  const handleDisconnectGmailNew = async () => {
    if (!userId) {
      alert("User not authenticated.");
      return;
    }

    try {
      const res = await fetch("/api/integrations/gmail/status", {
        method: "DELETE",
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });

      if (res.ok) {
        setGmailConnected(false);
        console.log("Gmail disconnected successfully.");
      } else {
        const errorText = await res.text();
        console.error("Error disconnecting Gmail:", errorText);
        alert("Error al desconectar Gmail.");
      }
    } catch (error) {
      console.error("Network error or fetch problem on disconnect:", error);
      alert("Error de red al desconectar Gmail.");
    }
  };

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
        setGmailConnected(false);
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
        setGmailConnected(data.connected);
        setGmailLastUsed(data.last_used_at);
      }
    } catch (error) {
      console.error('Error fetching connection status:', error);
    }
  };

  // Call this on component mount
  useEffect(() => {
    if (userId) {
      fetchConnectionStatus();
    }
  }, [userId]);

  //       window.location.href = `/api/integrations/gmail/auth?state=${userId}`;


  // MODIFICACIÓN PARA NOTION: Handler para conectar Notion
  const handleConnectNotion = () => {
    // Aquí el userId no se pasa como 'state' porque Notion no lo soporta en el mismo formato.
    // Asumimos que ClerkJS ya ha autenticado al usuario y su userId está disponible en el backend
    // a través de alguna sesión o de un token de autenticación si lo estuvieras usando en el fetch.
    // Dado que tu /api/integrations/notion/auth no usa 'state', esta es la forma directa.
    window.location.href = '/api/integrations/notion/auth';
  };

  // MODIFICACIÓN PARA NOTION: Handler para desconectar Notion (asume que tendrás un endpoint DELETE)
  const handleDisconnectNotion = async () => {
    if (!userId) {
      alert("User not authenticated.");
      return;
    }
    try {
      const res = await fetch("/api/integrations/notion/status", {
        method: "DELETE",
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      if (res.ok) {
        setNotionConnected(false);
        setNotionMessage('Notion desconectado.');
        console.log("Notion disconnected successfully.");
      } else {
        const errorText = await res.text();
        console.error("Error disconnecting Notion:", errorText);
        alert("Error al desconectar Notion.");
      }
    } catch (error) {
      console.error("Network error or fetch problem on Notion disconnect:", error);
      alert("Error de red al desconectar Notion.");
    }
  };


  const [integrations, setIntegrations] = useState<Integration[]>([
    {
      id: 'shopify',
      name: 'Shopify',
      description: '',
      logo: '/logos/shopify-white.png',
      isConnected: false,
      connectPath: '/api/shopify/auth',
    },
    {
      id: 'amazon-seller-central',
      name: 'Amazon Seller Central',
      description: '',
      logo: '/logos/amazon.png',
      isConnected: false,
      connectPath: '/api/amazon/auth',
    },
    {
      id: 'linkedin',
      name: 'LinkedIn',
      description: '',
      logo: '/logos/linkedin.png',
      isConnected: true, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/linkedin/auth',
    },
    {
      id: 'facebook-ads',
      name: 'Facebook Ads',
      description: '',
      logo: '/logos/facebook.png',
      isConnected: true, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/facebookads/auth',
    },
    {
      id: 'instagram',
      name: 'Instagram',
      description: '',
      logo: '/logos/instagram.png',
      isConnected: false, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/instagram/auth',
    },
    {
      id: 'gmail',
      name: 'Gmail',
      description: '',
      logo: '/logos/gmail.png',
      isConnected: gmailConnected, // Usa el estado dinámico de Gmail
      connectPath: '/api/integrations/gmail/auth',
    },
    {
      id: 'google-drive',
      name: 'Google Drive',
      description: '',
      logo: '/logos/drive.png',
      isConnected: false, // Esto probablemente se verificaría con un fetch real
      connectPath: '/api/drive/auth',
    },
    {
      id: 'notion',
      name: 'Notion',
      description: '',
      logo: '/logos/notion.png',
      isConnected: notionConnected, // MODIFICACIÓN PARA NOTION: Usa el estado dinámico de Notion
      connectPath: '/api/integrations/notion/auth',
    },
  ]);

  // Actualiza el estado de las integraciones cuando cambian los estados de conexión
  useEffect(() => {
    setIntegrations(prevIntegrations =>
      prevIntegrations.map(integration => {
        if (integration.id === 'gmail') {
          return { ...integration, isConnected: gmailConnected };
        }
        if (integration.id === 'notion') { // MODIFICACIÓN PARA NOTION
          return { ...integration, isConnected: notionConnected };
        }
        return integration;
      })
    );
  }, [gmailConnected, notionConnected]); // Añadir notionConnected a las dependencias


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
      handleConnectGmail();
    } else if (integration.id === 'notion') { // MODIFICACIÓN PARA NOTION: Nueva condición para Notion
      handleConnectNotion();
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
        <div className={`mb-4 p-3 rounded-lg text-center ${notionConnected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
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
                {integration.id === 'gmail' ? (
                  gmailConnected ? (
                    <div className={styles.connectedState}>
                      <p className={styles.connectedText}>✅ Conectado</p>
                      <button
                        onClick={handleDisconnectGmail}
                        className={`${styles.button} ${styles.disconnectButton}`}
                      >
                        Desconectar
                      </button>
                      <button
                        onClick={handleSendGmailEmail}
                        className={`${styles.button} ${styles.sendEmailButton}`}
                      >
                        Enviar Email de Prueba
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={handleConnectGmail}
                      className={`${styles.button} ${styles.connectButton}`}
                    >
                      Conectar Gmail
                    </button>
                  )
                ) : integration.id === 'notion' ? ( // MODIFICACIÓN PARA NOTION: Renderizado condicional para Notion
                  notionConnected ? (
                    <div className={styles.connectedState}>
                      <p className={styles.connectedText}>✅ Conectado</p>
                      <button
                        onClick={handleDisconnectNotion}
                        className={`${styles.button} ${styles.disconnectButton}`}
                      >
                        Desconectar
                      </button>
                      {/* Puedes añadir un botón para una acción de prueba de Notion aquí si lo deseas */}
                    </div>
                  ) : (
                    <button
                      onClick={handleConnectNotion}
                      className={`${styles.button} ${styles.connectButton}`}
                    >
                      Conectar Notion
                    </button>
                  )
                ) : integration.isConnected ? (
                  <span className={styles.connectedStatus}>
                    Conectado
                  </span>
                ) : (
                  <>
                    {integration.id === 'shopify' && (
                      <div className={styles.shopifyConnectForm}>
                        <input
                          type="text"
                          value={shop}
                          onChange={(e) => setShop(e.target.value)}
                          placeholder="tutienda.myshopify.com"
                          className={styles.shopifyInput}
                        />
                        <button
                          onClick={() => handleConnectIntegration(integration.id)}
                          className={styles.connectButton}
                        >
                          Conectar Shopify
                        </button>
                      </div>
                    )}
                    {integration.id !== 'shopify' && integration.id !== 'notion' && ( // MODIFICACIÓN PARA NOTION: Asegurarse de no renderizar dos veces el botón de Notion
                      <button
                        onClick={() => handleConnectIntegration(integration.id)}
                        className={styles.connectButton}
                      >
                        Conectar
                      </button>
                    )}
                  </>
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
                {integration.id === 'gmail' ? (
                  gmailConnected ? (
                    <div className={styles.connectedStateSmall}>
                      <p className={styles.connectedTextSmall}>✅ Conectado</p>
                      <button
                        onClick={handleDisconnectGmail}
                        className={`${styles.buttonSmall} ${styles.disconnectButtonSmall}`}
                      >
                        Desconectar
                      </button>
                      <button
                        onClick={handleSendGmailEmail}
                        className={`${styles.buttonSmall} ${styles.sendEmailButtonSmall}`}
                      >
                        Enviar Email de Prueba
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={handleConnectGmail}
                      className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                    >
                      Conectar Gmail
                    </button>
                  )
                ) : integration.id === 'notion' ? ( // MODIFICACIÓN PARA NOTION: Renderizado condicional para Notion
                  notionConnected ? (
                    <div className={styles.connectedStateSmall}>
                      <p className={styles.connectedTextSmall}>✅ Conectado</p>
                      <button
                        onClick={handleDisconnectNotion}
                        className={`${styles.buttonSmall} ${styles.disconnectButtonSmall}`}
                      >
                        Desconectar
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={handleConnectNotion}
                      className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                    >
                      Conectar Notion
                    </button>
                  )
                ) : integration.isConnected ? (
                  <span className={styles.connectedStatusSmall}>
                    Conectado
                  </span>
                ) : (
                  <>
                    {integration.id === 'shopify' ? (
                      <button
                        onClick={() => handleConnectIntegration(integration.id)}
                        className={styles.connectButtonSmall}
                      >
                        Conectar Shopify
                      </button>
                    ) : (
                      <button
                        onClick={() => handleConnectIntegration(integration.id)}
                        className={styles.connectButtonSmall}
                      >
                        Conectar
                      </button>
                    )}
                  </>
                )}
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