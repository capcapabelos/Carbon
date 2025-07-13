'use client';

import { useState } from 'react';
import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta es correcta
import styles from '@/styles/CompetitorResearchPage.module.css'; // Importa el CSS Module
import { FaChartLine, FaAd, FaStore, FaArrowUp, FaArrowDown } from 'react-icons/fa'; // Iconos básicos

// --- Definiciones de Tipos de Datos (Interfaces Básicas) ---
interface ProductData {
  id: number;
  image: string;
  name: string;
  niche: string;
  estimatedSales: string;
  engagement: string;
  trend: 'up' | 'down' | 'stable';
}

interface AdData {
  id: number;
  platform: string;
  type: string;
  spend: string;
  engagement: string;
  creative: string;
  link: string;
}

interface StoreData {
  id: number;
  logo: string;
  name: string;
  niche: string;
  estimatedTraffic: string;
  apps: string[];
  link: string;
}

export default function CompetitorResearchPage() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<'products' | 'ads' | 'stores'>('products');

  // --- Datos de ejemplo (simulados, no vienen de API) ---
  const productData: ProductData[] = [
    { id: 1, image: '/images/product-placeholder.png', name: 'Zapatillas Deportivas Ultra', niche: 'Deportes', estimatedSales: '$180k', engagement: '85%', trend: 'up' },
    { id: 2, image: '/images/product-placeholder.png', name: 'Smartwatch Avanzado X', niche: 'Tecnología', estimatedSales: '$210k', engagement: '90%', trend: 'up' },
    { id: 3, image: '/images/product-placeholder.png', name: 'Libro de Cocina Rápida', niche: 'Hogar', estimatedSales: '$50k', engagement: '60%', trend: 'down' },
  ];

  const adData: AdData[] = [
    { id: 1, platform: 'Facebook', type: 'Video', spend: '$8k', engagement: '95%', creative: 'Anuncio Viral Fitness', link: '#' },
    { id: 2, platform: 'Instagram', type: 'Imagen', spend: '$4k', engagement: '80%', creative: 'Anuncio Moda Verano', link: '#' },
    { id: 3, platform: 'TikTok', type: 'Video Corto', spend: '$6k', engagement: '92%', creative: 'Tutorial de Belleza', link: '#' },
  ];

  const storeData: StoreData[] = [
    { id: 1, logo: '/images/store-logo-placeholder.png', name: 'GadgetGenius', niche: 'Electrónica', estimatedTraffic: '250k', apps: ['Klaviyo', 'Judge.me'], link: '#' },
    { id: 2, logo: '/images/store-logo-placeholder.png', name: 'FashionFlow', niche: 'Moda', estimatedTraffic: '180k', apps: ['Privy', 'Loox'], link: '#' },
    { id: 3, logo: '/images/store-logo-placeholder.png', name: 'PetParadise', niche: 'Mascotas', estimatedTraffic: '100k', apps: ['Gorgias', 'Shopify Flow'], link: '#' },
  ];

  // Función para renderizar el contenido de la pestaña activa
  const renderTabContent = () => {
    // Ya no declaramos 'renderRows' aquí. Renderizaremos directamente dentro de cada if.

    if (activeTab === 'products') {
      return (
        <div className={styles.tableWrapper}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>{t('radar.table.product') || 'Producto'}</th>
                <th>{t('radar.table.niche') || 'Nicho'}</th>
                <th>{t('radar.table.estimatedSales') || 'Est. Ventas'}</th>
                <th>{t('radar.table.engagement') || 'Engagement Ads'}</th>
                <th>{t('radar.table.trend') || 'Tendencia'}</th>
                <th>{t('radar.table.actions') || 'Acciones'}</th>
              </tr>
            </thead>
            <tbody>
              {productData.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className={styles.productCell}>
                      <img src={product.image} alt={product.name} className={styles.productImage} />
                      <span>{product.name}</span>
                    </div>
                  </td>
                  <td>{product.niche}</td>
                  <td>{product.estimatedSales}</td>
                  <td>{product.engagement}</td>
                  <td>
                    {product.trend === 'up' ? (
                      <span className={styles.trendUp}><FaArrowUp /></span>
                    ) : product.trend === 'down' ? (
                      <span className={styles.trendDown}><FaArrowDown className={styles.trendDownIcon} /></span>
                    ) : (
                        <span className={styles.trendStable}>-</span>
                    )}
                  </td>
                  <td>
                    <button className={styles.actionButton}>{t('radar.table.viewDetails') || 'Ver Detalles'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    } else if (activeTab === 'ads') {
      return (
        <div className={styles.tableWrapper}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>{t('radar.table.platform') || 'Plataforma'}</th>
                <th>{t('radar.table.type') || 'Tipo'}</th>
                <th>{t('radar.table.spend') || 'Gasto Est.'}</th>
                <th>{t('radar.table.engagement') || 'Engagement Ads'}</th>
                <th>{t('radar.table.creative') || 'Creativo'}</th>
                <th>{t('radar.table.actions') || 'Acciones'}</th>
              </tr>
            </thead>
            <tbody>
              {adData.map((ad) => (
                <tr key={ad.id}>
                  <td>{ad.platform}</td>
                  <td>{ad.type}</td>
                  <td>{ad.spend}</td>
                  <td>{ad.engagement}</td>
                  <td>{ad.creative}</td>
                  <td>
                    <a href={ad.link} target="_blank" rel="noopener noreferrer" className={styles.actionButton}>{t('radar.table.viewAd') || 'Ver Anuncio'}</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    } else if (activeTab === 'stores') {
      return (
        <div className={styles.tableWrapper}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th>{t('radar.table.store') || 'Tienda'}</th>
                <th>{t('radar.table.niche') || 'Nicho'}</th>
                <th>{t('radar.table.traffic') || 'Tráfico Est.'}</th>
                <th>{t('radar.table.apps') || 'Apps Clave'}</th>
                <th>{t('radar.table.actions') || 'Acciones'}</th>
              </tr>
            </thead>
            <tbody>
              {storeData.map((store) => (
                <tr key={store.id}>
                  <td>
                    <div className={styles.storeCell}>
                      <img src={store.logo} alt={store.name} className={styles.storeLogo} />
                      <a href={store.link} target="_blank" rel="noopener noreferrer" className={styles.storeLink}>{store.name}</a>
                    </div>
                  </td>
                  <td>{store.niche}</td>
                  <td>{store.estimatedTraffic}</td>
                  <td>
                    <div className={styles.appsList}>
                      {store.apps.map((app, index) => (
                        <span key={index} className={styles.appTag}>{app}</span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <button className={styles.actionButton}>{t('radar.table.spyStore') || 'Espiar Tienda'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    // Mensaje por defecto si no hay pestaña activa (nunca debería ocurrir con el useState inicial)
    return <p className={styles.noResultsMessage}>{t('radar.noResults') || 'Selecciona una pestaña.'}</p>;
  };

  return (
    <div className={styles.container}>
      {/* Título Principal */}
      <h1 className={styles.title}>
        {t('competitorResearch.title') || 'Investigación de Competidores'}
      </h1>

      {/* Descripción Introductoria */}
      <p className={styles.introText}>
        {t('competitorResearch.introDescription') || 'Esta herramienta es fundamental para entender el panorama competitivo. Ayuda a encontrar y monitorear tiendas para obtener insights valiosos sobre sus estrategias operativas y de marketing.'}
      </p>

      {/* --- Sección del Radar --- */}
      <div className={styles.radarSection}>
        <div className={styles.radarHeader}>
          <h2 className={styles.radarSectionTitle}>
            <FaChartLine /> {t('radar.title') || 'Radar de Éxito'}
          </h2>
          <p className={styles.radarIntro}>
            {t('radar.introDescription') || 'Descubre los productos, anuncios y tiendas más exitosos. Actualizaciones constantes para que siempre estés un paso adelante.'}
          </p>
        </div>

        {/* Barra de Búsqueda y Filtros - Simplificada o eliminada */}
        <div className={styles.searchFilterBar}>
            {/* Solo un placeholder básico sin funcionalidad */}
            <input type="text" placeholder={t('radar.searchPlaceholder') || 'Buscar...'} className={styles.searchInput} />
        </div>

        {/* Pestañas de Navegación */}
        <div className={styles.tabsContainer}>
          <button
            className={`${styles.tabButton} ${activeTab === 'products' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('products')}
          >
            <FaChartLine /> {t('radar.tab.products') || 'Productos'}
          </button>
          <button
            className={`${styles.tabButton} ${activeTab === 'ads' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('ads')}
          >
            <FaAd /> {t('radar.tab.ads') || 'Anuncios'}
          </button>
          <button
            className={`${styles.tabButton} ${activeTab === 'stores' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('stores')}
          >
            <FaStore /> {t('radar.tab.stores') || 'Tiendas'}
          </button>
          {/* La pestaña de Recomendaciones AI ha sido eliminada en esta versión básica */}
        </div>

        {/* Área de Contenido de Pestañas */}
        <div className={styles.radarContentArea}>
          {renderTabContent()}
        </div>
      </div>

      {/* Secciones Informativas Adicionales - Mantenidas como texto plano */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.specificSearchesTitle') || 'Búsquedas Específicas y Descubrimiento de Tiendas'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.specificSearchesDescription') || 'Permite realizar búsquedas muy específicas en millones de listados de productos para descubrir qué tiendas venden los productos que se están investigando. Así, puedes identificar rápidamente a tus principales competidores.'}
        </p>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.strategiesAppsTitle') || 'Análisis de Estrategias, Precios y Aplicaciones'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.strategiesAppsDescription') || (
            <>
              Los usuarios pueden aprender sobre las estrategias de los competidores, incluyendo sus productos más vendidos, precios y tácticas de marketing. Un aspecto particularmente útil es la capacidad de <span className={styles.highlight}>identificar las aplicaciones que utilizan los competidores</span>, lo que puede revelar herramientas o estrategias de optimización de tiendas clave.
            </>
          )}
        </p>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.stayAheadTitle') || 'Mantén tu Negocio a la Vanguardia'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.stayAheadDescription') || 'El objetivo principal de esta herramienta es ayudarte a mantener tu negocio millas por delante de otros vendedores. Al observar de cerca el rendimiento de ventas de la competencia y detectar cambios en el mercado antes que otros, puedes ajustar proactivamente tus propias estrategias para mantener una ventaja competitiva duradera.'}
        </p>
      </div>
    </div>
  );
}