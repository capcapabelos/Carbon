// app/api/products/route.ts

import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';

// Define la interfaz Product (duplicada aquí por conveniencia, idealmente en un archivo compartido)
interface Product {
  id: number;
  name: string;
  price: number | null;
  image_url: string;
  source_url: string;
  ratingStars: number | null; // <-- NUEVA PROPIEDAD
}

export async function GET() {
  try {
    // >>>>> INCLUIR 'rating_stars' en la consulta SELECT <<<<<
    const { rows } = await pool.query('SELECT id, name, price, image_url, source_url, rating_stars FROM products ORDER BY created_at DESC LIMIT 50');

    // Mapea sobre las filas para asegurar que 'price' sea un número o null
    const products: Product[] = rows.map(row => ({
      id: row.id,
      name: row.name,
      price: row.price !== null ? parseFloat(row.price) : null,
      image_url: row.image_url,
      source_url: row.source_url,
      ratingStars: row.rating_stars !== null ? parseInt(row.rating_stars, 10) : null, // <-- NUEVA CONVERSIÓN/MAPEADO
    }));

    return NextResponse.json(products, { status: 200 });
  } catch (error: any) {
    console.error('Error al obtener productos:', error);
    return NextResponse.json({ message: 'Error al obtener productos', error: error.message }, { status: 500 });
  }
}