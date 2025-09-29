// app/api/integrations/shopify/createProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { name, price, description, image_base64 } = await req.json();

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product name is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof price !== 'number' || price <= 0) {
    return NextResponse.json({ status: "error", message: "The product price is mandatory and must be a number greater than zero." }, { status: 400 });
  }
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product description is mandatory and must be a string." }, { status: 400 });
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

    const productPayload = {
      product: {
        title: name,
        body_html: `<p>${description}</p>`,
        vendor: 'StorelyAI',
        product_type: 'General',
        status: 'active',
        variants: [{ price: price }]
      }
    };

    const productCreateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products.json`;
    const productResponse = await fetch(productCreateUrl, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(productPayload),
    });

    if (!productResponse.ok) {
      const errorData = await productResponse.json();
      console.error(`Shopify API error (${productResponse.status}) creating product for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error creating product in Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown Shopify error.')}` }, { status: 200 });
    }

    const createdProduct = await productResponse.json();
    const product_id = createdProduct.product.id;
    console.log(`Product created successfully in Shopify for user ${userId}:`, createdProduct.product.title);

    let imageUploadMessage = '';

    if (image_base64 && typeof image_base64 === 'string' && image_base64.startsWith('data:image/')) {
      try {
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const imagePayload = {
          image: {
            attachment: base64WithoutPrefix,
            filename: `${name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_image.png`
          }
        };

        const productImageUploadUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${product_id}/images.json`;
        const imageResponse = await fetch(productImageUploadUrl, {
          method: 'POST',
          headers: {
            'X-Shopify-Access-Token': access_token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(imagePayload),
        });

        if (!imageResponse.ok) {
          const imageErrorData = await imageResponse.json();
          console.error(`Shopify API error (${imageResponse.status}) uploading image for product ${product_id}:`, imageErrorData);
          imageUploadMessage = ` (but there was an error uploading the image: ${imageErrorData.errors ? JSON.stringify(imageErrorData.errors) : 'Unknown error.'})`;
        } else {
          const uploadedImage = await imageResponse.json();
          console.log(`Image uploaded successfully to product ${product_id}:`, uploadedImage.image.id);
          imageUploadMessage = ` and the image has been successfully attached.`;
        }
      } catch (imageE: any) {
        console.error(`Error processing or uploading image to Shopify for user ${userId}, product ${product_id}:`, imageE.message);
        imageUploadMessage = ` (but there was an unexpected error uploading the image: ${imageE.message})`;
      }
    } else if (image_base64) {
        imageUploadMessage = ` (but the provided image does not have a valid Base64 format and could not be attached).`;
    }

    // ⭐ THIS IS THE RETURN BLOCK WITH action_details ⭐
      return NextResponse.json({
      status: "success",
      message: `Product "${createdProduct.product.title}" successfully created on Shopify with the price of ${createdProduct.product.variants[0].price} ${createdProduct.product.variants[0].price_currency || 'USD'}! The product is now active.${imageUploadMessage}`,
      action_details: {
        product_id: createdProduct.product.id.toString(),
        product_name: createdProduct.product.title,
        // ⭐ CHANGE HERE: Ensure product_price is a number using parseFloat ⭐
        product_price: parseFloat(createdProduct.product.variants[0].price), 
        product_description: description,
        product_url: `https://${shop_domain}/admin/products/${createdProduct.product.id}`
      }
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating product on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. The product could not be created on Shopify.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}