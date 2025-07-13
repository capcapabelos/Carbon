'use client';

import { useState } from 'react'; // Importamos useState para manejar el estado de las pestañas
import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta sea correcta
import styles from '@/styles/CompetitorResearchPage.module.css'; // Importa el CSS Module
import { FaSearch, FaFilter, FaChartLine, FaAd, FaStore, FaArrowUp, FaArrowDown } from 'react-icons/fa'; // Iconos para la interfaz

export default function CompetitorResearchPage() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState('products'); // Estado para la pestaña activa

  // Datos de ejemplo para las tablas (luego vendrán del backend)
  const productData = [
    { id: 1, image: '/images/product-placeholder.png', name: 'Producto Ganador A', niche: 'Hogar', estimatedSales: '$150k', engagement: '80%', trend: 'up' },
    { id: 2, image: '/images/product-placeholder.png', name: 'Producto Innovador B', niche: 'Tecnología', estimatedSales: '$90k', engagement: '65%', trend: 'down' },
    { id: 3, image: '/images/product-placeholder.png', name: 'Producto de Temporada C', niche: 'Moda', estimatedSales: '$120k', engagement: '75%', trend: 'up' },
  ];

  const adData = [
    { id: 1, platform: 'Facebook', type: 'Video', spend: '$5k', engagement: '92%', creative: 'Ad Creativo 1', link: '#' },
    { id: 2, platform: 'Instagram', type: 'Imagen', spend: '$3k', engagement: '78%', creative: 'Ad Llamativo 2', link: '#' },
    { id: 3, platform: 'TikTok', type: 'Video', spend: '$7k', engagement: '88%', creative: 'Ad Viral 3', link: '#' },
  ];

  const storeData = [
    { id: 1, logo: '/images/store-logo-placeholder.png', name: 'Tienda Mega Éxito', niche: 'Electrónica', estimatedTraffic: '200k', apps: ['Loox', 'Oberlo'], link: '#' },
    { id: 2, logo: '/images/store-logo-placeholder.png', name: 'Boutique Trendy', niche: 'Ropa', estimatedTraffic: '150k', apps: ['Klaviyo', 'Shopify Flow'], link: '#' },
    { id: 3, logo: '/images/store-logo-placeholder.png', name: 'Hogar y Confort', niche: 'Decoración', estimatedTraffic: '180k', apps: ['Recart', 'PageFly'], link: '#' },
  ];


  // Función para renderizar el contenido de la pestaña activa
  const renderTabContent = () => {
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
                    ) : (
                      <span className={styles.trendDown}><FaArrowDown className={styles.trendDownIcon} /></span>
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
    return <p className={styles.loadingMessage}>{t('radar.loadingContent') || 'Cargando contenido...'}</p>;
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
            <FaChartLine /> {t('radar.title') || 'Radar de Éxito AI'}
          </h2>
          <p className={styles.radarIntro}>
            {t('radar.introDescription') || 'Descubre los productos, anuncios y tiendas más exitosos impulsados por nuestra inteligencia artificial. Actualizaciones constantes para que siempre estés un paso adelante.'}
          </p>
        </div>

        {/* Barra de Búsqueda y Filtros */}
        <div className={styles.searchFilterBar}>
          <div className={styles.searchInputGroup}>
            <FaSearch />
            <input
              type="text"
              placeholder={t('radar.searchPlaceholder') || 'Buscar productos, nichos o tiendas...'}
              className={styles.searchInput}
            />
          </div>
          <div className={styles.filterGroup}>
            <select className={styles.filterSelect}>
              <option value="">{t('radar.filter.category') || 'Categoría'}</option>
              <option value="electronics">Electrónica</option>
              <option value="fashion">Moda</option>
              <option value="home">Hogar</option>
              <option value="beauty">Belleza</option>
            </select>
            <select className={styles.filterSelect}>
              <option value="">{t('radar.filter.salesRange') || 'Rango de Ventas'}</option>
              <option value="10k-50k">$10k - $50k</option>
              <option value="50k-100k">$50k - $100k</option>
              <option value="100k+">$100k+</option>
            </select>
            <button className={styles.applyFiltersButton}>
              <FaFilter /> {t('radar.filter.apply') || 'Aplicar Filtros'}
            </button>
          </div>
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
        </div>

        {/* Área de Contenido de Pestañas */}
        <div className={styles.radarContentArea}>
          {renderTabContent()}
        </div>
      </div>

      {/* Secciones existentes, movidas para ir después del Radar si se desea */}
      {/* Podrías eliminarlas o mantenerlas aquí según la estructura final que prefieras */}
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