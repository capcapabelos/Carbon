// app/api/integrations/shopify/fulfillOrder/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // Usamos POST para cumplir un pedido
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { orderId, trackingNumber, trackingCompany } = await req.json();

  if (!orderId || typeof orderId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del pedido es obligatorio y debe ser una cadena de texto." }, { status: 400 });
  }
  // trackingNumber y trackingCompany son opcionales, no necesitan validación aquí si se envían opcionalmente

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Por favor, conecta tu tienda Shopify." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;
    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB. Por favor, reconecta tu tienda Shopify." }, { status: 200 });
    }

    // Antes de cumplir, necesitamos obtener los detalles del pedido para encontrar las line_items y el location_id
    const orderDetailsUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/orders/${orderId}.json?fields=line_items,fulfillments,location_id`;
    const orderDetailsResponse = await fetch(orderDetailsUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!orderDetailsResponse.ok) {
        const errorData = await orderDetailsResponse.json();
        console.error(`Shopify API error (${orderDetailsResponse.status}) fetching order details for ${orderId} for user ${userId}:`, errorData);
        return NextResponse.json({ status: "error", message: `Error al obtener detalles del pedido (ID: ${orderId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }
    const orderData = await orderDetailsResponse.json();
    const order = orderData.order;

    if (!order) {
        return NextResponse.json({ status: "error", message: `Pedido con ID ${orderId} no encontrado.` }, { status: 200 });
    }

    if (order.fulfillment_status === 'fulfilled') {
        return NextResponse.json({ status: "success", message: `El pedido ID "${orderId}" ya está marcado como cumplido.` }, { status: 200 });
    }

    // Crear un fulfillment para el pedido
    const fulfillmentPayload = {
      fulfillment: {
        location_id: order.location_id || null, // Usar el location_id del pedido o null si no existe
        tracking_number: trackingNumber || null,
        tracking_company: trackingCompany || null,
        notify_customer: true, // Notificar al cliente sobre el cumplimiento
        line_items_by_fulfillment_order: order.line_items.map((item: any) => ({
            id: item.fulfillment_order_id, // No, esto no es correcto. Debe ser fulfillment_order_id del fulfillment_order.
            // Shopify ha cambiado el proceso de fulfillment. Ahora se usa el fulfillment_order_id.
            // Primero, obtenemos los fulfillment orders del pedido.
        })),
        // Simplificación: Shopify espera `line_items` en fulfillment creation
        // Ojo: Si el order ya tiene fulfillment_orders creados, Shopify espera los line_items con el fulfillment_order_id
        // Para simplificar, asumiremos un cumplimiento completo de todos los items pendientes.
        line_items: order.line_items.map((item: any) => ({ id: item.id })) // Obtener los IDs de los line_items
      }
    };

    // Para un cumplimiento más robusto, necesitarías obtener `fulfillment_orders` de Shopify.
    // Shopify cambió su API para usar fulfillment orders.
    // https://shopify.dev/docs/api/admin-rest/2024-04/resources/fulfillmentorder#post-fulfillment-orders-fulfillment-order-id-fulfill

    // Intentaremos un flujo simplificado usando el endpoint antiguo/común si aún funciona para tu versión
    // o un enfoque de fulfillment_orders si está disponible en `order.fulfillments`.

    // Paso 1: Obtener los fulfillment orders para este pedido
    const fulfillmentOrdersUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/orders/${orderId}/fulfillment_orders.json`;
    const fulfillmentOrdersResponse = await fetch(fulfillmentOrdersUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!fulfillmentOrdersResponse.ok) {
        const errorData = await fulfillmentOrdersResponse.json();
        console.error(`Shopify API error (${fulfillmentOrdersResponse.status}) fetching fulfillment orders for ${orderId}:`, errorData);
        return NextResponse.json({ status: "error", message: `Error al obtener las órdenes de cumplimiento del pedido (ID: ${orderId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }
    const fulfillmentOrdersData = await fulfillmentOrdersResponse.json();
    const fulfillmentOrders = fulfillmentOrdersData.fulfillment_orders || [];

    if (fulfillmentOrders.length === 0) {
        return NextResponse.json({ status: "error", message: `No hay órdenes de cumplimiento pendientes para el pedido ID ${orderId}. El pedido ya podría estar cumplido o no tener ítems que cumplir.` }, { status: 200 });
    }

    // Para simplificar, cumpliremos la primera orden de cumplimiento pendiente
    const pendingFulfillmentOrder = fulfillmentOrders.find((fo: any) => fo.status === 'open' || fo.status === 'in_progress');

    if (!pendingFulfillmentOrder) {
        return NextResponse.json({ status: "success", message: `El pedido ID "${orderId}" no tiene órdenes de cumplimiento pendientes para procesar.` }, { status: 200 });
    }

    const fulfillmentOrderItems = pendingFulfillmentOrder.line_items.map((item: any) => ({
        fulfillment_order_line_item_id: item.id,
        quantity: item.quantity,
    }));

    const fulfillmentCreatePayload = {
        fulfillment: {
            line_items_by_fulfillment_order: [{
                fulfillment_order_id: pendingFulfillmentOrder.id,
                fulfillment_order_line_items: fulfillmentOrderItems,
            }],
            tracking_info: {
                number: trackingNumber || null,
                company: trackingCompany || null,
            },
            notify_customer: true,
        }
    };

    const fulfillOrderUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/fulfillments.json`;
    const fulfillResponse = await fetch(fulfillOrderUrl, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(fulfillmentCreatePayload),
    });

    if (!fulfillResponse.ok) {
      const errorData = await fulfillResponse.json();
      console.error(`Shopify API error (${fulfillResponse.status}) fulfilling order ${orderId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al cumplir el pedido (ID: ${orderId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }

    const fulfilledData = await fulfillResponse.json();
    return NextResponse.json({
      status: "success",
      message: `¡Pedido ID "${orderId}" marcado como cumplido exitosamente! ${trackingNumber ? `Número de seguimiento: ${trackingNumber}.` : ''}`,
      data: fulfilledData.fulfillment
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al cumplir pedido de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo cumplir el pedido.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}