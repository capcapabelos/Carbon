// app/api/scrape/route.ts

import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';
import axios from 'axios';
import * as cheerio from 'cheerio';

// Define la interfaz Product
interface Product {
  name: string;
  price: number | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  ratingStars: number | null; // <-- NUEVA PROPIEDAD
}

export async function GET() {
  const targetUrl = 'http://books.toscrape.com/';
  const baseUrl = 'http://books.toscrape.com/'; 

  try {
    const { data } = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.google.com/',
      }
    });
    const $ = cheerio.load(data);

    const products: Product[] = []; 

    $('article.product_pod').each((index, element) => { 
      const name = $(element).find('h3 a').text().trim(); 
      const priceText = $(element).find('p.price_color').text().trim(); 
      
      let price: number | null = parseFloat(priceText.replace(/£/, '')); 
      if (isNaN(price)) { 
          price = null;
      }

      const imageUrlRelative = $(element).find('div.image_container a img').attr('src'); 
      const productUrlRelative = $(element).find('h3 a').attr('href'); 

      const fullImageUrl = imageUrlRelative ? new URL(imageUrlRelative, baseUrl).href : null;
      const productUrl = productUrlRelative ? new URL(productUrlRelative, baseUrl).href : null;

      // >>>>> NUEVO: Extracción de ratingStars <<<<<
      const ratingClasses = $(element).find('p.star-rating').attr('class'); // e.g., "star-rating Three"
      let ratingStars: number | null = null;
      if (ratingClasses) {
          const starMap: { [key: string]: number } = { 'One': 1, 'Two': 2, 'Three': 3, 'Four': 4, 'Five': 5 };
          const foundRatingClass = ratingClasses.split(' ').find(c => starMap.hasOwnProperty(c));
          if (foundRatingClass) {
              ratingStars = starMap[foundRatingClass];
          }
      }
      // <<<<< FIN NUEVO >>>>>

      if (name && price !== null && fullImageUrl && productUrl) {
        // >>>>> INCLUIR ratingStars en el objeto push <<<<<
        products.push({ name, price, imageUrl: fullImageUrl, sourceUrl: productUrl, ratingStars });
      }
    });

    if (products.length === 0) {
      console.warn("No se encontraron productos. Revisa tus selectores de scraping o la estructura del sitio.");
    }

    for (const product of products) {
      // >>>>> INCLUIR 'rating_stars' en la sentencia INSERT <<<<<
      await pool.query(
        'INSERT INTO products (name, price, image_url, source_url, rating_stars) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (source_url) DO NOTHING',
        [product.name, product.price, product.imageUrl, product.sourceUrl, product.ratingStars]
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