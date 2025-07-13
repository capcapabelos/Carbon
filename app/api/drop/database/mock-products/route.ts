import { NextResponse } from 'next/server';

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
  // Nuevos campos para switches
  isInStock: boolean;
  freeShipping: boolean;
}

const generateRandomProduct = (id: number): Product => {
  const categories = ['Electronics', 'Home & Kitchen', 'Fashion', 'Sports & Outdoors', 'Beauty & Health', 'Books', 'Toys & Games', 'Automotive', 'Pet Supplies', 'Office Products'];
  const platforms = ['Shopify', 'Amazon', 'AliExpress', 'eBay', 'Etsy', 'WooCommerce'];
  const productNames = [
    'Smartwatch Pro X1', 'Wireless Earbuds Supreme', 'LED Strip Lights RGB Plus', 'Ergonomic Office Chair Elite',
    'Portable Blender Turbo', 'Yoga Mat Eco-Friendly', 'Smart Water Bottle Pro', 'Bluetooth Speaker Mini XL',
    'Gaming Keyboard Mechanical RGB', 'Smart Doorbell Camera 4K', 'Air Fryer Digital XL', 'Robot Vacuum Cleaner Max',
    'Magnetic Phone Holder Car Mount', 'Anti-Theft Travel Backpack', 'Professional Pet Grooming Kit', 'Handheld Vacuum Cordless Pro',
    'Outdoor Camping Camping Lantern Solar', 'Fitness Tracker Watch GPS', 'Electric Toothbrush Sonic Pro', 'Smart Plug WiFi Outlet',
    'Mini Drone with Camera', 'Adjustable Dumbbell Set', 'Portable Projector HD', 'Espresso Machine Automatic',
    'Noise Cancelling Headphones', 'Digital Drawing Tablet', 'Self-Stirring Mug', 'UV Sterilizer Box',
    'Smart LED Light Bulb', 'Portable Power Bank 20000mAh'
  ];
  const sellerNames = ['GadgetGenius', 'HomeTrendz', 'FashionNova', 'SportGearPro', 'BeautyEssentials', 'Bookworm Haven', 'ToyLand Fun', 'AutoParts Zone', 'PetParadise', 'OfficePro'];
  const countries = ['USA', 'China', 'Germany', 'UK', 'Australia', 'Canada', 'France', 'Spain'];

  const price = parseFloat((Math.random() * (200 - 10) + 10).toFixed(2));
  const min_price = parseFloat((price * 0.8).toFixed(2));
  const max_price = parseFloat((price * 1.2).toFixed(2));
  const estimated_sales = Math.floor(Math.random() * (50000 - 100) + 100);
  const reviews = Math.floor(Math.random() * (2000 - 20) + 20);
  const rating = parseFloat((Math.random() * (5 - 3.5) + 3.5).toFixed(1));

  const randomCategory = categories[Math.floor(Math.random() * categories.length)];
  const randomPlatform = platforms[Math.floor(Math.random() * platforms.length)];
  const randomName = productNames[Math.floor(Math.random() * productNames.length)];
  const randomSeller = sellerNames[Math.floor(Math.random() * sellerNames.length)];
  const randomCountry = countries[Math.floor(Math.random() * countries.length)];

  const placeholderImageUrl = `https://picsum.photos/id/${id % 100}/200/200`;

  const today = new Date();
  const daysAgo = Math.floor(Math.random() * 730);
  const publishedDate = new Date(today.setDate(today.getDate() - daysAgo));

  const shippingTimeOptions = ['5-10 days', '7-14 days', '10-20 days', '15-30 days', '30-45 days'];
  const randomShippingTime = shippingTimeOptions[Math.floor(Math.random() * shippingTimeOptions.length)];
  const shippingCost = parseFloat((Math.random() * 10).toFixed(2)); // 0 a 10 USD

  // Nuevos campos para simular switches
  const isInStock = Math.random() > 0.1; // 90% chance of being in stock
  const freeShipping = shippingCost < 1.00; // Simular envío gratis si el costo es bajo

  return {
    id: id,
    name: `${randomName} - ${id}`,
    price: price,
    min_price: min_price,
    max_price: max_price,
    image_url: placeholderImageUrl,
    source_url: `https://mock-dropship-store.com/products/${id}`,
    ratingStars: rating,
    review_count: reviews,
    estimated_sales_monthly: estimated_sales,
    estimated_revenue_monthly: parseFloat((estimated_sales * price * (Math.random() * (1.5 - 1.1) + 1.1)).toFixed(2)),
    platform: randomPlatform,
    category: randomCategory,
    subcategory: null,
    seller_name: randomSeller,
    seller_country: randomCountry,
    shipping_cost: shippingCost,
    shipping_time_days: randomShippingTime,
    published_at: publishedDate.toISOString().split('T')[0],
    last_scraped_at: new Date().toISOString(),
    created_at: publishedDate.toISOString(),
    updated_at: new Date().toISOString(),
    isInStock: isInStock, // Nuevo
    freeShipping: freeShipping, // Nuevo
  };
};

const ALL_MOCK_PRODUCTS: Product[] = Array.from({ length: 2000 }, (_, i) => generateRandomProduct(i + 1));

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  const page = parseInt(searchParams.get('page') || '1', 10);
  const limit = parseInt(searchParams.get('limit') || '20', 10);

  const searchTerm = searchParams.get('searchTerm')?.toLowerCase() || '';
  const category = searchParams.get('category') || '';
  const platform = searchParams.get('platform') || '';

  const minPrice = parseFloat(searchParams.get('minPrice') || '0');
  const maxPrice = parseFloat(searchParams.get('maxPrice') || '999999');
  const minSales = parseInt(searchParams.get('minSales') || '0', 10);
  const maxSales = parseInt(searchParams.get('maxSales') || '99999999', 10);
  const minRevenue = parseFloat(searchParams.get('minRevenue') || '0');
  const maxRevenue = parseFloat(searchParams.get('maxRevenue') || '999999999');
  const minReviews = parseInt(searchParams.get('minReviews') || '0', 10);
  const maxReviews = parseInt(searchParams.get('maxReviews') || '999999', 10);
  const minRating = parseFloat(searchParams.get('minRating') || '0'); // Mínimo rating
  const maxRating = parseFloat(searchParams.get('maxRating') || '5'); // Máximo rating (NUEVO)
  const maxShippingCost = parseFloat(searchParams.get('maxShippingCost') || '999999');
  const shippingTime = searchParams.get('shippingTime') || '';
  const sellerCountry = searchParams.get('sellerCountry') || '';
  const publishedWithinDays = parseInt(searchParams.get('publishedWithinDays') || '0', 10);

  // Nuevos filtros para switches
  const onlyInStock = searchParams.get('onlyInStock') === 'true'; // Nuevo
  const onlyFreeShipping = searchParams.get('onlyFreeShipping') === 'true'; // Nuevo

  const sortBy = searchParams.get('sortBy') || 'estimated_sales_monthly';
  const sortOrder = searchParams.get('sortOrder') || 'desc';

  await new Promise(resolve => setTimeout(resolve, 500));

  let filteredProducts = ALL_MOCK_PRODUCTS.filter(product => {
    const matchesSearch = searchTerm ? product.name.toLowerCase().includes(searchTerm) : true;
    const matchesCategory = category ? product.category === category : true;
    const matchesPlatform = platform ? product.platform === platform : true;

    const matchesPrice = (product.price !== null && product.price >= minPrice && product.price <= maxPrice);
    const matchesSales = (product.estimated_sales_monthly !== null && product.estimated_sales_monthly >= minSales && product.estimated_sales_monthly <= maxSales);
    const matchesRevenue = (product.estimated_revenue_monthly !== null && product.estimated_revenue_monthly >= minRevenue && product.estimated_revenue_monthly <= maxRevenue);
    const matchesReviews = (product.review_count !== null && product.review_count >= minReviews && product.review_count <= maxReviews);
    const matchesRating = (product.ratingStars !== null && product.ratingStars >= minRating && product.ratingStars <= maxRating); // Rango de rating
    const matchesShippingCost = (product.shipping_cost !== null && product.shipping_cost <= maxShippingCost);
    const matchesShippingTime = shippingTime ? product.shipping_time_days === shippingTime : true;
    const matchesSellerCountry = sellerCountry ? product.seller_country === sellerCountry : true;

    const matchesPublishedDate = (() => {
        if (!publishedWithinDays || publishedWithinDays === 0) return true;
        if (!product.published_at) return false;
        const productPublishDate = new Date(product.published_at);
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - publishedWithinDays);
        return productPublishDate >= cutoffDate;
    })();

    // Nuevas condiciones de filtro para switches
    const matchesInStock = onlyInStock ? product.isInStock : true;
    const matchesFreeShipping = onlyFreeShipping ? product.freeShipping : true;

    return matchesSearch && matchesCategory && matchesPlatform &&
           matchesPrice && matchesSales && matchesRevenue &&
           matchesReviews && matchesRating && matchesShippingCost &&
           matchesShippingTime && matchesSellerCountry && matchesPublishedDate &&
           matchesInStock && matchesFreeShipping;
  });

  // Ordenamiento (sin cambios)
  filteredProducts.sort((a, b) => {
    let valA: any = (a as any)[sortBy];
    let valB: any = (b as any)[sortBy];

    if (valA === null && valB === null) return 0;
    if (valA === null) return sortOrder === 'asc' ? 1 : -1;
    if (valB === null) return sortOrder === 'asc' ? -1 : 1;

    if (sortBy === 'published_at' || sortBy === 'created_at') {
      valA = new Date(valA).getTime();
      valB = new Date(valB).getTime();
    }

    if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
    if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
    return 0;
  });

  const totalItems = filteredProducts.length;
  const totalPages = Math.ceil(totalItems / limit);
  const startIndex = (page - 1) * limit;
  const endIndex = startIndex + limit;
  const paginatedProducts = filteredProducts.slice(startIndex, endIndex);

  return NextResponse.json({
    products: paginatedProducts,
    totalItems,
    totalPages,
    currentPage: page,
    limit,
  }, { status: 200 });
}