// Asegúrate de que esta línea esté presente si usas Next.js o un framework similar que requiera el uso del cliente
'use client'; 

import React, { useState, useEffect } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Legend } from 'recharts';
import { Sun, Moon, Filter, Calendar, TrendingUp, TrendingDown, Info, AlertCircle, RefreshCw, Layers } from 'lucide-react';

// Importa el archivo CSS Modules
import styles from '@/styles/analytics.module.css';

// Importa DarkModeProvider y useDarkMode desde tu ubicación global
// Ajusta esta ruta si tu archivo de contexto está en otro lugar
import { useDarkMode } from '@/context/DarkModeContext';

// --- Mock Data Generation ---
const generateMockAdData = (numCampaigns: number = 5) => {
  const campaigns = [];
  const adNames = ["Campaña Verano 2024", "Oferta Black Friday", "Lanzamiento Producto X", "Navidad Espectacular", "Primavera Sale", "Retargeting General", "Branding Awareness", "Generación de Leads Q3", "Expansión Mercado", "Promoción App Móvil"];
  const platforms = ["Google Ads", "Facebook Ads", "Instagram Ads", "TikTok Ads", "LinkedIn Ads", "X Ads"];

  for (let i = 0; i < numCampaigns; i++) {
    const impressions = Math.floor(Math.random() * 500000) + 10000;
    const clicks = Math.floor(impressions * (Math.random() * 0.05 + 0.01)); // CTR between 1% and 6%
    const conversions = Math.floor(clicks * (Math.random() * 0.1 + 0.02)); // CVR between 2% and 12%
    const cost = parseFloat((impressions * (Math.random() * 0.0005 + 0.0001)).toFixed(2)); // Avg CPC
    const revenue = parseFloat((conversions * (Math.random() * 50 + 10)).toFixed(2)); // Avg Revenue per Conversion

    campaigns.push({
      id: `CAM-${i + 1}`,
      name: adNames[i % adNames.length],
      platform: platforms[i % platforms.length],
      impressions,
      clicks,
      conversions,
      cost,
      revenue,
      ctr: parseFloat(((clicks / impressions) * 100).toFixed(2)),
      cpc: parseFloat((cost / clicks).toFixed(2)),
      cpa: parseFloat((cost / conversions).toFixed(2)),
      roas: parseFloat((revenue / cost).toFixed(2)),
    });
  }
  return campaigns;
};

const generateMockTrendData = (days: number = 30) => {
  const data = [];
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  for (let i = 0; i <= days; i++) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + i);
    const dateString = `${date.getMonth() + 1}/${date.getDate()}`; // MM/DD

    data.push({
      date: dateString,
      impressions: Math.floor(Math.random() * 10000) + 1000,
      clicks: Math.floor(Math.random() * 1000) + 100,
      conversions: Math.floor(Math.random() * 50) + 5,
      cost: parseFloat((Math.random() * 200 + 50).toFixed(2)),
    });
  }
  return data;
};

// --- Custom Components ---

function MetricCard({ title, value, change, description, icon: Icon }: { title: string; value: string; change?: string; description?: string; icon?: React.ElementType }) {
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
            {`${pld.name}: ${pld.value.toLocaleString()}`}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

// Main Analytics Dashboard Page
export default function AnalyticsPage() {
  // Ahora usamos el hook useDarkMode directamente de tu contexto global
  const { darkMode, toggleDarkMode } = useDarkMode(); 

  const [loading, setLoading] = useState(true);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [trendData, setTrendData] = useState<any[]>([]);
  const [selectedCampaign, setSelectedCampaign] = useState<string>('all');
  const [dateRange, setDateRange] = useState('last30days'); // e.g., 'last7days', 'last30days', 'last90days'

  useEffect(() => {
    // Simulate data fetching
    setLoading(true);
    const timeout = setTimeout(() => {
      setCampaigns(generateMockAdData(10)); // More campaigns for table
      setTrendData(generateMockTrendData(dateRange === 'last7days' ? 7 : dateRange === 'last90days' ? 90 : 30));
      setLoading(false);
    }, 800); // Simulate network delay
    return () => clearTimeout(timeout);
  }, [dateRange, selectedCampaign]); // Re-fetch when date range or campaign changes

  // Calculate aggregated metrics
  const filteredCampaigns = selectedCampaign === 'all'
    ? campaigns
    : campaigns.filter(c => c.id === selectedCampaign);

  const totalImpressions = filteredCampaigns.reduce((sum, c) => sum + c.impressions, 0);
  const totalClicks = filteredCampaigns.reduce((sum, c) => sum + c.clicks, 0);
  const totalConversions = filteredCampaigns.reduce((sum, c) => sum + c.conversions, 0);
  const totalCost = filteredCampaigns.reduce((sum, c) => sum + c.cost, 0);
  const totalRevenue = filteredCampaigns.reduce((sum, c) => sum + c.revenue, 0);

  const overallCTR = totalImpressions > 0 ? parseFloat(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0;
  const overallCPC = totalClicks > 0 ? parseFloat((totalCost / totalClicks).toFixed(2)) : 0;
  const overallCPA = totalConversions > 0 ? parseFloat((totalCost / totalConversions).toFixed(2)) : 0;
  const overallROAS = totalCost > 0 ? parseFloat((totalRevenue / totalCost).toFixed(2)) : 0;

  // Mock changes for cards
  const mockChange = (base: number) => parseFloat(((Math.random() * 10 - 5) + base).toFixed(1)); // Random change -5% to +5%

  const metricCards = [
    { title: "Impresiones Totales", value: totalImpressions.toLocaleString(), change: mockChange(2.5).toString(), icon: Info },
    { title: "Clics Totales", value: totalClicks.toLocaleString(), change: mockChange(3.1).toString(), icon: Info },
    { title: "Tasa de Clics (CTR)", value: `${overallCTR}%`, change: mockChange(0.5).toString(), icon: Info },
    { title: "Costo por Clic (CPC)", value: `$${overallCPC.toFixed(2)}`, change: mockChange(-1.2).toString(), icon: Info },
    { title: "Conversiones", value: totalConversions.toLocaleString(), change: mockChange(4.2).toString(), icon: Info },
    { title: "Costo por Adquisición (CPA)", value: `$${overallCPA.toFixed(2)}`, change: mockChange(-0.8).toString(), icon: Info },
    { title: "Retorno de la Inversión (ROAS)", value: `${overallROAS.toFixed(2)}x`, change: mockChange(5.0).toString(), icon: Info },
    { title: "Costo Total", value: `$${totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, change: mockChange(1.8).toString(), icon: Info },
  ];

  return (
    // La página DEBE estar envuelta por DarkModeProvider en un nivel superior.
    // Aquí, solo usamos las clases de CSS Modules.
    <div className={styles.dashboardContainer}>
      <div className={styles.dashboardContent}>
        {/* Header Section */}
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
            <button className={styles.refreshButton}>
              <RefreshCw size={18} className={styles.iconMarginRight} />
              Actualizar Datos
            </button>
          </div>
        </header>

        {/* Filters Section */}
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
              <option value="custom">Personalizado</option> {/* Placeholder */}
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
          {/* Future Placeholder for more filters */}
          <button className={styles.applyFiltersButton}>
              <Filter size={18} className={styles.iconMarginRight} />
              Aplicar Filtros
          </button>
        </section>

        {/* Metrics Grid */}
        {loading ? (
          <div className={styles.loadingContainer}>
            <AlertCircle size={48} className={styles.loadingIcon} />
            <p className={styles.loadingText}>Cargando datos...</p>
          </div>
        ) : (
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
        )}

        {/* Charts Section */}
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
              <BarChart data={filteredCampaigns} margin={{ top: 15, right: 30, left: 20, bottom: 5 }}>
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

        {/* Campaigns Table */}
        <section className={styles.tableSection}>
          <h2 className={styles.sectionTitle}>Detalle de Campañas</h2>
          {loading ? (
            <div className={styles.loadingTable}>
              <AlertCircle size={48} className={styles.loadingIcon} />
              <p className={styles.loadingText}>Cargando campañas...</p>
            </div>
          ) : (
            <div className={styles.tableContainer}>
              <table className={styles.campaignsTable}>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Nombre</th>
                    <th>Plataforma</th>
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
                  {filteredCampaigns.length > 0 ? (
                    filteredCampaigns.map(campaign => (
                      <tr key={campaign.id}>
                        <td>{campaign.id}</td>
                        <td>{campaign.name}</td>
                        <td>{campaign.platform}</td>
                        <td>{campaign.impressions.toLocaleString()}</td>
                        <td>{campaign.clicks.toLocaleString()}</td>
                        <td>{campaign.conversions.toLocaleString()}</td>
                        <td>${campaign.cost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td>${campaign.revenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td>{campaign.ctr}%</td>
                        <td>${campaign.cpc.toFixed(2)}</td>
                        <td>${campaign.cpa.toFixed(2)}</td>
                        <td>{campaign.roas.toFixed(2)}x</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={12} className={styles.noDataMessage}>No hay datos de campañas disponibles para los filtros seleccionados.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Footer or additional info */}
        <footer className={styles.footer}>
          <p>&copy; 2025 Tu Empresa. Todos los derechos reservados.</p>
        </footer>
      </div>
    </div>
  );
}