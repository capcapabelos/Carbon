// app/dashboard/analytics/page.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  BarChart, Bar, Legend
} from 'recharts';
import { Sun, Moon, Filter, Calendar, TrendingUp, TrendingDown, Info, AlertCircle, RefreshCw, Layers } from 'lucide-react';

import styles from '@/styles/analytics.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';

// --- Tipado básico para las campañas ---
interface CampaignData {
    id: string;
    name: string;
    platform: string;
    impressions: number;
    clicks: number;
    conversions: number;
    cost: number;
    revenue: number;
    ctr: number;
    cpc: number;
    cpa: number;
    roas: number;
    status: string;
}

// --- FUNCIÓN DE AYUDA PARA FORMATO COMPACTO Y DECIMALES PRECISO ---
function formatCompactNumber(num: number | null | undefined): string {
    // CONSOLE.LOG PARA DEPURAR LA ENTRADA A LA FUNCIÓN
    console.log(`FORMAT_DEBUG: Input num: ${num}, Type: ${typeof num}`);

    if (num === null || num === undefined || isNaN(num)) return '0';
    if (num === 0) return '0';

    const absNum = Math.abs(num);
    const sign = num < 0 ? '-' : '';

    const units = [
        { value: 1, symbol: "" },
        { value: 1E3, symbol: "K" },  // Miles
        { value: 1E6, symbol: "M" },  // Millones
        { value: 1E9, symbol: "B" },  // Billones (mil millones)
        { value: 1E12, symbol: "T" }, // Trillones (millones de millones)
    ];

    let i = units.length - 1;
    for (; i > 0; i--) {
        if (absNum >= units[i].value) {
            break;
        }
    }
    console.log(`FORMAT_DEBUG: Selected unit: ${units[i].symbol}, value: ${units[i].value}`);

    const valueInUnit = absNum / units[i].value;
    console.log(`FORMAT_DEBUG: Value in unit: ${valueInUnit}`);

    let options: Intl.NumberFormatOptions = {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2 // Por defecto, máximo 2 decimales
    };

    if (units[i].value !== 1) { // Si es una unidad compacta (K, M, B, T)
        if (valueInUnit >= 100) { // Ej: 123K
            options.maximumFractionDigits = 0;
        } else if (valueInUnit >= 10) { // Ej: 12.3K
            options.maximumFractionDigits = 1;
        } else { // Ej: 1.23K (entre 1 y 9.99)
            options.maximumFractionDigits = 2;
        }
    } else { // Si es un número menor a 1000 (sin sufijo de unidad)
        options.minimumFractionDigits = 0; // No forzar .00
        options.maximumFractionDigits = 2; // Máximo 2 decimales si tiene parte decimal
    }
    console.log(`FORMAT_DEBUG: Formatting options:`, options);

    const formatted = valueInUnit.toLocaleString(undefined, options);
    console.log(`FORMAT_DEBUG: Formatted value (before symbol): ${formatted}`);

    const finalResult = `${sign}${formatted}${units[i].symbol}`;
    console.log(`FORMAT_DEBUG: Final result: ${finalResult}`);
    return finalResult;
}
// --- FIN FUNCIÓN DE AYUDA ---


// --- Custom Components (MetricCard, CustomTooltip - quedan igual, con aplicación de formatCompactNumber) ---

interface MetricCardProps {
  title: string;
  value: string;
  change?: string;
  description?: string;
  icon?: React.ElementType;
}

function MetricCard({ title, value, change, description, icon: Icon }: MetricCardProps) {
  const changeValue = parseFloat(change || '0');
  const isPositive = changeValue >= 0;
  const changeClass = isPositive ? styles.cardChangePositive : styles.cardChangeNegative;
  const arrowIcon = isPositive ? <TrendingUp size={16} className={styles.inlineIcon} /> : <TrendingDown size={16} className={styles.inlineIcon} />;

  return (
    <div className={styles.metricCard}>
      <div className={styles.metricCardHeader}>
        <h3 className={styles.metricCardTitle}>{title}</h3>
        {Icon && <Icon size={20} className={styles.metricCardIcon} />}
      </div>
      <p className={styles.metricCardValue}>{value}</p>
      <div className={styles.metricCardFooter}>
        {change && (
          <span className={`${styles.cardChange} ${changeClass}`}>
            {arrowIcon}
            {Math.abs(changeValue)}%
          </span>
        )}
        {description && <span className={styles.metricCardDescription}>{description}</span>}
      </div>
    </div>
  );
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className={styles.chartTooltip}>
        <p className={styles.chartTooltipLabel}>{`Fecha: ${label}`}</p>
        {payload.map((pld: any, index: number) => (
          <p key={index} style={{ color: pld.color }} className={styles.chartTooltipItem}>
            {/* Aplica formatCompactNumber también al tooltip si los valores pueden ser grandes */}
            {`${pld.name}: ${formatCompactNumber(pld.value)}`}
          </p>
        ))}
      </div>
    );
  }
  return null;
};


// Main Analytics Dashboard Page
export default function AnalyticsPage() {
  const { darkMode, toggleDarkMode } = useDarkMode();

  const [loading, setLoading] = useState(true);
  const [campaigns, setCampaigns] = useState<CampaignData[]>([]);
  const [trendData, setTrendData] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [selectedCampaign, setSelectedCampaign] = useState<string>('all');
  const [dateRange, setDateRange] = useState('last30days');

  const { user, isLoaded, isSignedIn } = useUser();
  const userId = user?.id;

  useEffect(() => {
    console.log('Clerk user loaded status (isLoaded):', isLoaded);
    console.log('Clerk user signed in status (isSignedIn):', isSignedIn);
    console.log('Frontend - userId obtenido de Clerk:', userId);

    if (!isLoaded) {
        setLoading(true);
        setError(null);
        return;
    }

    if (!isSignedIn || !userId) {
      console.warn('Frontend - Usuario no autenticado o userId no disponible. No se buscarán datos de anuncios.');
      setError('Por favor, asegúrate de iniciar sesión para ver tus datos de anuncios.');
      setLoading(false);
      setCampaigns([]);
      setTrendData([]);
      return;
    } else if (error === 'Por favor, asegúrate de iniciar sesión para ver tus datos de anuncios.') {
      setError(null);
    }
  }, [userId, isLoaded, isSignedIn, error]);

  const fetchFacebookAdsData = useCallback(async () => {
    if (!userId || !isLoaded || !isSignedIn) {
      console.log('Frontend - fetchFacebookAdsData abortado: userId no disponible o Clerk no listo.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    const url = `/api/facebook-ads/data?userId=${userId}&dateRange=${dateRange}&campaignId=${selectedCampaign}`;
    
    console.log(`Frontend - Iniciando fetch para URL: ${url}`);

    try {
      const response = await fetch(url);

      console.log('Frontend - Respuesta recibida del backend:', response.status);

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || `Error ${response.status}: Error al cargar los datos de Facebook Ads.`);
      }

      const data = await response.json();
      console.log('Frontend - Datos crudos recibidos del backend:', data); // Aquí verás los números antes de cualquier formateo

      setCampaigns(data.campaigns || []);
      setTrendData(data.trendData || []);

    } catch (err: any) {
      console.error('Frontend - Error fetching Facebook Ads data:', err);
      setError(err.message || 'No se pudieron cargar los datos de anuncios. Verifica tu conexión.');
      setCampaigns([]);
      setTrendData([]);
    } finally {
      setLoading(false);
    }
  }, [userId, dateRange, selectedCampaign, isLoaded, isSignedIn]);

  useEffect(() => {
    if (isLoaded && isSignedIn) {
        fetchFacebookAdsData();
    }
  }, [fetchFacebookAdsData, isLoaded, isSignedIn]);

  const filteredCampaignsForMetrics = selectedCampaign === 'all'
    ? campaigns
    : campaigns.filter(c => c.id === selectedCampaign);

  const totalImpressions = filteredCampaignsForMetrics.reduce((sum, c) => sum + (c.impressions || 0), 0);
  const totalClicks = filteredCampaignsForMetrics.reduce((sum, c) => sum + (c.clicks || 0), 0);
  const totalConversions = filteredCampaignsForMetrics.reduce((sum, c) => sum + (c.conversions || 0), 0);
  const totalCost = filteredCampaignsForMetrics.reduce((sum, c) => sum + (c.cost || 0), 0);
  const totalRevenue = filteredCampaignsForMetrics.reduce((sum, c) => sum + (c.revenue || 0), 0);

  // CONSOLE.LOG PARA DEPURAR LOS TOTALES ANTES DE PASAR A FORMATCOMPACTNUMBER
  useEffect(() => {
      console.log('METRIC_CALC: totalImpressions antes de formato:', totalImpressions, typeof totalImpressions);
      console.log('METRIC_CALC: totalClicks antes de formato:', totalClicks, typeof totalClicks);
      console.log('METRIC_CALC: totalConversions antes de formato:', totalConversions, typeof totalConversions);
  }, [totalImpressions, totalClicks, totalConversions]);

  const overallCTR = totalImpressions > 0 ? parseFloat(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0;
  const overallCPC = totalClicks > 0 ? parseFloat((totalCost / totalClicks).toFixed(2)) : 0;
  const overallCPA = totalConversions > 0 ? parseFloat((totalCost / totalConversions).toFixed(2)) : 0;
  const overallROAS = totalCost > 0 ? parseFloat((totalRevenue / totalCost).toFixed(2)) : 0;

  const mockChange = (base: number) => parseFloat(((Math.random() * 10 - 5) + base).toFixed(1));

  const metricCards = [
    // APLICAMOS formatCompactNumber AQUÍ
    { title: "Impresiones Totales", value: formatCompactNumber(totalImpressions), change: mockChange(2.5).toString(), icon: Info },
    { title: "Clics Totales", value: formatCompactNumber(totalClicks), change: mockChange(3.1).toString(), icon: Info },
    { title: "Tasa de Clics (CTR)", value: `${overallCTR}%`, change: mockChange(0.5).toString(), icon: Info },
    { title: "Costo por Clic (CPC)", value: `$${overallCPC.toFixed(2)}`, change: mockChange(-1.2).toString(), icon: Info },
    { title: "Conversiones", value: formatCompactNumber(totalConversions), change: mockChange(4.2).toString(), icon: Info },
    { title: "Costo por Adquisición (CPA)", value: `$${overallCPA.toFixed(2)}`, change: mockChange(-0.8).toString(), icon: Info },
    { title: "Retorno de la Inversión (ROAS)", value: `${overallROAS.toFixed(2)}x`, change: mockChange(5.0).toString(), icon: Info },
    { title: "Costo Total", value: `$${totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, change: mockChange(1.8).toString(), icon: Info },
  ];

  return (
    <div className={styles.dashboardContainer}>
      <div className={styles.dashboardContent}>
        <header className={styles.header}>
          <div>
            <h1 className={styles.title}>
              📊 Centro de Anuncios
            </h1>
            <p className={styles.subtitle}>
              Analiza, opera y optimiza tus campañas con datos en tiempo real.
            </p>
          </div>
          <div className={styles.headerActions}>
            <button
              onClick={toggleDarkMode}
              className={styles.darkModeToggle}
              aria-label="Toggle Dark Mode"
            >
              {darkMode ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <button className={styles.refreshButton} onClick={fetchFacebookAdsData}>
              <RefreshCw size={18} className={styles.iconMarginRight} />
              Actualizar Datos
            </button>
          </div>
        </header>

        <section className={styles.filtersSection}>
          <div className={styles.filterGroup}>
            <Calendar size={20} className={styles.filterIcon} />
            <label htmlFor="date-range" className={styles.filterLabel}>Rango de Fecha:</label>
            <select
              id="date-range"
              className={styles.filterSelect}
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
            >
              <option value="last7days">Últimos 7 Días</option>
              <option value="last30days">Últimos 30 Días</option>
              <option value="last90days">Últimos 90 Días</option>
            </select>
          </div>
          <div className={styles.filterGroup}>
              <Layers size={20} className={styles.filterIcon} />
              <label htmlFor="campaign-select" className={styles.filterLabel}>Campaña:</label>
              <select
                id="campaign-select"
                className={styles.filterSelect}
                value={selectedCampaign}
                onChange={(e) => setSelectedCampaign(e.target.value)}
              >
                <option value="all">Todas las Campañas</option>
                {campaigns.map(campaign => (
                  <option key={campaign.id} value={campaign.id}>
                    {campaign.name} ({campaign.platform})
                  </option>
                ))}
              </select>
          </div>
          <button className={styles.applyFiltersButton} onClick={fetchFacebookAdsData}>
              <Filter size={18} className={styles.iconMarginRight} />
              Aplicar Filtros
          </button>
        </section>

        {error && (
          <div className={styles.errorMessage}>
            <AlertCircle size={24} className={styles.errorIcon} />
            <p>{error}</p>
          </div>
        )}

        {loading ? (
          <div className={styles.loadingContainer}>
            <AlertCircle size={48} className={styles.loadingIcon} />
            <p className={styles.loadingText}>Cargando datos de anuncios...</p>
          </div>
        ) : (
          <>
            <section className={styles.metricsGrid}>
              {metricCards.map((card, index) => (
                <MetricCard
                  key={index}
                  title={card.title}
                  value={card.value}
                  change={card.change}
                  icon={card.icon}
                />
              ))}
            </section>

            <section className={styles.chartsSection}>
              <div className={styles.chartCard}>
                <h2 className={styles.chartTitle}>Rendimiento de Anuncios por Día</h2>
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={trendData} margin={{ top: 15, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? '#444' : 'var(--gray)'} />
                    <XAxis dataKey="date" stroke={darkMode ? '#999' : 'var(--text-color-secondary)'} />
                    <YAxis stroke={darkMode ? '#999' : 'var(--text-color-secondary)'} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend />
                    <Line type="monotone" dataKey="impressions" stroke="#8884d8" name="Impresiones" activeDot={{ r: 8 }} />
                    <Line type="monotone" dataKey="clicks" stroke="#82ca9d" name="Clics" />
                    <Line type="monotone" dataKey="conversions" stroke="#ffc658" name="Conversiones" />
                    <Line type="monotone" dataKey="cost" stroke="#ff7300" name="Costo" />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className={styles.chartCard}>
                <h2 className={styles.chartTitle}>Conversiones por Plataforma</h2>
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={filteredCampaignsForMetrics} margin={{ top: 15, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? '#444' : 'var(--gray)'} />
                    <XAxis dataKey="platform" stroke={darkMode ? '#999' : 'var(--text-color-secondary)'} />
                    <YAxis stroke={darkMode ? '#999' : 'var(--text-color-secondary)'} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend />
                    <Bar dataKey="conversions" fill="var(--primary)" name="Conversiones" />
                    <Bar dataKey="cost" fill="var(--orange)" name="Costo" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className={styles.tableSection}>
              <h2 className={styles.sectionTitle}>Detalle de Campañas</h2>
              {campaigns.length === 0 && !loading && !error ? (
                <div className={styles.noDataMessage}>No hay campañas disponibles para los filtros seleccionados o la cuenta conectada.</div>
              ) : (
                <div className={styles.tableContainer}>
                  <table className={styles.campaignsTable}>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Nombre</th>
                        <th>Plataforma</th>
                        <th>Estado</th>
                        <th>Impresiones</th>
                        <th>Clics</th>
                        <th>Conversiones</th>
                        <th>Costo</th>
                        <th>Ingresos</th>
                        <th>CTR</th>
                        <th>CPC</th>
                        <th>CPA</th>
                        <th>ROAS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {campaigns.map(campaign => (
                        <tr key={campaign.id}>
                          <td>{campaign.id}</td>
                          <td>{campaign.name}</td>
                          <td>{campaign.platform}</td>
                          <td>{campaign.status || 'N/A'}</td>
                          {/* Aplicar formatCompactNumber en las celdas de la tabla para las métricas grandes */}
                          <td>{formatCompactNumber(campaign.impressions)}</td>
                          <td>{formatCompactNumber(campaign.clicks)}</td>
                          <td>{formatCompactNumber(campaign.conversions)}</td>
                          <td>${campaign.cost?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00'}</td>
                          <td>${campaign.revenue?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00'}</td>
                          <td>{campaign.ctr?.toFixed(2) || '0.00'}%</td>
                          <td>${campaign.cpc?.toFixed(2) || '0.00'}</td>
                          <td>${campaign.cpa?.toFixed(2) || '0.00'}</td>
                          <td>{campaign.roas?.toFixed(2) || '0.00'}x</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        <footer className={styles.footer}>
          <p>&copy; 2025 Tu Empresa. Todos los derechos reservados.</p>
        </footer>
      </div>
    </div>
  );
}