import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';

// Define la interfaz Product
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
}

export async function GET() {
  try {
    const { rows } = await pool.query(`
      SELECT 
        id, 
        name, 
        price, 
        min_price, 
        max_price, 
        image_url, 
        source_url, 
        rating_stars,
        review_count,
        estimated_sales_monthly,
        estimated_revenue_monthly,
        platform,
        category,
        subcategory,
        seller_name,
        seller_country,
        shipping_cost,
        shipping_time_days,
        published_at,
        last_scraped_at,
        created_at,
        updated_at
      FROM products 
      ORDER BY created_at DESC 
      LIMIT 50
    `);

    const products: Product[] = rows.map(row => ({
      id: row.id,
      name: row.name,
      price: row.price !== null ? parseFloat(row.price) : null,
      min_price: row.min_price !== null ? parseFloat(row.min_price) : null,
      max_price: row.max_price !== null ? parseFloat(row.max_price) : null,
      image_url: row.image_url,
      source_url: row.source_url,
      ratingStars: row.rating_stars !== null ? parseFloat(row.rating_stars) : null,
      review_count: row.review_count !== null ? parseInt(row.review_count, 10) : null,
      estimated_sales_monthly: row.estimated_sales_monthly !== null ? parseInt(row.estimated_sales_monthly, 10) : null,
      estimated_revenue_monthly: row.estimated_revenue_monthly !== null ? parseFloat(row.estimated_revenue_monthly) : null,
      platform: row.platform,
      category: row.category,
      subcategory: row.subcategory,
      seller_name: row.seller_name,
      seller_country: row.seller_country,
      shipping_cost: row.shipping_cost !== null ? parseFloat(row.shipping_cost) : null,
      shipping_time_days: row.shipping_time_days,
      published_at: row.published_at ? new Date(row.published_at).toISOString().split('T')[0] : null,
      last_scraped_at: row.last_scraped_at ? new Date(row.last_scraped_at).toISOString() : null,
      created_at: row.created_at ? new Date(row.created_at).toISOString() : null,
      updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    }));

    return NextResponse.json(products, { status: 200 });
  } catch (error: any) {
    console.error('Error al obtener productos:', error);
    return NextResponse.json({ message: 'Error al obtener productos', error: error.message }, { status: 500 });
  }
}