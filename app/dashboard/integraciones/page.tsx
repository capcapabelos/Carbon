'use client';
export const dynamic = 'force-dynamic';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useAuth } from '@clerk/nextjs';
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

export default function IntegracionesPage() {
  const { darkMode } = useDarkMode();
  const { userId } = useAuth();
  const searchParams = useSearchParams();
  const code = searchParams.get('code');
  const [shop, setShop] = useState('');
  const [gmailConnected, setGmailConnected] = useState(false);

  // 🔐 Evita doble fetch para el callback de Gmail OAuth
  const codeProcessed = useRef(false);

  // Manejo del estado de conexión de Gmail y el callback de OAuth con delay
  useEffect(() => {
    // 1. Saber si Gmail está conectado (ejecutado siempre que userId esté disponible y no haya un 'code' pendiente)
    const checkGmailStatus = async () => {
      if (!userId || code) return; // Solo verificar si hay userId y NO hay 'code' en la URL (para no interferir con el callback)

      try {
        const res = await fetch('/api/integrations/gmail/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        const data = await res.json();
        console.log('¿Está conectado Gmail?', data.connected);
        setGmailConnected(data.connected);
      } catch (error) {
        console.error("Error fetching Gmail status:", error);
      }
    };

    // Lógica para el callback de OAuth de Gmail con impresión y control de ejecución única
    const handleGmailOAuthCallback = async () => {
      // 📦 Al volver de Google (cuando tienes code en la URL), recupera userId desde sessionStorage si aún no está cargado
      const effectiveUserId = userId || sessionStorage.getItem('gmail_user_id');

      if (effectiveUserId && code && !codeProcessed.current) {
        console.log('🚀 Ejecutando POST con code:', code); // Imprime el code para depuración
        codeProcessed.current = true; // Marca el código como procesado ANTES de la llamada

        try {
          // Espera medio segundo para asegurar que Clerk haya hidratado completamente
          await new Promise((resolve) => setTimeout(resolve, 500));

          const res = await fetch('/api/integrations/gmail/callback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: effectiveUserId, code }), // Usa effectiveUserId
          });

          if (res.ok) {
            console.log('✅ Callback completado exitosamente');
            setGmailConnected(true); // Actualiza el estado a conectado
            sessionStorage.removeItem('gmail_user_id'); // Limpia después de usarlo
          } else {
            const errorText = await res.text();
            console.error('❌ Error callback:', errorText);
            // Considera usar un modal o un componente de mensaje en lugar de alert
            alert("Error al completar la integración de Gmail. Inténtalo de nuevo.");
          }
        } catch (err) {
          console.error("❌ Network error or fetch problem:", err);
          // Considera usar un modal o un componente de mensaje en lugar de alert
          alert("Error de red al procesar la conexión de Gmail.");
        } finally {
          // Limpia la URL siempre, sin importar si hubo éxito o error en el fetch
          window.history.replaceState({}, '', '/dashboard/integraciones');
        }
      }
    };

    // Ejecuta primero el callback si hay un 'code', sino, verifica el estado
    if (code) {
      handleGmailOAuthCallback();
    } else {
      checkGmailStatus();
    }
  }, [userId, code]); // Dependencias: re-ejecutar si userId o code cambian

  // Función para desconectar Gmail
  const handleDisconnectGmail = async () => {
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

  // Función para enviar un correo electrónico por Gmail
  const handleSendGmailEmail = async () => {
    if (!userId) {
      alert("User not authenticated.");
      return;
    }

    const to = 'cliente@email.com'; // Puedes reemplazar con datos de un formulario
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

  // Función para conectar Gmail: Guarda userId en sessionStorage antes de redirigir
  const handleConnectGmail = () => {
    if (userId) {
      // 🔐 Antes de iniciar el OAuth, guarda el userId en sessionStorage
      sessionStorage.setItem('gmail_user_id', userId);
      window.location.href = '/api/integrations/gmail/auth';
    } else {
      console.warn("userId not available. Cannot initiate Gmail OAuth.");
      alert("Usuario no autenticado. No se puede iniciar la conexión con Gmail.");
    }
  };

  const [integrations, setIntegrations] = useState<Integration[]>([
    {
      id: 'shopify',
      name: 'Shopify',
      description: 'Sincroniza productos, pedidos y clientes para optimizar tu tienda y automatizar tareas con IA.',
      logo: '/logos/shopify-white.png',
      isConnected: false,
      connectPath: '/api/shopify/auth',
    },
    {
      id: 'amazon-seller-central',
      name: 'Amazon Seller Central',
      description: 'Gestiona tu inventario, precios y listings con IA para mejorar tus ventas en Amazon.',
      logo: '/logos/amazon.png',
      isConnected: false,
      connectPath: '/api/amazon/auth',
    },
    {
      id: 'linkedin',
      name: 'LinkedIn',
      description: 'Impulsa tu presencia en LinkedIn: publica con IA, automatiza mensajes y genera más oportunidades.',
      logo: '/logos/linkedin.png',
      isConnected: true,
      connectPath: '/api/linkedin/auth',
    },
    {
      id: 'facebook-ads',
      name: 'Facebook Ads',
      description: 'Conecta tu cuenta de Facebook Ads para analizar, optimizar y crear campañas publicitarias con IA.',
      logo: '/logos/facebook.png',
      isConnected: true,
      connectPath: '/api/facebookads/auth',
    },
    {
      id: 'instagram',
      name: 'Instagram',
      description: 'Programa publicaciones, analiza métricas y gestiona interacciones con IA para crecer en Instagram.',
      logo: '/logos/instagram.png',
      isConnected: false,
      connectPath: '/api/instagram/auth',
    },
    {
      id: 'gmail',
      name: 'Gmail',
      description: 'Automatiza la gestión de correos, clasifica mensajes y redacta respuestas con la ayuda de la IA.',
      logo: '/logos/gmail.png',
      isConnected: false,
      connectPath: '/api/integrations/gmail/auth', // This path will now be handled by handleConnectGmail
    },
    {
      id: 'google-drive',
      name: 'Google Drive',
      description: 'Organiza tus archivos, genera documentos y encuentra información rápidamente con el poder de la IA.',
      logo: '/logos/drive.png',
      isConnected: false,
      connectPath: '/api/drive/auth',
    },
    {
      id: 'notion',
      name: 'Notion',
      description: 'Estructura tu conocimiento, automatiza flujos de trabajo y crea contenido con la asistencia de la IA.',
      logo: '/logos/notion.png',
      isConnected: false,
      connectPath: '/api/notion/auth',
    },
  ]);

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
      // For Gmail, we call our specific handler
      handleConnectGmail();
    } else {
      // For other integrations, use their connectPath directly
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
                      onClick={handleConnectGmail} // Use the new handleConnectGmail function
                      className={`${styles.button} ${styles.connectButton}`}
                    >
                      Conectar Gmail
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
                    {integration.id !== 'shopify' && (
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
                      onClick={handleConnectGmail} // Use the new handleConnectGmail function
                      className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                    >
                      Conectar Gmail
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