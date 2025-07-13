// components/SalesTrackerPage.tsx
'use client';

import { useLanguage } from '@/context/LanguageContext';
import { useEffect, useState, useCallback } from 'react';
import styles from '@/styles/SalesTrackerPage.module.css';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

// Iconos simples (puedes usar una librería como react-icons para algo más profesional)
const PlusIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"></line>
    <line x1="5" y1="12" x2="19" y2="12"></line>
  </svg>
);

const TrashIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </svg>
);

const DownloadIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
    <polyline points="7 10 12 15 17 10"></polyline>
    <line x1="12" y1="15" x2="12" y2="3"></line>
  </svg>
);

const ChartIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v18h18"></path>
        <path d="M18.7 8.3L15 12l-3.7-3.7L7 16"></path>
    </svg>
);

const DollarSignIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="12" y1="1" x2="12" y2="23"></line>
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
    </svg>
);

const ShoppingCartIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="21" r="1"></circle>
        <circle cx="20" cy="21" r="1"></circle>
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
    </svg>
);

const BoxIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 8L2.01 12 21 16 21 8Z"></path>
        <path d="M22 12l-8.7-8.7c-.4-.4-1-.4-1.4 0L6 12"></path>
        <path d="M22 12l-8.7 8.7c-.4.4-1 .4-1.4 0L6 12"></path>
    </svg>
);


// Interfaz para un producto simplificado (para los topProducts del tracker)
interface TrackerProduct {
  id: string;
  name: string;
  imageUrl: string;
  price: number;
  sales: number; // Ventas dentro del periodo de seguimiento
}

// Interfaz para los datos de ventas diarias
interface DailySale {
  date: string;
  revenue: number;
  sales: number;
}

// Interfaz para los datos de seguimiento de la tienda/producto
interface TrackerData {
  storeUrl: string;
  storeName: string;
  totalRevenue: number;
  totalSales: number;
  uniqueProducts: number;
  dailySales: DailySale[];
  topProducts: TrackerProduct[];
  storeApps: string[];
  storeTheme: string;
  lastUpdated: string;
  dataType: 'real' | 'mock'; // Añadir para distinguir
}

// Interfaz para el estado de cada elemento rastreado
interface TrackedItem {
  id: string; // Usamos la URL como ID para simplificar
  url: string;
  data: TrackerData | null;
  loading: boolean;
  error: string | null;
}

export default function SalesTrackerPage() {
  const { t } = useLanguage();

  const [newUrl, setNewUrl] = useState('');
  const [trackedItems, setTrackedItems] = useState<TrackedItem[]>([]);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Cargar elementos rastreados desde localStorage al inicio
  useEffect(() => {
    const storedItems = localStorage.getItem('trackedSalesItems');
    if (storedItems) {
      setTrackedItems(JSON.parse(storedItems));
      // Recargar datos para asegurarse de que sean los más recientes
      JSON.parse(storedItems).forEach((item: TrackedItem) => {
        fetchTrackerData(item.url);
      });
    }
  }, []);

  // Guardar elementos rastreados en localStorage cada vez que cambian
  useEffect(() => {
    localStorage.setItem('trackedSalesItems', JSON.stringify(trackedItems));
  }, [trackedItems]);

  const fetchTrackerData = useCallback(async (url: string) => {
    setTrackedItems(prevItems =>
      prevItems.map(item =>
        item.url === url ? { ...item, loading: true, error: null } : item
      )
    );
    try {
      const response = await fetch(`/api/drop/shopify-tracker?storeUrl=${encodeURIComponent(url)}`);
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Error desconocido' }));
        throw new Error(errorData.message || `HTTP error! status: ${response.status}`);
      }
      const data: TrackerData = await response.json();
      setTrackedItems(prevItems =>
        prevItems.map(item =>
          item.url === url ? { ...item, data: data, loading: false, error: null } : item
        )
      );
    } catch (err: any) {
      console.error(`Error al rastrear ${url}:`, err);
      setTrackedItems(prevItems =>
        prevItems.map(item =>
          item.url === url ? { ...item, loading: false, error: err.message } : item
        )
      );
    }
  }, []);

  const handleAddTrackerItem = async () => {
    if (!newUrl.trim()) {
      setGlobalError('Por favor, introduce una URL válida.');
      return;
    }
    const normalizedUrl = newUrl.trim().toLowerCase(); // Normalizar URL para evitar duplicados
    if (trackedItems.some(item => item.url.toLowerCase() === normalizedUrl)) {
      setGlobalError('Esta URL ya está siendo rastreada.');
      return;
    }

    setGlobalError(null);
    const newItem: TrackedItem = {
      id: normalizedUrl, // Usar URL normalizada como ID
      url: normalizedUrl,
      data: null,
      loading: true,
      error: null,
    };
    setTrackedItems(prevItems => [...prevItems, newItem]);
    setNewUrl(''); // Limpiar input
    await fetchTrackerData(newItem.url);
  };

  const handleRemoveTrackerItem = (urlToRemove: string) => {
    setTrackedItems(prevItems => prevItems.filter(item => item.url !== urlToRemove));
  };

  const handleRefreshTrackerItem = (urlToRefresh: string) => {
    fetchTrackerData(urlToRefresh);
  };

  const handleDownloadReport = (data: TrackerData) => {
    const filename = `${data.storeName.replace(/\s/g, '_')}_sales_report.json`;
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    // Usar un modal personalizado en lugar de alert
    alert(`Informe de ventas para ${data.storeName} descargado como ${filename}`);
  };

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>
        {t('salesTracker.title') || 'Rastreador de Ventas'}
      </h1>

      <p className={styles.introText}>
        {t('salesTracker.introDescription') || 'El Rastreador de Ventas es una herramienta dinámica que permite el monitoreo en tiempo real del rendimiento de ventas de múltiples tiendas.'}
      </p>

      {/* Sección para añadir tiendas/productos */}
      <div className={styles.addTrackerSection}>
        <input
          type="text"
          placeholder="Introduce URL de tienda o producto Shopify (ej: tienda.myshopify.com)"
          className={styles.urlInput}
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          onKeyPress={(e) => {
            if (e.key === 'Enter') {
              handleAddTrackerItem();
            }
          }}
        />
        <button onClick={handleAddTrackerItem} className={styles.addButton}>
          <PlusIcon />
          <span>Añadir a Rastreador</span>
        </button>
        {globalError && <p className={styles.globalError}>{globalError}</p>}
      </div>

      {/* Sección de Monitoreo */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('salesTracker.monitoringTitle') || 'Tiendas y Productos Rastreados'}
        </h2>
        <p className={styles.sectionContent}>
          {t('salesTracker.monitoringDescription') || 'Monitorea el rendimiento de tus tiendas y productos añadidos aquí.'}
        </p>

        {trackedItems.length === 0 && !globalError && (
          <p className={styles.noItemsMessage}>
            No hay tiendas o productos rastreados aún. ¡Añade uno para empezar!
          </p>
        )}

        <div className={styles.trackerGrid}>
          {trackedItems.map((item) => (
            <div key={item.id} className={styles.trackerCard}>
              <div className={styles.cardHeader}>
                <h3>{item.data?.storeName || item.url}</h3>
                <div className={styles.cardActions}>
                  <button
                    onClick={() => handleRefreshTrackerItem(item.url)}
                    className={styles.refreshButton}
                    disabled={item.loading}
                    title="Actualizar datos"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21.5 2v6h-6"></path>
                      <path d="M2.5 22v-6h6"></path>
                      <path d="M21.5 12c0 2.2-1.2 4.2-3.2 5.2s-4.3 1.3-6.4 0c-2.1-1.3-3.2-3.3-3.2-5.2s1.2-4.2 3.2-5.2c2-1.3 4.3-1.3 6.4 0L21.5 6"></path>
                    </svg>
                  </button>
                  <button
                    onClick={() => handleRemoveTrackerItem(item.url)}
                    className={styles.removeButton}
                    title="Eliminar de rastreador"
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>

              {item.loading && <p className={styles.cardLoading}>Cargando datos...</p>}
              {item.error && <p className={styles.cardError}>Error: {item.error}</p>}

              {item.data && (
                <div className={styles.cardContent}>
                  {/* Nueva sección de métricas clave */}
                  <div className={styles.mainMetrics}>
                    <div className={styles.mainMetricItem}>
                      <DollarSignIcon />
                      <span className={styles.mainMetricValue}>
                        ${item.data.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span className={styles.mainMetricLabel}>Ingresos Totales</span>
                    </div>
                    <div className={styles.mainMetricItem}>
                      <ShoppingCartIcon />
                      <span className={styles.mainMetricValue}>
                        {item.data.totalSales.toLocaleString()}
                      </span>
                      <span className={styles.mainMetricLabel}>Ventas Totales</span>
                    </div>
                    <div className={styles.mainMetricItem}>
                      <BoxIcon />
                      <span className={styles.mainMetricValue}>
                        {item.data.uniqueProducts.toLocaleString()}
                      </span>
                      <span className={styles.mainMetricLabel}>Productos Únicos</span>
                    </div>
                  </div>

                  {/* Gráfico de Ventas Diarias con Recharts */}
                  <div className={styles.chartSection}>
                    <h4 className={styles.chartTitle}>
                      <ChartIcon /> Ventas Diarias (Últimos 30 días)
                    </h4>
                    {item.data.dailySales.length > 0 ? (
                      <ResponsiveContainer width="100%" height={200}>
                        <LineChart data={item.data.dailySales} margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e0e0e0" />
                          <XAxis
                            dataKey="date"
                            tickFormatter={(dateStr) => {
                              const date = new Date(dateStr);
                              return `${date.getDate()}/${date.getMonth() + 1}`; // D/M
                            }}
                            minTickGap={20}
                            axisLine={false}
                            tickLine={false}
                            style={{ fontSize: '0.75rem', fill: '#666' }}
                          />
                          <YAxis
                            tickFormatter={(value) => `$${value.toLocaleString()}`}
                            axisLine={false}
                            tickLine={false}
                            style={{ fontSize: '0.75rem', fill: '#666' }}
                          />
                          <Tooltip
                            contentStyle={{ backgroundColor: '#fff', border: '1px solid #ddd', borderRadius: '8px', padding: '10px' }}
                            labelStyle={{ color: '#5d3fd3', fontWeight: 'bold' }}
                            formatter={(value: any, name: any, props: any) => {
                                if (name === 'revenue') return [`$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'Ingresos'];
                                return [value.toLocaleString(), 'Ventas']; // Esto es solo un ejemplo si decides mostrar ventas tmb
                            }}
                          />
                          <Line type="monotone" dataKey="revenue" stroke="#5d3fd3" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 6, fill: '#72E06E', stroke: '#5d3fd3', strokeWidth: 2 }} />
                          {/* Puedes añadir otra línea para 'sales' si quieres */}
                          {/* <Line type="monotone" dataKey="sales" stroke="#72E06E" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 6, fill: '#5d3fd3', stroke: '#72E06E', strokeWidth: 2 }} /> */}
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <p className={styles.noChartData}>No hay datos de ventas recientes para mostrar el gráfico.</p>
                    )}
                  </div>

                  <div className={styles.insightsSection}>
                    <h4 className={styles.insightsTitle}>
                        Insights de la Tienda
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="10"></circle>
                            <line x1="12" y1="16" x2="12" y2="12"></line>
                            <line x1="12" y1="8" x2="12.01" y2="8"></line>
                        </svg>
                    </h4>
                    <p className={styles.insightItem}><strong>Tema:</strong> {item.data.storeTheme}</p>
                    <p className={styles.insightItem}><strong>Apps:</strong> {item.data.storeApps.length > 0 ? item.data.storeApps.join(', ') : 'N/A'}</p>
                    <p className={styles.lastUpdated}>Última actualización: {new Date(item.data.lastUpdated).toLocaleString()}</p>
                  </div>

                  <div className={styles.topProductsSection}>
                    <h4 className={styles.topProductsTitle}>
                        Productos Principales
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                            <line x1="12" y1="12" x2="12" y2="16"></line>
                            <line x1="12" y1="8" x2="12" y2="8"></line>
                        </svg>
                    </h4>
                    {item.data.topProducts.length > 0 ? (
                        <div className={styles.topProductsGrid}>
                            {item.data.topProducts.map(product => (
                            <div key={product.id} className={styles.topProductCard}>
                                <img src={product.imageUrl} alt={product.name} className={styles.topProductImage} />
                                <div className={styles.topProductDetails}>
                                <p className={styles.topProductName}>{product.name}</p>
                                <p className={styles.topProductPrice}>${product.price.toFixed(2)}</p>
                                <p className={styles.topProductSales}>{product.sales} ventas</p>
                                </div>
                            </div>
                            ))}
                        </div>
                    ) : (
                        <p className={styles.noProductsData}>No hay datos de productos principales recientes.</p>
                    )}
                  </div>

                  <button
                    onClick={() => handleDownloadReport(item.data!)}
                    className={styles.downloadButton}
                  >
                    <DownloadIcon />
                    <span>Descargar Informe</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}