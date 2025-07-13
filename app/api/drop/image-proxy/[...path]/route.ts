// app/api/image-proxy/[...path]/route.ts

// >>>>> CAMBIO AQUÍ: Importar NextRequest <<<<<
import { NextResponse, NextRequest } from 'next/server';
import axios from 'axios';

// >>>>> CAMBIO AQUÍ: Cambiar el tipo de 'request' a NextRequest <<<<<
export async function GET(request: NextRequest) {
  const urlPath = request.nextUrl.pathname.replace('/api/image-proxy/', ''); 

  const targetImageUrl = `http://${urlPath}`; 

  try {
    const response = await axios.get(targetImageUrl, {
      responseType: 'arraybuffer', 
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      }
    });

    const contentType = response.headers['content-type'];
    const contentLength = response.headers['content-length'];

    const headers = new Headers();
    if (contentType) headers.set('Content-Type', contentType);
    if (contentLength) headers.set('Content-Length', contentLength);
    headers.set('Cache-Control', 'public, max-age=31536000, immutable'); 

    return new NextResponse(response.data, { headers });

  } catch (error: any) {
    console.error('Error al proxyizar la imagen:', error);
    if (axios.isAxiosError(error) && error.response) {
      return new NextResponse(`Error al proxyizar la imagen: ${error.message} - Estado: ${error.response.status}`, { status: error.response.status });
    }
    return new NextResponse('Error interno del servidor al proxyizar la imagen', { status: 500 });
  }
}