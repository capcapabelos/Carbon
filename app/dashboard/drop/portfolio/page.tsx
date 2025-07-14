'use client';

// Add this import statement
import React from 'react';

import { useLanguage } from '@/context/LanguageContext';
import styles from '@/styles/PortfolioPage.module.css';

// Importa los íconos de Lucide React
import {
  Search, SlidersHorizontal, Plus, Gauge, CalendarDays,
  BarChart2, DollarSign, Bookmark, TrendingUp, Home,
  Heart, Dumbbell, Sprout, Tag, Zap, Crown, Flame, LineChart
} from 'lucide-react';

// --- Definiciones de Tipos con TypeScript ---

// Interfaz para las propiedades de un Producto
interface Product {
  id: number;
  name: string;
  imageUrl: string;
  price: string;
  sales: string;
  roi: string;
  isNew: boolean;
  isHighRoi: boolean;
  isTrending: boolean;
}

// Interfaz para las propiedades del ProductCard
interface ProductCardProps {
  product?: Product; // 'product' es opcional si es un placeholder
  isPlaceholder?: boolean;
}

// Interfaz para las propiedades de una Categoría
interface Category {
  name: string;
  icon: JSX.Element; // Los iconos de Lucide React son elementos JSX
}

// --- Componente ProductCard ---
const ProductCard = ({ product, isPlaceholder = false }: ProductCardProps) => {
  const { t } = useLanguage();

  if (isPlaceholder) {
    return (
      <div className={`${styles.productCard} ${styles.placeholderCard}`}>
        <div className={styles.placeholderImage}></div>
        <div className={styles.placeholderContent}>
          <div className={styles.placeholderBadge}></div>
          <div className={styles.placeholderTextLine}></div>
          <div className={styles.placeholderTextLineShort}></div>
          <div className={styles.placeholderStats}>
            <div className={styles.placeholderStatItem}></div>
            <div className={styles.placeholderStatItem}></div>
          </div>
          <div className={styles.placeholderGraph}></div>
          <div className={styles.placeholderButton}></div>
        </div>
      </div>
    );
  }

  // Asegurarse de que 'product' existe cuando no es un placeholder
  if (!product) return null; // Esto no debería ocurrir si isPlaceholder es false

  return (
    <div className={styles.productCard}>
      <img src={product.imageUrl} alt={product.name} className={styles.productImage} />
      <div className={styles.productInfo}>
        <div className={styles.productBadges}>
          {product.isNew && <span className={styles.badgeNew}><Zap size={14} /> {t('product.new') || 'Nuevo'}</span>}
          {product.isTrending && <span className={styles.badgeTrending}><LineChart size={14} /> {t('product.trending') || 'Tendencia'}</span>}
          {product.isHighRoi && <span className={styles.badgeHighRoi}><Crown size={14} /> {t('product.highRoi') || 'Top ROI'}</span>}
        </div>
        <h3 className={styles.productName}>{product.name}</h3>
        <p className={styles.productPrice}>{product.price}</p>
        <div className={styles.productStats}>
          <span className={styles.statItem}>{t('product.sales') || 'Ventas'}: {product.sales}</span>
          <span className={styles.statItem}>{t('product.roi') || 'ROI'}: {product.roi}</span>
        </div>
        {/* Espacio para mini-gráfico (simulado por ahora) */}
        <div className={styles.productMiniGraph}>
          <p className={styles.graphPlaceholder}>{t('product.salesTrend') || 'Gráfico de Ventas'}</p>
        </div>
        <div className={styles.productActions}>
          <button className={styles.viewDetailsButton}>
            {t('portfolio.viewDetails') || 'Ver Detalles'}
          </button>
          <button className={styles.addToCollectionButton} title={t('product.addToCollection') || 'Añadir a Colección'}>
            <Bookmark size={20} />
          </button>
        </div>
      </div>
    </div>
  );
};

// --- Componente principal PortfolioPage ---
export default function PortfolioPage() {
  const { t } = useLanguage();

  // Datos simulados para productos (serán reemplazados por el backend)
  const featuredProducts: Product[] = [
    {
      id: 1,
      name: 'Smartwatch Deportivo Ultra Pro',
      imageUrl: '/images/product-smartwatch.jpg', // Asegúrate de que esta ruta sea válida
      price: '$49.99',
      sales: '1.2K',
      roi: '150%',
      isNew: true,
      isHighRoi: true,
      isTrending: false,
    },
    {
      id: 2,
      name: 'Auriculares Inalámbricos con ANC',
      imageUrl: '/images/product-headphones.jpg',
      price: '$79.99',
      sales: '800',
      roi: '120%',
      isNew: false,
      isHighRoi: false,
      isTrending: true,
    },
    {
      id: 3,
      name: 'Humidificador Ultrasónico Inteligente',
      imageUrl: '/images/product-humidifier.jpg',
      price: '$29.99',
      sales: '2.5K',
      roi: '200%',
      isNew: true,
      isHighRoi: false,
      isTrending: true,
    },
    {
      id: 4,
      name: 'Lámpara de Escritorio LED Recargable',
      imageUrl: '/images/product-lamp.jpg',
      price: '$35.00',
      sales: '1.8K',
      roi: '180%',
      isNew: false,
      isHighRoi: true,
      isTrending: false,
    },
    {
      id: 5,
      name: 'Mochila Antirrobo con Carga USB',
      imageUrl: '/images/product-backpack.jpg',
      price: '$60.00',
      sales: '900',
      roi: '110%',
      isNew: false,
      isHighRoi: false,
      isTrending: false,
    },
    {
      id: 6,
      name: 'Kit de Maquillaje Profesional Vegano',
      imageUrl: '/images/product-makeup.jpg',
      price: '$95.00',
      sales: '1.1K',
      roi: '170%',
      isNew: true,
      isHighRoi: true,
      isTrending: true,
    },
  ];

  const categories: Category[] = [
    { name: 'Electrónica', icon: <Gauge size={24} /> },
    { name: 'Hogar y Cocina', icon: <Home size={24} /> },
    { name: 'Belleza', icon: <Heart size={24} /> },
    { name: 'Fitness', icon: <Dumbbell size={24} /> },
    { name: 'Jardinería', icon: <Sprout size={24} /> },
    { name: 'Moda y Accesorios', icon: <Tag size={24} /> },
    { name: 'Juguetes y Hobbies', icon: <Flame size={24} /> },
    { name: 'Mascotas', icon: <Bookmark size={24} /> },
  ];

  return (
    <div className={styles.portfolioContainer}>
      {/* Encabezado Principal y CTA Superior */}
      <header className={styles.header}>
        <div className={styles.headerContent}>
          <h1 className={styles.pageTitle}>{t('portfolio.mainTitle') || 'Mi Portafolio de Productos'}</h1>
          <p className={styles.pageSubtitle}>{t('portfolio.subtitle') || 'Descubre productos ganadores curados y análisis detallados para escalar tu negocio de dropshipping.'}</p>
        </div>
        <button className={styles.addProductsButton}>
          <Plus size={20} className={styles.buttonIcon} />
          {t('portfolio.addProducts') || 'Añadir Nuevos Productos'}
        </button>
      </header>

      {/* Barra de Búsqueda y Filtros Avanzados */}
      <section className={styles.filtersSection}>
        <div className={styles.searchBarContainer}>
          <Search size={20} className={styles.searchIcon} />
          <input
            type="text"
            placeholder={t('portfolio.searchPlaceholder') || 'Buscar productos, nichos o palabras clave...'}
            className={styles.searchBar}
          />
        </div>
        <div className={styles.filterOptions}>
          <select className={styles.filterSelect} defaultValue="">
            <option value="" disabled hidden>{t('portfolio.sortBy') || 'Ordenar por...'}</option>
            <option value="newest">{t('portfolio.newest') || 'Más Nuevos'}</option>
            <option value="popular">{t('portfolio.popular') || 'Más Populares'}</option>
            <option value="roi">{t('portfolio.highestRoi') || 'Mayor ROI'}</option>
            <option value="sales">{t('portfolio.highestSales') || 'Mayor Ventas'}</option>
          </select>
          <button className={styles.filterButton}>
            <SlidersHorizontal size={20} className={styles.buttonIcon} />
            {t('portfolio.filters') || 'Filtros Avanzados'}
          </button>
          {/* Botón para guardar filtros personalizados */}
          <button className={styles.saveFiltersButton} title={t('portfolio.saveFilters') || 'Guardar Filtros'}>
            <Bookmark size={20} className={styles.buttonIcon} />
          </button>
        </div>
      </section>

      {/* Sección de Categorías con iconos */}
      <section className={styles.categoriesSection}>
        <h2 className={styles.sectionHeading}>{t('portfolio.categoriesTitle') || 'Explorar por Categoría'}</h2>
        <div className={styles.categoryGrid}>
          {categories.map((category, index) => (
            <div key={index} className={styles.categoryCard}>
              <span className={styles.categoryIcon}>{category.icon}</span>
              <p className={styles.categoryName}>{category.name}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Sección de Productos Destacados / Nuevos Drops Semanales */}
      <section className={styles.productsSection}>
        <h2 className={styles.sectionHeading}>{t('portfolio.newDropsTitle') || 'Nuevos Drops Semanales'}</h2>
        <p className={styles.sectionDescription}>
          {t('portfolio.newDropsDescription') || 'Descubre los últimos productos identificados por nuestros algoritmos y validados por expertos, listos para escalar.'}
        </p>
        <div className={styles.productsGrid}>
          {featuredProducts.map(product => (
            <ProductCard key={product.id} product={product} />
          ))}
          {/* Marcadores de posición para mantener la cuadrícula si hay menos de 6 productos */}
          {featuredProducts.length < 6 && Array.from({ length: 6 - featuredProducts.length }).map((_, i) => (
            <ProductCard key={`placeholder-${i}`} isPlaceholder={true} />
          ))}
        </div>
      </section>

      {/* Sección de Herramientas Estratégicas del Portafolio */}
      <section className={styles.toolsSection}>
        <h2 className={styles.sectionHeading}>{t('portfolio.toolsTitle') || 'Herramientas Estratégicas del Portafolio'}</h2>
        <p className={styles.sectionDescription}>
          {t('portfolio.toolsDescription') || 'Potencia tu análisis y organización con funcionalidades avanzadas diseñadas para dropshippers serios.'}
        </p>
        <div className={styles.toolsGrid}>
          <div className={styles.toolCard}>
            <CalendarDays size={40} className={styles.toolIcon} />
            <h3>{t('portfolio.calendarTool') || 'Calendario de Drops'}</h3>
            <p>{t('portfolio.calendarDesc') || 'Mantente al día con los próximos lanzamientos de productos y planifica tus campañas.'}</p>
          </div>
          <div className={styles.toolCard}>
            <BarChart2 size={40} className={styles.toolIcon} />
            <h3>{t('portfolio.overviewTool') || 'Vista General y Métricas Clave'}</h3>
            <p>{t('portfolio.overviewDesc') || 'Accede a un panel con métricas de rendimiento y tendencias de tus productos guardados.'}</p>
          </div>
          <div className={styles.toolCard}>
            <TrendingUp size={40} className={styles.toolIcon} />
            <h3>{t('portfolio.detailedTool') || 'Análisis de Tendencias Profundo'}</h3>
            <p>{t('portfolio.detailedDesc') || 'Obtén información exhaustiva, análisis competitivo y pronósticos para cada producto.'}</p>
          </div>
          <div className={styles.toolCard}>
            <DollarSign size={40} className={styles.toolIcon} />
            <h3>{t('portfolio.calculatorTool') || 'Calculadora Avanzada de ROI'}</h3>
            <p>{t('portfolio.calculatorDesc') || 'Estima tus márgenes de ganancia y retorno de inversión con precisión.'}</p>
          </div>
          <div className={styles.toolCard}>
            <Bookmark size={40} className={styles.toolIcon} />
            <h3>{t('portfolio.collectionTool') || 'Mis Colecciones Personalizadas'}</h3>
            <p>{t('portfolio.collectionDesc') || 'Organiza tus productos favoritos en carpetas, añade notas y exporta listas fácilmente.'}</p>
          </div>
        </div>
      </section>

      {/* Llamada a la acción (CTA) inferior para explorar más o empezar */}
      <section className={styles.ctaSection}>
        <h2 className={styles.ctaTitle}>{t('portfolio.ctaTitle') || '¿Listo para transformar tu dropshipping?'}</h2>
        <p className={styles.ctaText}>{t('portfolio.ctaText') || 'El Portafolio de Dropship.io es tu ventaja competitiva para encontrar y escalar productos ganadores.'}</p>
        <button className={styles.ctaButton}>
          {t('portfolio.exploreNow') || 'Explorar el Portafolio Ahora'}
        </button>
      </section>
    </div>
  );
}