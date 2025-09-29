// app/api/integrations/shopify/updateProductStock/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // We use POST for modification actions
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newStock } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof newStock !== 'number' || newStock < 0 || !Number.isInteger(newStock)) {
    return NextResponse.json({ status: "error", message: "The new stock must be a non-negative integer." }, { status: 400 });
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

    // First, get the product details to find the variant IDs and inventory item IDs.
    // This is necessary to update stock via the InventoryLevel API or the variant directly.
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

    // For simplicity, we will update the first variant.
    // In a real-world scenario, you might need to ask the user which variant to update
    // or have more sophisticated logic for choosing the correct variant.
    const firstVariant = variants[0];
    const variantId = firstVariant.id;
    const inventoryItemId = firstVariant.inventory_item_id;
    const locationId = process.env.SHOPIFY_DEFAULT_LOCATION_ID; // You need to configure this in your .env

    if (!inventoryItemId) {
      return NextResponse.json({ status: "error", message: `The product variant (ID: ${productId}) does not have an Inventory Item ID, so the stock cannot be updated.` }, { status: 200 });
    }
    
    // If you have multiple locations and need the AI to ask or choose:
    // You can fetch inventory locations by calling /admin/api/2024-04/locations.json
    // For now, we assume a default or the primary location.
    // If SHOPIFY_DEFAULT_LOCATION_ID is not set and there is only one location, you can try to get it dynamically:
    let effectiveLocationId = locationId;
    if (!effectiveLocationId) {
        console.warn("SHOPIFY_DEFAULT_LOCATION_ID not configured. Attempting to get the first available location.");
        const locationsResponse = await fetch(`https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/locations.json`, {
            method: 'GET',
            headers: { 'X-Shopify-Access-Token': access_token, 'Content-Type': 'application/json' },
        });
        if (locationsResponse.ok) {
            const locationsData = await locationsResponse.json();
            if (locationsData.locations && locationsData.locations.length > 0) {
                effectiveLocationId = locationsData.locations[0].id;
                console.log(`Using the first Shopify location found: ${effectiveLocationId}`);
            }
        }
        if (!effectiveLocationId) {
            return NextResponse.json({ status: "error", message: `Could not determine an inventory location to update stock. Please configure SHOPIFY_DEFAULT_LOCATION_ID.` }, { status: 200 });
        }
    }


    const inventoryLevelPayload = {
      location_id: effectiveLocationId,
      inventory_item_id: inventoryItemId,
      available: newStock,
    };

    const inventoryLevelUpdateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/inventory_levels/set.json`;
    const updateResponse = await fetch(inventoryLevelUpdateUrl, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(inventoryLevelPayload),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      console.error(`Shopify API error (${updateResponse.status}) updating stock for product ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error updating product stock (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown error.')}` }, { status: 200 });
    }

    const updatedData = await updateResponse.json();
    return NextResponse.json({
      status: "success",
      message: `Product ID "${productId}" stock successfully updated to ${newStock} units!`,
      data: updatedData
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error updating Shopify stock for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update stock.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}