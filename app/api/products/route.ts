// app/api/products/route.ts

import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';

export async function GET() {
  try {
    const { rows } = await pool.query('SELECT id, name, price, image_url, source_url FROM products ORDER BY created_at DESC LIMIT 50');

    // Mapea sobre las filas para asegurar que 'price' sea un número o null
    const products = rows.map(row => ({
      id: row.id,
      name: row.name,
      // >>>>> APLICAMOS parseFloat AQUÍ PARA CONVERTIR LA CADENA A NÚMERO <<<<<
      // Si row.price es null, parseFloat(null) es NaN, luego lo re-asignamos a null.
      // Si es una cadena como "12.34", parseFloat("12.34") será 12.34 (number).
      price: row.price !== null ? parseFloat(row.price) : null,
      image_url: row.image_url,
      source_url: row.source_url,
    }));

    return NextResponse.json(products, { status: 200 });
  } catch (error: any) {
    console.error('Error al obtener productos:', error);
    return NextResponse.json({ message: 'Error al obtener productos', error: error.message }, { status: 500 });
  }
}