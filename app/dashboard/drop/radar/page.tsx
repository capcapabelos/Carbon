'use client';

import React, { useState, useEffect, useCallback } from 'react'; // ¡Línea crucial añadida!
import { useLanguage } from '@/context/LanguageContext';
import styles from '@/styles/CompetitorResearchPage.module.css'; // Asegúrate de tener este CSS
import {
  FaSearch, FaFilter, FaChartLine, FaAd, FaStore,
  FaArrowUp, FaArrowDown, FaSpinner, FaLightbulb, FaRobot, FaMagic, FaRegStar
} from 'react-icons/fa'; // Iconos para la interfaz, añadimos FaSpinner, FaLightbulb, FaRobot, FaMagic, FaRegStar

// --- Definiciones de Tipos de Datos (Interfaces para el Frontend) ---
// Estas deben coincidir con las interfaces de tu route.ts
interface ProductData {
  id: number;
  image: string;
  name: string;
  niche: string;
  estimated_sales: string;
  engagement: string;
  trend: 'up' | 'down' | 'stable';
  profit_margin_est?: string;
  supplier_link?: string;
  ai_insight?: string;
}

interface AdsData {
  id: number;
  platform: string;
  type: string;
  spend: string;
  engagement: string;
  creative: string;
  link: string;
  target_audience_est?: string;
  cta_effectiveness?: string;
}

interface StoreData {
  id: number;
  logo: string;
  name: string;
  niche: string;
  estimated_traffic: string;
  apps: string[];
  link: string;
  conversion_rate_est?: string;
  ai_strategy_summary?: string;
}

export default function CompetitorResearchPage() {
  const { t } = useLanguage();
  // Añadimos 'insights' como una posible pestaña activa
  const [activeTab, setActiveTab] = useState<'products' | 'ads' | 'stores' | 'insights'>('products');

  // Estados para los datos obtenidos de la API
  const [fetchedProductData, setFetchedProductData] = useState<ProductData[]>([]);
  const [fetchedAdData, setFetchedAdData] = useState<AdsData[]>([]);
  const [fetchedStoreData, setFetchedStoreData] = useState<StoreData[]>([]);

  // Estados para los filtros y búsqueda
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedSalesRange, setSelectedSalesRange] = useState('');
  const [minProfitMargin, setMinProfitMargin] = useState(''); // Nuevo filtro
  const [minEngagement, setMinEngagement] = useState(''); // Nuevo filtro

  // Estados para el manejo de la carga y errores
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estado para las recomendaciones generales (se poblarán desde fetchedProductData si activeTab es 'insights')
  const [aiRecommendations, setAiRecommendations] = useState<ProductData[]>([]);

  // Función para obtener los datos del backend
  const fetchRadarData = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      // Construye la URL de la API con los parámetros
      const queryParams = new URLSearchParams({
        // Si es insights, buscamos productos para la data base de insights
        tab: activeTab === 'insights' ? 'products' : activeTab,
        search: searchTerm,
        // La categoría solo aplica a productos, tiendas y ahora insights
        category: (activeTab === 'products' || activeTab === 'stores' || activeTab === 'insights') ? selectedCategory : '',
        // El rango de ventas solo aplica a productos y insights
        sales: (activeTab === 'products' || activeTab === 'insights') ? selectedSalesRange : '',
        min_profit_margin: (activeTab === 'products' || activeTab === 'insights') ? minProfitMargin : '', // Enviar nuevo filtro
        min_engagement: activeTab === 'ads' ? minEngagement : '', // Enviar nuevo filtro
      }).toString();

      const response = await fetch(`/api/drop/radar?${queryParams}`);

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || `HTTP error! status: ${response.status}`);
      }

      const result = await response.json();

      // Actualiza el estado de los datos según la pestaña activa
      if (activeTab === 'products' || activeTab === 'insights') {
        setFetchedProductData(result.data as ProductData[]);
        // Si la pestaña es 'insights', usa los productos para las recomendaciones
        if (activeTab === 'insights') {
            setAiRecommendations(result.data as ProductData[]);
        }
      } else if (activeTab === 'ads') {
        setFetchedAdData(result.data as AdsData[]);
      } else if (activeTab === 'stores') {
        setFetchedStoreData(result.data as StoreData[]);
      }

    } catch (err: any) {
      console.error('Error fetching radar data:', err);
      setError(err.message || 'Failed to fetch data.');
    } finally {
      setIsLoading(false);
    }
  }, [activeTab, searchTerm, selectedCategory, selectedSalesRange, minProfitMargin, minEngagement]); // Dependencias del useCallback

  // Usa useEffect para llamar a la API cada vez que cambian las dependencias
  useEffect(() => {
    fetchRadarData();
  }, [fetchRadarData]); // Dependencia del useEffect es la función fetchRadarData


  // Función para renderizar el contenido de la pestaña activa
  const renderTabContent = () => {
    if (isLoading) {
      return (
        <div className={styles.loadingContainer}>
          <FaSpinner className={styles.spinner} />
          <p>{t('radar.loadingContent') || 'Cargando inteligencia de mercado...'}</p>
        </div>
      );
    }

    if (error) {
      return (
        <div className={styles.errorMessage}>
          <p>{t('radar.errorMessage') || 'Error al cargar los datos:'} {error}</p>
          <button onClick={fetchRadarData} className={styles.retryButton}>
            {t('radar.retryButton') || 'Reintentar'}
          </button>
        </div>
      );
    }

    // --- Contenido de la Pestaña "Recomendaciones AI" ---
    if (activeTab === 'insights') {
        if (aiRecommendations.length === 0) {
            return <p className={styles.noResultsMessage}>{t('radar.noInsights') || 'No se generaron recomendaciones de IA basadas en los criterios actuales.'}</p>;
        }
        return (
            <div className={styles.insightsGrid}>
                {aiRecommendations.map((item, index) => (
                    <div key={item.id || index} className={styles.insightCard}>
                        <img src={item.image || '/images/product-placeholder.png'} alt={item.name} className={styles.insightImage} />
                        <h3 className={styles.insightTitle}>{item.name}</h3>
                        <p className={styles.insightDetail}>**{t('radar.table.niche') || 'Nicho'}:** {item.niche}</p>
                        <p className={styles.insightDetail}>**{t('radar.table.estimatedSales') || 'Ventas Est.'}:** {item.estimated_sales}</p>
                        <p className={styles.insightDetail}>**{t('radar.table.profitMargin') || 'Margen Est.'}:** {item.profit_margin_est || 'N/A'}</p>
                        <p className={styles.insightDetail}>
                            <FaRobot className={styles.aiIcon} />
                            **{t('radar.aiInsight') || 'Insight AI'}:** {item.ai_insight || (t('radar.analysisInProgress') || 'Análisis en profundidad disponible.')}
                        </p>
                        <div className={styles.insightActions}>
                            {item.supplier_link && (
                                <a href={item.supplier_link} target="_blank" rel="noopener noreferrer" className={styles.insightButton}>
                                    <FaRegStar /> {t('radar.findSupplier') || 'Ver Proveedor'}
                                </a>
                            )}
                            <button className={styles.insightButton}>
                                <FaLightbulb /> {t('radar.fullReport') || 'Reporte Completo'}
                            </button>
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    // --- Contenido de las Pestañas de Datos (Productos, Anuncios, Tiendas) ---
    let currentData: ProductData[] | AdsData[] | StoreData[] = [];
    let headers: { key: string, label: string }[] = [];
    let renderRows: (item: any) => JSX.Element;

    if (activeTab === 'products') {
      currentData = fetchedProductData;
      headers = [
        { key: 'product', label: t('radar.table.product') || 'Producto' },
        { key: 'niche', label: t('radar.table.niche') || 'Nicho' },
        { key: 'estimatedSales', label: t('radar.table.estimatedSales') || 'Est. Ventas' },
        { key: 'profitMargin', label: t('radar.table.profitMargin') || 'Margen Est.' }, // Nuevo encabezado
        { key: 'engagement', label: t('radar.table.engagement') || 'Engagement Ads' },
        { key: 'trend', label: t('radar.table.trend') || 'Tendencia' },
        { key: 'actions', label: t('radar.table.actions') || 'Acciones' },
      ];
      renderRows = (product: ProductData) => (
        <tr key={product.id}>
          <td>
            <div className={styles.productCell}>
              <img src={product.image} alt={product.name} className={styles.productImage} />
              <span>{product.name}</span>
            </div>
          </td>
          <td>{product.niche}</td>
          <td>{product.estimated_sales}</td>
          <td>{product.profit_margin_est || 'N/A'}</td> {/* Muestra el nuevo dato */}
          <td>{product.engagement}</td>
          <td>
            {product.trend === 'up' ? (
              <span className={styles.trendUp}><FaArrowUp /></span>
            ) : product.trend === 'down' ? (
              <span className={styles.trendDown}><FaArrowDown className={styles.trendDownIcon} /></span>
            ) : (
                <span className={styles.trendStable}>-</span> // Nuevo estado 'stable'
            )}
          </td>
          <td>
            <button className={styles.actionButton}>{t('radar.table.viewDetails') || 'Ver Detalles'}</button>
          </td>
        </tr>
      );
    } else if (activeTab === 'ads') {
      currentData = fetchedAdData;
      headers = [
        { key: 'platform', label: t('radar.table.platform') || 'Plataforma' },
        { key: 'type', label: t('radar.table.type') || 'Tipo' },
        { key: 'spend', label: t('radar.table.spend') || 'Gasto Est.' },
        { key: 'engagement', label: t('radar.table.engagement') || 'Engagement Ads' },
        { key: 'creative', label: t('radar.table.creative') || 'Creativo' },
        { key: 'targetAudience', label: t('radar.table.targetAudience') || 'Audiencia Obj.' }, // Nuevo encabezado
        { key: 'ctaEffectiveness', label: t('radar.table.ctaEffectiveness') || 'Efect. CTA' }, // Nuevo encabezado
        { key: 'actions', label: t('radar.table.actions') || 'Acciones' },
      ];
      renderRows = (ad: AdsData) => (
        <tr key={ad.id}>
          <td>{ad.platform}</td>
          <td>{ad.type}</td>
          <td>{ad.spend}</td>
          <td>{ad.engagement}</td>
          <td>{ad.creative}</td>
          <td>{ad.target_audience_est || 'N/A'}</td> {/* Muestra el nuevo dato */}
          <td>{ad.cta_effectiveness || 'N/A'}</td> {/* Muestra el nuevo dato */}
          <td>
            <a href={ad.link} target="_blank" rel="noopener noreferrer" className={styles.actionButton}>{t('radar.table.viewAd') || 'Ver Anuncio'}</a>
          </td>
        </tr>
      );
    } else if (activeTab === 'stores') {
      currentData = fetchedStoreData;
      headers = [
        { key: 'store', label: t('radar.table.store') || 'Tienda' },
        { key: 'niche', label: t('radar.table.niche') || 'Nicho' },
        { key: 'traffic', label: t('radar.table.traffic') || 'Tráfico Est.' },
        { key: 'conversionRate', label: t('radar.table.conversionRate') || 'Tasa Conv. Est.' }, // Nuevo encabezado
        { key: 'apps', label: t('radar.table.apps') || 'Apps Clave' },
        { key: 'strategySummary', label: t('radar.table.strategySummary') || 'Estrategia AI' }, // Nuevo encabezado
        { key: 'actions', label: t('radar.table.actions') || 'Acciones' },
      ];
      renderRows = (store: StoreData) => (
        <tr key={store.id}>
          <td>
            <div className={styles.storeCell}>
              <img src={store.logo} alt={store.name} className={styles.storeLogo} />
              <a href={store.link} target="_blank" rel="noopener noreferrer" className={styles.storeLink}>{store.name}</a>
            </div>
          </td>
          <td>{store.niche}</td>
          <td>{store.estimated_traffic}</td>
          <td>{store.conversion_rate_est || 'N/A'}</td> {/* Muestra el nuevo dato */}
          <td>
            <div className={styles.appsList}>
              {store.apps.map((app, index) => (
                <span key={index} className={styles.appTag}>{app}</span>
              ))}
            </div>
          </td>
          <td>{store.ai_strategy_summary || (t('radar.analysisInProgress') || 'Análisis en proceso...')}</td> {/* Muestra el nuevo dato */}
          <td>
            <button className={styles.actionButton}>{t('radar.table.spyStore') || 'Espiar Tienda'}</button>
          </td>
        </tr>
      );
    }

    // Mensaje si no hay resultados para las tablas de datos
    if (currentData.length === 0) {
      return <p className={styles.noResultsMessage}>{t('radar.noResults') || 'No se encontraron resultados para su búsqueda.'}</p>;
    }

    return (
      <div className={styles.tableWrapper}>
        <table className={styles.dataTable}>
          <thead>
            <tr>
              {headers.map(header => (
                <th key={header.key}>{header.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {currentData.map(renderRows)}
          </tbody>
        </table>
      </div>
    );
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
            <FaMagic /> {t('radar.title') || 'Radar de Éxito AI: Tu Centro de Mando'}
          </h2>
          <p className={styles.radarIntro}>
            {t('radar.introDescriptionEnhanced') || 'Descubre los **productos, anuncios y tiendas más rentables**, con **análisis predictivos, márgenes de beneficio estimados y estrategias de IA**. Actualizaciones constantes para que siempre estés a la vanguardia, ¡superando a la competencia!'}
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
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className={styles.filterGroup}>
            {/* La categoría aplica a productos, tiendas e insights */}
            {(activeTab === 'products' || activeTab === 'stores' || activeTab === 'insights') && (
              <select
                className={styles.filterSelect}
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
              >
                <option value="">{t('radar.filter.category') || 'Categoría'}</option>
                <option value="deportes">Deportes</option>
                <option value="tecnología">Tecnología</option>
                <option value="hogar">Hogar</option>
                <option value="moda">Moda</option>
                <option value="belleza">Belleza</option>
                <option value="electrónica">Electrónica</option>
                <option value="mascotas">Mascotas</option>
                {/* Agrega más opciones de categoría según sea necesario */}
              </select>
            )}
            {/* Rango de Ventas y Margen de Beneficio solo para productos e insights */}
            {(activeTab === 'products' || activeTab === 'insights') && (
              <>
                <select
                  className={styles.filterSelect}
                  value={selectedSalesRange}
                  onChange={(e) => setSelectedSalesRange(e.target.value)}
                >
                  <option value="">{t('radar.filter.salesRange') || 'Rango de Ventas'}</option>
                  <option value="10k-50k">$10k - $50k</option>
                  <option value="50k-100k">$50k - $100k</option>
                  <option value="100k+">$100k+</option>
                </select>
                <select
                    className={styles.filterSelect}
                    value={minProfitMargin}
                    onChange={(e) => setMinProfitMargin(e.target.value)}
                >
                    <option value="">{t('radar.filter.minProfitMargin') || 'Margen Min. (%)'}</option>
                    <option value="20">20%+</option>
                    <option value="30">30%+</option>
                    <option value="40">40%+</option>
                </select>
              </>
            )}
            {/* Engagement Mínimo solo para anuncios */}
            {activeTab === 'ads' && (
                <select
                    className={styles.filterSelect}
                    value={minEngagement}
                    onChange={(e) => setMinEngagement(e.target.value)}
                >
                    <option value="">{t('radar.filter.minEngagement') || 'Engagement Min.'}</option>
                    <option value="70">70%+</option>
                    <option value="80">80%+</option>
                    <option value="90">90%+</option>
                </select>
            )}
            <button className={styles.applyFiltersButton} onClick={fetchRadarData} disabled={isLoading}>
              <FaFilter /> {t('radar.filter.apply') || 'Aplicar Filtros'}
            </button>
          </div>
        </div>

        {/* Pestañas de Navegación */}
        <div className={styles.tabsContainer}>
          <button
            className={`${styles.tabButton} ${activeTab === 'products' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('products')}
            disabled={isLoading}
          >
            <FaChartLine /> {t('radar.tab.products') || 'Productos'}
          </button>
          <button
            className={`${styles.tabButton} ${activeTab === 'ads' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('ads')}
            disabled={isLoading}
          >
            <FaAd /> {t('radar.tab.ads') || 'Anuncios'}
          </button>
          <button
            className={`${styles.tabButton} ${activeTab === 'stores' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('stores')}
            disabled={isLoading}
          >
            <FaStore /> {t('radar.tab.stores') || 'Tiendas'}
          </button>
          <button
            className={`${styles.tabButton} ${activeTab === 'insights' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('insights')}
            disabled={isLoading}
          >
            <FaLightbulb /> {t('radar.tab.insights') || 'Recomendaciones AI'}
          </button>
        </div>

        {/* Área de Contenido de Pestañas */}
        <div className={styles.radarContentArea}>
          {renderTabContent()}
        </div>
      </div>

      {/* Secciones Informativas Adicionales (con texto mejorado) */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.specificSearchesTitle') || 'Búsquedas Inteligentes y Descubrimiento Preciso'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.specificSearchesDescription') || 'Realiza búsquedas ultrasegmentadas en un mar de datos para identificar no solo productos y anuncios, sino también las tiendas exactas que los están impulsando. **Descubre a tus principales competidores y sus estrategias en segundos.**'}
        </p>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.strategiesAppsTitle') || 'Análisis Profundo de Estrategias y Tecnología Competitiva'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.strategiesAppsDescription') || (
            <>
              No solo sabrás qué venden, sino **cómo lo venden**. Aprende de las estrategias de los líderes del mercado: sus productos más vendidos, su estructura de precios y tácticas de marketing. Lo más valioso: **identifica las aplicaciones clave que utilizan tus competidores** para optimizar sus tiendas y réplicas su éxito.
            </>
          )}
        </p>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.stayAheadTitle') || 'Proyección de Futuro: Siempre un Paso Adelante con IA'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.stayAheadDescriptionEnhanced') || 'Este no es solo un radar, es tu **bola de cristal para el e-commerce**. Nuestra IA te ayuda a detectar cambios en el mercado y tendencias emergentes antes que nadie. Con **proyecciones de rendimiento y alertas personalizadas**, podrás ajustar proactivamente tus estrategias para asegurar una ventaja competitiva duradera y un crecimiento exponencial.'}
        </p>
      </div>
    </div>
  );
}