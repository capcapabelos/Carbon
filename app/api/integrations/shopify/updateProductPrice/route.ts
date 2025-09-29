// app/api/integrations/shopify/updateProductPrice/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // We use POST for modification actions
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newPrice } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof newPrice !== 'number' || newPrice <= 0) {
    return NextResponse.json({ status: "error", message: "The new price must be a positive number." }, { status: 400 });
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

    // To update the price, we need the product variant ID.
    // First, we fetch the product to get its variants.
    const productUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${productId}.json?fields=variants`;
    const productResponse = await fetch(productUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!productResponse.ok) {
      const errorData = await productResponse.json();
      console.error(`Shopify API error (${productResponse.status}) fetching product variants for ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error fetching product variants (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown error.')}` }, { status: 200 });
    }

    const productData = await productResponse.json();
    const variants = productData.product?.variants;

    if (!variants || variants.length === 0) {
      return NextResponse.json({ status: "error", message: `Product with ID ${productId} not found or has no variants.` }, { status: 200 });
    }

    // For simplicity, we will update the price of the first variant.
    // If a product has multiple variants, the LLM might need to ask which one to update,
    // or we could add logic to update all variants.
    const variantToUpdate = variants[0];
    const variantId = variantToUpdate.id;

    const variantPayload = {
      variant: {
        id: variantId,
        price: newPrice.toFixed(2) // Ensure the price is sent with 2 decimal places
      }
    };

    const variantUpdateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/variants/${variantId}.json`;
    const updateResponse = await fetch(variantUpdateUrl, {
      method: 'PUT', // PUT is more appropriate for updating a specific resource
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(variantPayload),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      console.error(`Shopify API error (${updateResponse.status}) updating price for product ${productId} variant ${variantId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error updating product price (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown error.')}` }, { status: 200 });
    }

    const updatedVariant = await updateResponse.json();
    return NextResponse.json({
      status: "success",
      message: `Product ID "${productId}" price successfully updated to ${updatedVariant.variant.price} ${updatedVariant.variant.price_currency || 'USD'}!`,
      data: updatedVariant.variant
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error updating Shopify price for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update the product price.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}