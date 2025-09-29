// app/api/integrations/shopify/searchProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query'); // The product search string

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "The search query is mandatory and must be a string." }, { status: 400 });
  }

  try {
    // 1. Get the user's access_token and shop_domain from Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Please connect your Shopify store." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;
    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB. Please reconnect your Shopify store." }, { status: 200 });
    }

    // 2. Make the GET call to the Shopify API to search for products
    // KEY MODIFICATION: We use the 'query' parameter for a more advanced search
    // 'title:*${encodeURIComponent(query)}*' will search for titles containing the word anywhere.
    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products.json?query=title:*${encodeURIComponent(query)}*`;
    
    console.log(`Searching Shopify products from: ${shopifyApiUrl}`);

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) searching products for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error searching products on Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown Shopify error.')}` }, { status: 200 });
    }

    const data = await response.json();
    const products = data.products || [];

    if (products.length === 0) {
      return NextResponse.json({ status: "success", message: `No products were found matching the search: "${query}".` }, { status: 200 });
    }

    // 3. Format the found product information for the LLM
    const formattedProducts = products.map((product: any) => ({
      id: product.id,
      title: product.title,
      status: product.status,
      first_variant_price: product.variants && product.variants.length > 0 ? parseFloat(product.variants[0].price) : null,
      first_variant_sku: product.variants && product.variants.length > 0 ? product.variants[0].sku : null,
    }));

    let message = `Found ${products.length} products matching "${query}":\n\n`;
    formattedProducts.forEach((p: any) => {
      message += `- Title: "${p.title}" (ID: ${p.id}, Status: ${p.status}`;
      if (p.first_variant_price) message += `, Price: ${p.first_variant_price}`;
      if (p.first_variant_sku) message += `, SKU: ${p.first_variant_sku}`;
      message += `)\n`;
    });

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedProducts
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error searching products on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not search for products on Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}