'use client';

import { useLanguage } from '@/context/LanguageContext';
import styles from '@/styles/ProductDatabasePage.module.css';
import { useEffect, useState, useCallback, useMemo } from 'react';
import ProductPreviewModal from '@/components/dashboard/ProductPreviewModal'; // Importa el nuevo componente modal

// Iconos simples para el botón de filtro y cerrar
const FilterIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
  </svg>
);

const CloseIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"></line>
    <line x1="6" y1="6" x2="18" y2="18"></line>
  </svg>
);


interface Product {
  id: number;
  name: string;
  price: number | null;
  min_price: number | null;
  max_price: number | null;
  image_url: string;
  source_url: string;
  ratingStars: number | null;
  review_count: number | null;
  estimated_sales_monthly: number | null;
  estimated_revenue_monthly: number | null;
  platform: string | null;
  category: string | null;
  subcategory: string | null;
  seller_name: string | null;
  seller_country: string | null;
  shipping_cost: number | null;
  shipping_time_days: string | null;
  published_at: string | null;
  last_scraped_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  isInStock: boolean;
  freeShipping: boolean;
}

interface ApiResponse {
  products: Product[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  limit: number;
}

const ALL_CATEGORIES = ['Electronics', 'Home & Kitchen', 'Fashion', 'Sports & Outdoors', 'Beauty & Health', 'Books', 'Toys & Games', 'Automotive', 'Pet Supplies', 'Office Products'];
const ALL_PLATFORMS = ['Shopify', 'Amazon', 'AliExpress', 'eBay', 'Etsy', 'WooCommerce'];
const ALL_SELLER_COUNTRIES = ['USA', 'China', 'Germany', 'UK', 'Australia', 'Canada', 'France', 'Spain'];
const ALL_SHIPPING_TIMES = ['5-10 days', '7-14 days', '10-20 days', '15-30 days', '30-45 days'];


export default function ProductDatabasePage() {
  const { t } = useLanguage();

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Estado para el panel lateral
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // NUEVOS ESTADOS PARA LA PREVISUALIZACIÓN
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  // Estados para filtros
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minSales, setMinSales] = useState('');
  const [maxSales, setMaxSales] = useState('');
  const [minRevenue, setMinRevenue] = useState('');
  const [maxRevenue, setMaxRevenue] = useState('');
  const [minReviews, setMinReviews] = useState('');
  const [maxReviews, setMaxReviews] = useState('');
  const [minRating, setMinRating] = useState('0');
  const [maxRating, setMaxRating] = useState('5');
  const [maxShippingCost, setMaxShippingCost] = useState('');
  const [selectedShippingTime, setSelectedShippingTime] = useState('');
  const [selectedSellerCountry, setSelectedSellerCountry] = useState('');
  const [publishedWithinDays, setPublishedWithinDays] = useState('');

  // Nuevos estados para switches
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [onlyFreeShipping, setOnlyFreeShipping] = useState(false);

  const [sortBy, setSortBy] = useState('estimated_sales_monthly');
  const [sortOrder, setSortOrder] = useState('desc');

  // Estados para paginación
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const productsPerPage = 20;

  const buildQueryParams = useCallback(() => {
    const params = new URLSearchParams();
    params.append('page', currentPage.toString());
    params.append('limit', productsPerPage.toString());

    if (searchTerm) params.append('searchTerm', searchTerm);
    if (selectedCategories.length > 0) params.append('category', selectedCategories.join(','));
    if (selectedPlatforms.length > 0) params.append('platform', selectedPlatforms.join(','));
    if (minPrice) params.append('minPrice', minPrice);
    if (maxPrice) params.append('maxPrice', maxPrice);
    if (minSales) params.append('minSales', minSales);
    if (maxSales) params.append('maxSales', maxSales);
    if (minRevenue) params.append('minRevenue', minRevenue);
    if (maxRevenue) params.append('maxRevenue', maxRevenue);
    if (minReviews) params.append('minReviews', minReviews);
    if (maxReviews) params.append('maxReviews', maxReviews);
    if (minRating) params.append('minRating', minRating);
    if (maxRating) params.append('maxRating', maxRating);
    if (maxShippingCost) params.append('maxShippingCost', maxShippingCost);
    if (selectedShippingTime) params.append('shippingTime', selectedShippingTime);
    if (selectedSellerCountry) params.append('sellerCountry', selectedSellerCountry);
    if (publishedWithinDays) params.append('publishedWithinDays', publishedWithinDays);

    if (onlyInStock) params.append('onlyInStock', 'true');
    if (onlyFreeShipping) params.append('onlyFreeShipping', 'true');

    if (sortBy) params.append('sortBy', sortBy);
    if (sortOrder) params.append('sortOrder', sortOrder);

    return params.toString();
  }, [
    currentPage, searchTerm, selectedCategories, selectedPlatforms,
    minPrice, maxPrice, minSales, maxSales,
    minRevenue, maxRevenue, minReviews, maxReviews, minRating, maxRating,
    maxShippingCost, selectedShippingTime, selectedSellerCountry, publishedWithinDays,
    onlyInStock, onlyFreeShipping,
    sortBy, sortOrder
  ]);

  const fetchProducts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const queryParams = buildQueryParams();
      const response = await fetch(`/api/drop/database/mock-products?${queryParams}`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Respuesta no JSON' }));
        throw new Error(`HTTP error! status: ${response.status} - ${errorData.message || 'Unknown error'}`);
      }

      const data: ApiResponse = await response.json();
      setProducts(data.products);
      setTotalPages(data.totalPages);
      setTotalItems(data.totalItems);
    } catch (err: any) {
      setError(err.message);
      console.error("Error fetching products:", err);
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Manejadores para los cambios en los nuevos filtros (sin cambios aquí, se mantienen de la versión anterior)
  const handleCategoryCheckboxChange = (category: string, isChecked: boolean) => {
    setSelectedCategories(prev =>
      isChecked ? [...prev, category] : prev.filter(c => c !== category)
    );
    setCurrentPage(1);
  };

  const handlePlatformCheckboxChange = (platform: string, isChecked: boolean) => {
    setSelectedPlatforms(prev =>
      isChecked ? [...prev, platform] : prev.filter(p => p !== platform)
    );
    setCurrentPage(1);
  };

  const handleMinRatingChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setMinRating(e.target.value);
    setCurrentPage(1);
  };
  const handleMaxRatingChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setMaxRating(e.target.value);
    setCurrentPage(1);
  };

  const handleInStockToggle = () => {
    setOnlyInStock(prev => !prev);
    setCurrentPage(1);
  };

  const handleFreeShippingToggle = () => {
    setOnlyFreeShipping(prev => !prev);
    setCurrentPage(1);
  };


  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => { setSearchTerm(e.target.value); setCurrentPage(1); };
  const handleMinPriceChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMinPrice(e.target.value); setCurrentPage(1); };
  const handleMaxPriceChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMaxPrice(e.target.value); setCurrentPage(1); };
  const handleMinSalesChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMinSales(e.target.value); setCurrentPage(1); };
  const handleMaxSalesChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMaxSales(e.target.value); setCurrentPage(1); };
  const handleMinRevenueChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMinRevenue(e.target.value); setCurrentPage(1); };
  const handleMaxRevenueChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMaxRevenue(e.target.value); setCurrentPage(1); };
  const handleMinReviewsChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMinReviews(e.target.value); setCurrentPage(1); };
  const handleMaxReviewsChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMaxReviews(e.target.value); setCurrentPage(1); };
  const handleMaxShippingCostChange = (e: React.ChangeEvent<HTMLInputElement>) => { setMaxShippingCost(e.target.value); setCurrentPage(1); };
  const handleShippingTimeChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setSelectedShippingTime(e.target.value); setCurrentPage(1); };
  const handleSellerCountryChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setSelectedSellerCountry(e.target.value); setCurrentPage(1); };
  const handlePublishedWithinDaysChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setPublishedWithinDays(e.target.value); setCurrentPage(1); };
  const handleSortByChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setSortBy(e.target.value); setCurrentPage(1); };
  const handleSortOrderChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setSortOrder(e.target.value); setCurrentPage(1); };
  const handlePageChange = (newPage: number) => { if (newPage >= 1 && newPage <= totalPages) { setCurrentPage(newPage); } };
  
  const handleApplyFiltersAndCloseSidebar = () => {
    setCurrentPage(1);
    fetchProducts();
    setIsSidebarOpen(false);
  };

  // NUEVA FUNCIÓN: Manejar clic en la tarjeta del producto
  const handleProductCardClick = (product: Product, event: React.MouseEvent) => {
    // Evitar que el clic en el enlace de la fuente abra el modal
    if ((event.target as HTMLElement).closest(`.${styles.productLink}`)) {
      return;
    }
    setSelectedProduct(product);
  };

  // NUEVA FUNCIÓN: Cerrar el modal de previsualización
  const handleCloseProductPreview = () => {
    setSelectedProduct(null);
  };


  const renderPagination = useMemo(() => {
    const pagesToShow = [];
    const maxPagesAround = 2;

    if (totalPages > 1) {
      pagesToShow.push(1);
    }

    if (currentPage > maxPagesAround + 2 && totalPages > 5) {
      pagesToShow.push('...');
    }

    for (let i = Math.max(2, currentPage - maxPagesAround); i <= Math.min(totalPages - 1, currentPage + maxPagesAround); i++) {
      pagesToShow.push(i);
    }

    if (currentPage < totalPages - maxPagesAround - 1 && totalPages > 5) {
      pagesToShow.push('...');
    }

    if (totalPages > 1 && !pagesToShow.includes(totalPages)) {
      pagesToShow.push(totalPages);
    }

    return (
      <div className={styles.paginationControls}>
        <button
          onClick={() => handlePageChange(currentPage - 1)}
          disabled={currentPage === 1 || loading}
          className={styles.paginationButton}
        >
          Anterior
        </button>

        {pagesToShow.map((page, index) => (
          <button
            key={index}
            onClick={() => typeof page === 'number' && handlePageChange(page)}
            disabled={typeof page !== 'number' || loading}
            className={`${styles.paginationButton} ${page === currentPage ? styles.activePage : ''}`}
          >
            {page}
          </button>
        ))}

        <button
          onClick={() => handlePageChange(currentPage + 1)}
          disabled={currentPage === totalPages || loading}
          className={styles.paginationButton}
        >
          Siguiente
        </button>
      </div>
    );
  }, [currentPage, totalPages, loading, handlePageChange]);


  return (
    <div className={styles.container}>
      <h1 className={styles.title}>
        {t('productDatabase.title') || 'Base de Datos de Productos'}
      </h1>

      <p className={styles.introText}>
        {t('productDatabase.introDescription') || 'Esta sección es el punto de partida esencial para cualquier dropshipper que busque identificar productos con potencial.'}
      </p>

      {/* Botón para abrir el panel lateral */}
      <button
        className={styles.openSidebarButton}
        onClick={() => setIsSidebarOpen(true)}
        aria-label="Abrir filtros"
      >
        <FilterIcon />
        <span>Abrir Filtros</span>
      </button>

      {/* Overlay para cerrar el panel al hacer clic fuera */}
      {isSidebarOpen && (
        <div className={styles.sidebarOverlay} onClick={() => setIsSidebarOpen(false)}></div>
      )}

      {/* Panel Lateral de Filtros */}
      <aside className={`${styles.sidebar} ${isSidebarOpen ? styles.sidebarOpen : ''}`}>
        <div className={styles.sidebarHeader}>
          <h2>Filtros Avanzados</h2>
          <button
            className={styles.closeSidebarButton}
            onClick={() => setIsSidebarOpen(false)}
            aria-label="Cerrar filtros"
          >
            <CloseIcon />
          </button>
        </div>

        <div className={styles.sidebarContent}>
          {/* Barra de búsqueda */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Buscar por Nombre:</label>
            <input
              type="text"
              placeholder="Ej: Smartwatch, Yoga Mat"
              className={styles.searchInput}
              value={searchTerm}
              onChange={handleSearchChange}
            />
          </div>

          {/* Filtro de Categoría (Checkboxes) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Categoría:</label>
            <div className={styles.checkboxGroup}>
              {ALL_CATEGORIES.map(cat => (
                <label key={cat} className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    value={cat}
                    checked={selectedCategories.includes(cat)}
                    onChange={(e) => handleCategoryCheckboxChange(cat, e.target.checked)}
                  />
                  <span className={styles.customCheckbox}></span>
                  {cat}
                </label>
              ))}
            </div>
          </div>

          {/* Filtro de Plataforma (Checkboxes) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Plataforma:</label>
            <div className={styles.checkboxGroup}>
              {ALL_PLATFORMS.map(plat => (
                <label key={plat} className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    value={plat}
                    checked={selectedPlatforms.includes(plat)}
                    onChange={(e) => handlePlatformCheckboxChange(plat, e.target.checked)}
                  />
                  <span className={styles.customCheckbox}></span>
                  {plat}
                </label>
              ))}
            </div>
          </div>

          {/* Filtro de Precio (Rango) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Rango de Precio ($):</label>
            <div className={styles.rangeFilter}>
              <input
                type="number"
                placeholder="Mín."
                className={styles.filterInput}
                value={minPrice}
                onChange={handleMinPriceChange}
                min="0"
              />
              <span className={styles.rangeSeparator}>-</span>
              <input
                type="number"
                placeholder="Máx."
                className={styles.filterInput}
                value={maxPrice}
                onChange={handleMaxPriceChange}
                min="0"
              />
            </div>
          </div>

          {/* Filtro de Valoración (Rango de 1 a 5, con inputs numéricos para simular slider) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Valoración (⭐):</label>
            <div className={styles.rangeFilter}>
              <input
                type="number"
                min="0"
                max="5"
                step="0.1"
                placeholder="Mín."
                className={styles.filterInput}
                value={minRating}
                onChange={handleMinRatingChange}
              />
              <span className={styles.rangeSeparator}>-</span>
              <input
                type="number"
                min="0"
                max="5"
                step="0.1"
                placeholder="Máx."
                className={styles.filterInput}
                value={maxRating}
                onChange={handleMaxRatingChange}
              />
            </div>
          </div>

          {/* Filtro de Ventas Estimadas */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Ventas Est. Mensuales:</label>
            <div className={styles.rangeFilter}>
              <input
                type="number"
                placeholder="Mín."
                className={styles.filterInput}
                value={minSales}
                onChange={handleMinSalesChange}
                min="0"
              />
              <span className={styles.rangeSeparator}>-</span>
              <input
                type="number"
                placeholder="Máx."
                className={styles.filterInput}
                value={maxSales}
                onChange={handleMaxSalesChange}
                min="0"
              />
            </div>
          </div>

          {/* Filtro de Ingresos Estimados */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Ingresos Est. Mensuales ($):</label>
            <div className={styles.rangeFilter}>
              <input
                type="number"
                placeholder="Mín."
                className={styles.filterInput}
                value={minRevenue}
                onChange={handleMinRevenueChange}
                min="0"
              />
              <span className={styles.rangeSeparator}>-</span>
              <input
                type="number"
                placeholder="Máx."
                className={styles.filterInput}
                value={maxRevenue}
                onChange={handleMaxRevenueChange}
                min="0"
              />
            </div>
          </div>

          {/* Filtro de Reseñas */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Número de Reseñas:</label>
            <div className={styles.rangeFilter}>
              <input
                type="number"
                placeholder="Mín."
                className={styles.filterInput}
                value={minReviews}
                onChange={handleMinReviewsChange}
                min="0"
              />
              <span className={styles.rangeSeparator}>-</span>
              <input
                type="number"
                placeholder="Máx."
                className={styles.filterInput}
                value={maxReviews}
                onChange={handleMaxReviewsChange}
                min="0"
              />
            </div>
          </div>

          {/* Filtro de Costo de Envío Máximo */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Costo Envío Máx. ($):</label>
            <input
              type="number"
              placeholder="Máx. costo"
              className={styles.filterInput}
              value={maxShippingCost}
              onChange={handleMaxShippingCostChange}
              min="0"
            />
          </div>

          {/* Filtro de Tiempo de Envío */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Tiempo de Envío:</label>
            <select
              className={styles.filterSelect}
              value={selectedShippingTime}
              onChange={handleShippingTimeChange}
            >
              <option value="">Cualquiera</option>
              {ALL_SHIPPING_TIMES.map(time => (
                <option key={time} value={time}>{time}</option>
              ))}
            </select>
          </div>

          {/* Filtro de País del Vendedor */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>País del Vendedor:</label>
            <select
              className={styles.filterSelect}
              value={selectedSellerCountry}
              onChange={handleSellerCountryChange}
            >
              <option value="">Cualquiera</option>
              {ALL_SELLER_COUNTRIES.map(country => (
                <option key={country} value={country}>{country}</option>
              ))}
            </select>
          </div>

          {/* Filtro de Antigüedad del Producto */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Publicado Hace:</label>
            <select
              className={styles.filterSelect}
              value={publishedWithinDays}
              onChange={handlePublishedWithinDaysChange}
            >
              <option value="">Cualquier Momento</option>
              <option value="7">Últimos 7 días</option>
              <option value="30">Últimos 30 días</option>
              <option value="90">Últimos 90 días</option>
              <option value="180">Últimos 180 días</option>
              <option value="365">Últimos 365 días</option>
            </select>
          </div>

          {/* Filtro: Solo productos en stock (Switch) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Solo en Stock:</label>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={onlyInStock}
                onChange={handleInStockToggle}
              />
              <span className={styles.sliderRound}></span>
            </label>
          </div>

          {/* Filtro: Envío gratis (Switch) */}
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Envío Gratis:</label>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={onlyFreeShipping}
                onChange={handleFreeShippingToggle}
              />
              <span className={styles.sliderRound}></span>
            </label>
          </div>

          {/* Ordenamiento */}
          <div className={styles.filterGroup}>
              <label className={styles.filterLabel}>Ordenar por:</label>
              <div className={styles.sortControls}>
                  <select
                      className={styles.filterSelect}
                      value={sortBy}
                      onChange={handleSortByChange}
                  >
                      <option value="estimated_sales_monthly">Ventas Est. Mensuales</option>
                      <option value="estimated_revenue_monthly">Ingresos Est. Mensuales</option>
                      <option value="price">Precio</option>
                      <option value="ratingStars">Valoración</option>
                      <option value="review_count">Número de Reseñas</option>
                      <option value="published_at">Fecha de Publicación</option>
                  </select>
                  <select
                      className={styles.filterSelect}
                      value={sortOrder}
                      onChange={handleSortOrderChange}
                  >
                      <option value="desc">Descendente</option>
                      <option value="asc">Ascendente</option>
                  </select>
              </div>
          </div>
          
          {/* Botón de Aplicar Filtros dentro del panel */}
          <button onClick={handleApplyFiltersAndCloseSidebar} disabled={loading} className={styles.applyFiltersButton}>
            {loading ? 'Aplicando...' : 'Aplicar Filtros'}
          </button>
        </div>
      </aside>

      {/* Contenido principal de la página */}
      <div className={`${styles.mainContent} ${isSidebarOpen ? styles.mainContentShift : ''}`}>
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>
            {t('productDatabase.libraryTitle') || 'Vasta Biblioteca de Productos'}
          </h2>
          <p className={styles.sectionContent}>
            {t('productDatabase.libraryDescription') || 'Ofrece acceso a una vasta biblioteca de millones de productos, lo que permite a los usuarios evaluar oportunidades en diversos nichos y mercados.'}
          </p>

          {loading && <p className={styles.loadingText}>Cargando productos...</p>}
          {error && <p className={styles.errorText}>Error: {error}</p>}

          {!loading && products.length === 0 && !error && (
            <p className={styles.noResults}>No se encontraron productos con los filtros actuales.</p>
          )}

          {!loading && products.length > 0 && (
            <>
              <p className={styles.resultsCount}>Mostrando {products.length} de {totalItems} productos</p>
              <div className={styles.productsGrid}>
                {products.map((product) => {
                  const cleanedImageUrl = product.image_url
                    ? product.image_url.replace(/^https?:\/\//, '')
                    : '';
                  const proxyImageUrl = `/api/image-proxy/${cleanedImageUrl}`;

                  return (
                    // ENVUELVE LA CARD CON EL ONCLICK
                    <div
                      key={product.id}
                      className={styles.productCard}
                      onClick={(e) => handleProductCardClick(product, e)}
                    >
                      <img
                        src={proxyImageUrl}
                        alt={product.name}
                        className={styles.productImage}
                      />
                      <h3 className={styles.productName}>{product.name}</h3>
                      <p className={styles.productPrice}>
                        {product.price !== null ? `$${product.price.toFixed(2)}` : 'N/A'}
                      </p>
                      {product.ratingStars !== null && (
                        <p className={styles.productDetail}>
                          Valoración: {product.ratingStars} estrellas ({product.review_count || 0} reseñas)
                        </p>
                      )}
                      {product.platform && (
                        <p className={styles.productDetail}>Plataforma: {product.platform}</p>
                      )}
                      {product.category && (
                        <p className={styles.productDetail}>Categoría: {product.category}</p>
                      )}
                      {product.estimated_sales_monthly !== null && (
                        <p className={styles.productDetail}>Ventas Est. Mensuales: {product.estimated_sales_monthly.toLocaleString()}</p>
                      )}
                      {product.estimated_revenue_monthly !== null && (
                        <p className={styles.productDetail}>Ingresos Est. Mensuales: ${product.estimated_revenue_monthly.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                      )}
                      {product.seller_name && (
                        <p className={styles.productDetail}>Vendedor: {product.seller_name}</p>
                      )}
                      {product.seller_country && (
                        <p className={styles.productDetail}>País Vendedor: {product.seller_country}</p>
                      )}
                      {product.shipping_cost !== null && (
                        <p className={styles.productDetail}>Costo Envío: ${product.shipping_cost.toFixed(2)}</p>
                      )}
                      {product.shipping_time_days && (
                        <p className={styles.productDetail}>Tiempo Envío: {product.shipping_time_days}</p>
                      )}
                      {product.published_at && (
                        <p className={styles.productDetail}>Publicado: {product.published_at}</p>
                      )}
                      <p className={styles.productDetail}>En Stock: {product.isInStock ? 'Sí' : 'No'}</p>
                      <p className={styles.productDetail}>Envío Gratis: {product.freeShipping ? 'Sí' : 'No'}</p>
                      <a
                        href={product.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.productLink}
                        // Agrega onClick aquí para evitar que el evento se propague al padre
                        onClick={(e) => e.stopPropagation()} 
                      >
                        Ver Fuente
                      </a>
                    </div>
                  );
                })}
              </div>
              {totalItems > productsPerPage && renderPagination}
            </>
          )}
        </div>

        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>
            {t('productDatabase.revenueTitle') || 'Ingresos en Tiempo Real y Transparencia'}
          </h2>
          <p className={styles.sectionContent}>
            {t('productDatabase.revenueDescription') || (
              <>
                Una de sus funcionalidades más valiosas es la capacidad de ver qué productos vende una tienda y cuántos ingresos están generando <span className={styles.highlight}>en tiempo real</span>. Esta transparencia en los datos de ingresos es crucial para validar la demanda y el potencial de un producto antes de invertir tiempo y recursos.
              </>
            )}
          </p>
        </div>
      </div>

      {/* Renderizar el modal si hay un producto seleccionado */}
      {selectedProduct && (
        <ProductPreviewModal product={selectedProduct} onClose={handleCloseProductPreview} />
      )}
    </div>
  );
}