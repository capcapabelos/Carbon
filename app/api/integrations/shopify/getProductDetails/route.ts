// app/api/integrations/shopify/getProductDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get('productId');

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
  }

  try {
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

    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${productId}.json`;
    console.log(`Fetching Shopify product details from: ${shopifyApiUrl}`);

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) fetching product details for ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error fetching product details (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown Shopify error.')}` }, { status: 200 });
    }

    const data = await response.json();
    const product = data.product;

    if (!product) {
      return NextResponse.json({ status: "success", message: `Product with ID ${productId} not found on Shopify.` }, { status: 200 });
    }

    // Format product details for the LLM
    const formattedDetails = {
      id: product.id,
      title: product.title,
      vendor: product.vendor,
      product_type: product.product_type,
      status: product.status,
      created_at: new Date(product.created_at).toLocaleString('en-US'),
      updated_at: new Date(product.updated_at).toLocaleString('en-US'),
      tags: product.tags,
      // Include variants with their stock and price
      variants: product.variants.map((variant: any) => ({
        id: variant.id,
        title: variant.title,
        price: parseFloat(variant.price),
        sku: variant.sku,
        inventory_quantity: variant.inventory_quantity,
        compare_at_price: parseFloat(variant.compare_at_price) || null,
      })),
      images: product.images.map((image: any) => ({
        id: image.id,
        src: image.src,
      })),
      body_html_snippet: product.body_html ? product.body_html.substring(0, 200) + '...' : 'No description.', // Description summary
      // You can add more relevant fields here
    };

    const message = `Details for product "${formattedDetails.title}" (ID: ${formattedDetails.id}):\n` +
                      `Status: ${formattedDetails.status}\n` +
                      `Type: ${formattedDetails.product_type}\n` +
                      `Vendor: ${formattedDetails.vendor}\n` +
                      `Created on: ${formattedDetails.created_at}\n` +
                      `Tags: ${formattedDetails.tags || 'None'}\n` +
                      `Variants:\n` +
                      formattedDetails.variants.map((v: any) =>
                        ` - ${v.title} (ID: ${v.id}): Price: ${v.price}, Stock: ${v.inventory_quantity || 'N/A'}, SKU: ${v.sku || 'N/A'}`
                      ).join('\n') + `\nDescription (snippet): ${formattedDetails.body_html_snippet}`;


    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedDetails
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error fetching Shopify product details for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify product details.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}