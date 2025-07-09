// app/api/scrape/route.ts
import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';
import axios from 'axios';
import * as cheerio from 'cheerio';

export async function GET() {
  const targetUrl = 'http://books.toscrape.com/'; // ¡NUEVA URL DE PRUEBA!
  const baseUrl = 'http://books.toscrape.com/'; // Define la URL base para enlaces relativos

  try {
    // Para este sitio, no suelen ser necesarias cabeceras avanzadas, pero es buena práctica dejarlas
    const { data } = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.google.com/',
      }
    });
    const $ = cheerio.load(data);

    const products = [];
    // NUEVOS SELECTORES PARA books.toscrape.com
    $('article.product_pod').each((index, element) => { // Contenedor de cada libro
      const name = $(element).find('h3 a').text().trim(); // Nombre del libro
      const priceText = $(element).find('p.price_color').text().trim(); // Texto del precio
      
      // Limpia el precio: elimina el símbolo de la moneda y convierte a float
      let price = parseFloat(priceText.replace(/£/, '')); 
      if (isNaN(price)) price = null; 

      const imageUrlRelative = $(element).find('div.image_container a img').attr('src'); // URL relativa de la imagen
      const productUrlRelative = $(element).find('h3 a').attr('href'); // URL relativa del producto

      // Construye URLs absolutas a partir de las relativas
      const fullImageUrl = imageUrlRelative ? new URL(imageUrlRelative, baseUrl).href : null;
      const productUrl = productUrlRelative ? new URL(productUrlRelative, baseUrl).href : null;


      if (name && price !== null && fullImageUrl && productUrl) {
        products.push({ name, price, imageUrl: fullImageUrl, sourceUrl: productUrl });
      }
    });

    if (products.length === 0) {
      console.warn("No se encontraron productos. Revisa tus selectores de scraping o la estructura del sitio.");
    }

    for (const product of products) {
      await pool.query(
        'INSERT INTO products (name, price, image_url, source_url) VALUES ($1, $2, $3, $4) ON CONFLICT (source_url) DO NOTHING',
        [product.name, product.price, product.imageUrl, product.sourceUrl]
      );
    }

    return NextResponse.json({ message: 'Scraping y almacenamiento exitosos', count: products.length }, { status: 200 });

  } catch (error: any) {
    console.error('Error durante el scraping o almacenamiento:', error);
    return NextResponse.json({ 
      message: 'Error en el proceso de scraping', 
      error: error.message || 'Error desconocido', 
      status: error.response?.status || 500 
    }, { status: error.response?.status || 500 });
  }
}