'use client';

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

interface ProductCardProps {
  product?: Product;
  isPlaceholder?: boolean;
}

interface Category {
  name: string;
  icon: React.ReactElement;
}

// --- Componente ProductCard (Reescrito sin JSX) ---
const ProductCard = ({ product, isPlaceholder = false }: ProductCardProps) => {
  const { t } = useLanguage();

  if (isPlaceholder) {
    return React.createElement(
      'div',
      { className: `${styles.productCard} ${styles.placeholderCard}` },
      React.createElement('div', { className: styles.placeholderImage }),
      React.createElement(
        'div',
        { className: styles.placeholderContent },
        React.createElement('div', { className: styles.placeholderBadge }),
        React.createElement('div', { className: styles.placeholderTextLine }),
        React.createElement('div', { className: styles.placeholderTextLineShort }),
        React.createElement(
          'div',
          { className: styles.placeholderStats },
          React.createElement('div', { className: styles.placeholderStatItem }),
          React.createElement('div', { className: styles.placeholderStatItem })
        ),
        React.createElement('div', { className: styles.placeholderGraph }),
        React.createElement('div', { className: styles.placeholderButton })
      )
    );
  }

  if (!product) return null;

  const productBadges = [];
  if (product.isNew) {
    productBadges.push(
      React.createElement(
        'span',
        { key: 'new', className: styles.badgeNew },
        React.createElement(Zap, { size: 14 }),
        ' ',
        t('product.new') || 'Nuevo'
      )
    );
  }
  if (product.isTrending) {
    productBadges.push(
      React.createElement(
        'span',
        { key: 'trending', className: styles.badgeTrending },
        React.createElement(LineChart, { size: 14 }),
        ' ',
        t('product.trending') || 'Tendencia'
      )
    );
  }
  if (product.isHighRoi) {
    productBadges.push(
      React.createElement(
        'span',
        { key: 'highRoi', className: styles.badgeHighRoi },
        React.createElement(Crown, { size: 14 }),
        ' ',
        t('product.highRoi') || 'Top ROI'
      )
    );
  }

  return React.createElement(
    'div',
    { className: styles.productCard },
    React.createElement('img', {
      src: product.imageUrl,
      alt: product.name,
      className: styles.productImage,
    }),
    React.createElement(
      'div',
      { className: styles.productInfo },
      // CORRECCIÓN AQUÍ: Los hijos múltiples se pasan como argumentos separados,
      // el operador spread '...' se usa directamente en la lista de argumentos, no dentro de un array literal.
      React.createElement('div', { className: styles.productBadges }, ...productBadges), // <--- CAMBIO CLAVE
      React.createElement('h3', { className: styles.productName }, product.name),
      React.createElement('p', { className: styles.productPrice }, product.price),
      React.createElement(
        'div',
        { className: styles.productStats },
        React.createElement(
          'span',
          { className: styles.statItem },
          t('product.sales') || 'Ventas',
          ': ',
          product.sales
        ),
        React.createElement(
          'span',
          { className: styles.statItem },
          t('product.roi') || 'ROI',
          ': ',
          product.roi
        )
      ),
      React.createElement(
        'div',
        { className: styles.productMiniGraph },
        React.createElement(
          'p',
          { className: styles.graphPlaceholder },
          t('product.salesTrend') || 'Gráfico de Ventas'
        )
      ),
      React.createElement(
        'div',
        { className: styles.productActions },
        React.createElement(
          'button',
          { className: styles.viewDetailsButton },
          t('portfolio.viewDetails') || 'Ver Detalles'
        ),
        React.createElement(
          'button',
          {
            className: styles.addToCollectionButton,
            title: t('product.addToCollection') || 'Añadir a Colección',
          },
          React.createElement(Bookmark, { size: 20 })
        )
      )
    ) // <-- Faltaba un paréntesis de cierre aquí en el código previo que causaba el error de sintaxis en la línea 159
  );
};

// --- Componente principal PortfolioPage (Reescrito sin JSX) ---
export default function PortfolioPage() {
  const { t } = useLanguage();

  const featuredProducts: Product[] = [
    { id: 1, name: 'Smartwatch Deportivo Ultra Pro', imageUrl: '/images/product-smartwatch.jpg', price: '$49.99', sales: '1.2K', roi: '150%', isNew: true, isHighRoi: true, isTrending: false },
    { id: 2, name: 'Auriculares Inalámbricos con ANC', imageUrl: '/images/product-headphones.jpg', price: '$79.99', sales: '800', roi: '120%', isNew: false, isHighRoi: false, isTrending: true },
    { id: 3, name: 'Humidificador Ultrasónico Inteligente', imageUrl: '/images/product-humidifier.jpg', price: '$29.99', sales: '2.5K', roi: '200%', isNew: true, isHighRoi: false, isTrending: true },
    { id: 4, name: 'Lámpara de Escritorio LED Recargable', imageUrl: '/images/product-lamp.jpg', price: '$35.00', sales: '1.8K', roi: '180%', isNew: false, isHighRoi: true, isTrending: false },
    { id: 5, name: 'Mochila Antirrobo con Carga USB', imageUrl: '/images/product-backpack.jpg', price: '$60.00', sales: '900', roi: '110%', isNew: false, isHighRoi: false, isTrending: false },
    { id: 6, name: 'Kit de Maquillaje Profesional Vegano', imageUrl: '/images/product-makeup.jpg', price: '$95.00', sales: '1.1K', roi: '170%', isNew: true, isHighRoi: true, isTrending: true },
  ];

  const categories: Category[] = [
    { name: 'Electrónica', icon: React.createElement(Gauge, { size: 24 }) },
    { name: 'Hogar y Cocina', icon: React.createElement(Home, { size: 24 }) },
    { name: 'Belleza', icon: React.createElement(Heart, { size: 24 }) },
    { name: 'Fitness', icon: React.createElement(Dumbbell, { size: 24 }) },
    { name: 'Jardinería', icon: React.createElement(Sprout, { size: 24 }) },
    { name: 'Moda y Accesorios', icon: React.createElement(Tag, { size: 24 }) },
    { name: 'Juguetes y Hobbies', icon: React.createElement(Flame, { size: 24 }) },
    { name: 'Mascotas', icon: React.createElement(Bookmark, { size: 24 }) },
  ];

  const productCards = featuredProducts.map((product) =>
    React.createElement(ProductCard, { key: product.id, product: product })
  );
  if (featuredProducts.length < 6) {
    for (let i = 0; i < 6 - featuredProducts.length; i++) {
      productCards.push(
        React.createElement(ProductCard, { key: `placeholder-${i}`, isPlaceholder: true })
      );
    }
  }

  const categoryCards = categories.map((category, index) =>
    React.createElement(
      'div',
      { key: index, className: styles.categoryCard },
      React.createElement('span', { className: styles.categoryIcon }, category.icon),
      React.createElement('p', { className: styles.categoryName }, category.name)
    )
  );

  const toolCards = [
    React.createElement(
      'div',
      { className: styles.toolCard, key: 'calendar' },
      React.createElement(CalendarDays, { size: 40, className: styles.toolIcon }),
      React.createElement(
        'h3',
        null,
        t('portfolio.calendarTool') || 'Calendario de Drops'
      ),
      React.createElement(
        'p',
        null,
        t('portfolio.calendarDesc') ||
          'Mantente al día con los próximos lanzamientos de productos y planifica tus campañas.'
      )
    ),
    React.createElement(
      'div',
      { className: styles.toolCard, key: 'overview' },
      React.createElement(BarChart2, { size: 40, className: styles.toolIcon }),
      React.createElement(
        'h3',
        null,
        t('portfolio.overviewTool') || 'Vista General y Métricas Clave'
      ),
      React.createElement(
        'p',
        null,
        t('portfolio.overviewDesc') ||
          'Accede a un panel con métricas de rendimiento y tendencias de tus productos guardados.'
      )
    ),
    React.createElement(
      'div',
      { className: styles.toolCard, key: 'detailed' },
      React.createElement(TrendingUp, { size: 40, className: styles.toolIcon }),
      React.createElement(
        'h3',
        null,
        t('portfolio.detailedTool') || 'Análisis de Tendencias Profundo'
      ),
      React.createElement(
        'p',
        null,
        t('portfolio.detailedDesc') ||
          'Obtén información exhaustiva, análisis competitivo y pronósticos para cada producto.'
      )
    ),
    React.createElement(
      'div',
      { className: styles.toolCard, key: 'calculator' },
      React.createElement(DollarSign, { size: 40, className: styles.toolIcon }),
      React.createElement(
        'h3',
        null,
        t('portfolio.calculatorTool') || 'Calculadora Avanzada de ROI'
      ),
      React.createElement(
        'p',
        null,
        t('portfolio.calculatorDesc') ||
          'Estima tus márgenes de ganancia y retorno de inversión con precisión.'
      )
    ),
    React.createElement(
      'div',
      { className: styles.toolCard, key: 'collection' },
      React.createElement(Bookmark, { size: 40, className: styles.toolIcon }),
      React.createElement(
        'h3',
        null,
        t('portfolio.collectionTool') || 'Mis Colecciones Personalizadas'
      ),
      React.createElement(
        'p',
        null,
        t('portfolio.collectionDesc') ||
          'Organiza tus productos favoritos en carpetas, añade notas y exporta listas fácilmente.'
      )
    ),
  ];

  return React.createElement(
    'div',
    { className: styles.portfolioContainer },
    React.createElement(
      'header',
      { className: styles.header },
      React.createElement(
        'div',
        { className: styles.headerContent },
        React.createElement(
          'h1',
          { className: styles.pageTitle },
          t('portfolio.mainTitle') || 'Mi Portafolio de Productos'
        ),
        React.createElement(
          'p',
          { className: styles.pageSubtitle },
          t('portfolio.subtitle') ||
            'Descubre productos ganadores curados y análisis detallados para escalar tu negocio de dropshipping.'
        )
      ),
      React.createElement(
        'button',
        { className: styles.addProductsButton },
        React.createElement(Plus, { size: 20, className: styles.buttonIcon }),
        t('portfolio.addProducts') || 'Añadir Nuevos Productos'
      )
    ),
    React.createElement(
      'section',
      { className: styles.filtersSection },
      React.createElement(
        'div',
        { className: styles.searchBarContainer },
        React.createElement(Search, { size: 20, className: styles.searchIcon }),
        React.createElement('input', {
          type: 'text',
          placeholder:
            t('portfolio.searchPlaceholder') ||
            'Buscar productos, nichos o palabras clave...',
          className: styles.searchBar,
        })
      ),
      React.createElement(
        'div',
        { className: styles.filterOptions },
        React.createElement(
          'select',
          { className: styles.filterSelect, defaultValue: '' },
          React.createElement(
            'option',
            { value: '', disabled: true, hidden: true },
            t('portfolio.sortBy') || 'Ordenar por...'
          ),
          React.createElement('option', { value: 'newest' }, t('portfolio.newest') || 'Más Nuevos'),
          React.createElement('option', { value: 'popular' }, t('portfolio.popular') || 'Más Populares'),
          React.createElement('option', { value: 'roi' }, t('portfolio.highestRoi') || 'Mayor ROI'),
          React.createElement('option', { value: 'sales' }, t('portfolio.highestSales') || 'Mayor Ventas')
        ),
        React.createElement(
          'button',
          { className: styles.filterButton },
          React.createElement(SlidersHorizontal, { size: 20, className: styles.buttonIcon }),
          t('portfolio.filters') || 'Filtros Avanzados'
        ),
        React.createElement(
          'button',
          {
            className: styles.saveFiltersButton,
            title: t('portfolio.saveFilters') || 'Guardar Filtros',
          },
          React.createElement(Bookmark, { size: 20, className: styles.buttonIcon })
        )
      )
    ),
    React.createElement(
      'section',
      { className: styles.categoriesSection },
      React.createElement(
        'h2',
        { className: styles.sectionHeading },
        t('portfolio.categoriesTitle') || 'Explorar por Categoría'
      ),
      React.createElement('div', { className: styles.categoryGrid }, ...categoryCards)
    ),
    React.createElement(
      'section',
      { className: styles.productsSection },
      React.createElement(
        'h2',
        { className: styles.sectionHeading },
        t('portfolio.newDropsTitle') || 'Nuevos Drops Semanales'
      ),
      React.createElement(
        'p',
        { className: styles.sectionDescription },
        t('portfolio.newDropsDescription') ||
          'Descubre los últimos productos identificados por nuestros algoritmos y validados por expertos, listos para escalar.'
      ),
      React.createElement('div', { className: styles.productsGrid }, ...productCards)
    ),
    React.createElement(
      'section',
      { className: styles.toolsSection },
      React.createElement(
        'h2',
        { className: styles.sectionHeading },
        t('portfolio.toolsTitle') || 'Herramientas Estratégicas del Portafolio'
      ),
      React.createElement(
        'p',
        { className: styles.sectionDescription },
        t('portfolio.toolsDescription') ||
          'Potencia tu análisis y organización con funcionalidades avanzadas diseñadas para dropshippers serios.'
      ),
      React.createElement('div', { className: styles.toolsGrid }, ...toolCards)
    ),
    React.createElement(
      'section',
      { className: styles.ctaSection },
      React.createElement(
        'h2',
        { className: styles.ctaTitle },
        t('portfolio.ctaTitle') || '¿Listo para transformar tu dropshipping?'
      ),
      React.createElement(
        'p',
        { className: styles.ctaText },
        t('portfolio.ctaText') ||
          'El Portafolio de Dropship.io es tu ventaja competitiva para encontrar y escalar productos ganadores.'
      ),
      React.createElement(
        'button',
        { className: styles.ctaButton },
        t('portfolio.exploreNow') || 'Explorar el Portafolio Ahora'
      )
    )
  );
}