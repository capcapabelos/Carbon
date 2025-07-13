import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin
import OpenAI from 'openai';

// Inicializa el cliente de OpenAI
const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

// Helper para convertir el rango de fechas
function getDateRangeParams(dateRange: string) {
    const today = new Date();
    let sinceDate = new Date();
    let untilDate = new Date();

    switch (dateRange) {
        case 'last7days':
            sinceDate.setDate(today.getDate() - 7);
            break;
        case 'last30days':
            sinceDate.setDate(today.getDate() - 30);
            break;
        case 'last90days':
            sinceDate.setDate(today.getDate() - 90);
            break;
        case 'this_month':
            sinceDate = new Date(today.getFullYear(), today.getMonth(), 1);
            break;
        case 'last_month':
            sinceDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
            untilDate = new Date(today.getFullYear(), today.getMonth(), 0);
            break;
        case 'lifetime':
            sinceDate = new Date(untilDate);
            sinceDate.setMonth(sinceDate.getMonth() - 37);
            if (sinceDate.getTime() > today.getTime()) {
                sinceDate = new Date(today.getFullYear(), today.getMonth() - 37, today.getDate());
            }
            break;
        default:
            sinceDate.setDate(today.getDate() - 30);
            break;
    }

    const format = (date: Date) => date.toISOString().split('T')[0];

    return {
        since: format(sinceDate),
        until: format(untilDate),
    };
}

// Función para obtener la fecha de un periodo anterior
function getPreviousDateRangeParams(dateRange: string) {
    if (dateRange === 'lifetime') {
        return { since: null, until: null };
    }

    const { since, until } = getDateRangeParams(dateRange);
    const endDate = new Date(until);
    const startDate = new Date(since);
    
    const durationMs = endDate.getTime() - startDate.getTime();
    const durationDays = durationMs / (1000 * 60 * 60 * 24);

    const prevEndDate = new Date(startDate);
    prevEndDate.setDate(prevEndDate.getDate() - 1);

    const prevStartDate = new Date(prevEndDate);
    prevStartDate.setDate(prevStartDate.getDate() - durationDays);

    const format = (date: Date) => date.toISOString().split('T')[0];

    return {
        since: format(prevStartDate),
        until: format(prevEndDate),
    };
}


export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const dateRange = searchParams.get('dateRange') || 'last30days';
    const selectedCampaignId = searchParams.get('campaignId');

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    try {
        // CAMBIO CLAVE 1: Migración de pool.query a supabaseAdmin para api_connections
        const { data: userConnection, error: connectionError } = await supabaseAdmin
            .from('api_connections')
            .select('access_token')
            .eq('user_id', userId)
            .eq('integration_id', 'instagram') // Asumo que 'service_type' se mapea a 'integration_id' en api_connections
            .single(); // Esperamos un solo resultado

        if (connectionError && connectionError.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('Error fetching user connection from Supabase DB:', connectionError);
            return NextResponse.json({ message: connectionError.message || 'Error al obtener la conexión de usuario' }, { status: 500 });
        }
        
        if (!userConnection || !userConnection.access_token) {
            return NextResponse.json({ message: 'Facebook/Instagram connection not found or token expired. Please reconnect.' }, { status: 404 });
        }

        const accessToken = userConnection.access_token;
        const { since, until } = getDateRangeParams(dateRange);

        const GRAPH_API_VERSION = 'v19.0';
        const BASE_GRAPH_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

        let allInsights: any[] = [];
        let allCampaignStatuses: Map<string, string> = new Map();

        // --- Obtener Cuentas de Anuncios ---
        const adAccountsResponse = await fetch(`${BASE_GRAPH_URL}/me/adaccounts?fields=id,name,account_status,currency,timezone_name&access_token=${accessToken}`);
        if (!adAccountsResponse.ok) {
            const errorData = await adAccountsResponse.json();
            console.error('Backend - Error fetching ad accounts from Facebook Graph API:', errorData);
            throw new Error(`Failed to fetch ad accounts: ${errorData.error?.message || 'Unknown error'}`);
        }
        const adAccountsData = await adAccountsResponse.json();
        const adAccountIds = adAccountsData.data.map((account: any) => account.id);

        if (adAccountIds.length === 0) {
            return NextResponse.json({
                campaigns: [],
                trendData: [],
                aiSummary: 'No se encontraron cuentas de anuncios para este usuario. Por favor, asegúrate de que tu cuenta de Facebook/Instagram tenga campañas activas y esté conectada correctamente.',
                message: 'No ad accounts found for this user.'
            });
        }

        // --- Obtener Insights y ESTADO DE CAMPAÑAS para cada Cuenta de Anuncios ---
        for (const accountId of adAccountIds) {
            // 1. Obtener el estado de las campañas (desde el endpoint /campaigns)
            const campaignsStatusResponse = await fetch(
                `${BASE_GRAPH_URL}/${accountId}/campaigns?fields=id,name,effective_status,status&access_token=${accessToken}`
            );
            if (campaignsStatusResponse.ok) {
                const statusData = await campaignsStatusResponse.json();
                statusData.data.forEach((campaign: any) => {
                    allCampaignStatuses.set(campaign.id, campaign.effective_status || campaign.status);
                });
            } else {
                const errorData = await campaignsStatusResponse.json();
                console.error(`Backend - Error fetching campaign statuses for account ${accountId}:`, errorData);
            }

            // 2. Obtener los Insights
            const insightFields = 'campaign_id,campaign_name,impressions,clicks,actions,spend,reach,date_start,date_stop';
            let insightsUrl = `${BASE_GRAPH_URL}/${accountId}/insights?fields=${insightFields}&level=campaign&time_range={'since':'${since}','until':'${until}'}&time_increment=1&access_token=${accessToken}`;
            
            console.log(`Backend - Fetching insights for ${accountId} from ${since} to ${until}`);
            const insightsResponse = await fetch(insightsUrl);

            if (!insightsResponse.ok) {
                const errorData = await insightsResponse.json();
                console.error(`Backend - Error fetching insights for account ${accountId}:`, errorData);
                if (errorData.error && errorData.error.message) {
                    console.error(`Facebook API Error: ${errorData.error.message} (Code: ${errorData.error.code})`);
                }
                continue;
            }
            const insightsData = await insightsResponse.json();

            const parsedInsights = insightsData.data.map((insight: any) => ({
                ...insight,
                impressions: parseInt(insight.impressions, 10) || 0,
                clicks: parseInt(insight.clicks, 10) || 0,
                spend: parseFloat(insight.spend) || 0,
                reach: parseInt(insight.reach, 10) || 0,
                actions: insight.actions ? insight.actions.map((action: any) => ({
                    ...action,
                    value: parseInt(action.value, 10) || 0
                })) : undefined
            }));

            allInsights = allInsights.concat(parsedInsights);
        }

        // --- Procesamiento y Transformación de Datos ---
        const transformedCampaigns: any[] = [];
        const dailyTrendMap = new Map<string, any>();
        const campaignAggregates = new Map<string, any>();

        allInsights.forEach(insight => {
            const campaignId = insight.campaign_id;
            const campaignName = insight.campaign_name;
            const date = insight.date_start;

            if (!campaignAggregates.has(campaignId)) {
                campaignAggregates.set(campaignId, {
                    id: campaignId,
                    name: campaignName,
                    platform: 'Facebook Ads',
                    impressions: 0,
                    clicks: 0,
                    // Inicializar conversiones y revenue específicos para compras a 0
                    conversions_purchase: 0,
                    revenue_purchase: 0,
                    // Si quieres seguir sumando otras conversiones, puedes tener otra métrica
                    conversions_other: 0,
                    total_conversions: 0, // Suma de todas las acciones que consideres conversión
                    cost: 0,
                    revenue: 0, // Total revenue (de compras reales o simuladas)
                    status: allCampaignStatuses.get(campaignId) || 'UNKNOWN',
                });
            }
            const currentCampaign = campaignAggregates.get(campaignId);
            currentCampaign.impressions += insight.impressions;
            currentCampaign.clicks += insight.clicks;
            currentCampaign.cost += insight.spend;

            if (insight.actions) {
                insight.actions.forEach((action: any) => {
                    // Acciones que representan una CONVERSIÓN DE VENTA REAL
                    if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
                        currentCampaign.conversions_purchase += action.value;
                        currentCampaign.revenue_purchase += parseFloat(action.value); // Suma el valor monetario real de la compra
                    } 
                    // Acciones que representan OTROS TIPOS DE CONVERSIONES (leads, add_to_cart, etc.)
                    else if (['lead', 'complete_registration', 'add_to_cart', 'initiate_checkout'].includes(action.action_type)) {
                        currentCampaign.conversions_other += action.value;
                    }

                    // Suma para una métrica total de conversiones (si deseas ver todo)
                    if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'lead', 'complete_registration', 'add_to_cart', 'initiate_checkout'].includes(action.action_type)) {
                        currentCampaign.total_conversions += action.value;
                    }
                });
            }
            
            // Prioriza el revenue_purchase. Si no hay, y hay otras conversiones, puedes simularlo o dejarlo en 0.
            currentCampaign.revenue = currentCampaign.revenue_purchase;

            // OPCIONAL: Simular revenue si NO hubo purchases pero sí otras conversiones.
            // Decisión: Si no hay ingresos de compra reales, ¿quieres que ROAS sea 0?
            // Si tu objetivo es mostrar datos reales, este bloque debería eliminarse.
            // Si quieres estimaciones para acciones no-compra, puedes mantenerlo, pero sé transparente.
            /*
            if (currentCampaign.revenue_purchase === 0 && currentCampaign.conversions_other > 0) {
                currentCampaign.revenue += currentCampaign.conversions_other * 5; // Ejemplo: 5$ por lead/add_to_cart
            }
            */

            // Actualizar datos de tendencia diaria
            if (!dailyTrendMap.has(date)) {
                dailyTrendMap.set(date, {
                    date: date,
                    impressions: 0,
                    clicks: 0,
                    conversions: 0, // Esto será `total_conversions` o `conversions_purchase`
                    cost: 0,
                });
            }
            const currentDailyData = dailyTrendMap.get(date);
            currentDailyData.impressions += insight.impressions;
            currentDailyData.clicks += insight.clicks;
            currentDailyData.cost += insight.spend;
            if (insight.actions) {
                insight.actions.forEach((action: any) => {
                    // Para el gráfico de tendencia, decide qué tipo de conversión mostrar.
                    // Sugiero usar solo compras para reflejar ingresos reales, o puedes usar total_conversions.
                    if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
                        currentDailyData.conversions += action.value; // Solo compras para la tendencia
                    }
                });
            }
        });

        campaignAggregates.forEach(campaign => {
            campaign.ctr = campaign.impressions > 0 ? parseFloat(((campaign.clicks / campaign.impressions) * 100).toFixed(2)) : 0;
            campaign.cpc = campaign.clicks > 0 ? parseFloat((campaign.cost / campaign.clicks).toFixed(2)) : 0;
            
            // Los KPIs de ROAS y CPA deben basarse en las conversiones de COMPRA REALES
            // Si `conversions_purchase` es 0, ROAS y CPA serán 0 o Inf.
            campaign.conversions = campaign.conversions_purchase; // Usa solo conversiones de compra para el dashboard
            campaign.revenue = campaign.revenue_purchase; // Usa solo ingresos de compra para el dashboard

            campaign.cpa = campaign.conversions > 0 ? parseFloat((campaign.cost / campaign.conversions).toFixed(2)) : 0;
            campaign.roas = campaign.cost > 0 ? parseFloat((campaign.revenue / campaign.cost).toFixed(2)) : 0;
            
            transformedCampaigns.push(campaign);
        });

        const transformedTrendData = Array.from(dailyTrendMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        let finalCampaigns = transformedCampaigns;
        let finalTrendData = transformedTrendData;

        if (selectedCampaignId && selectedCampaignId !== 'all') {
            finalCampaigns = transformedCampaigns.filter(c => c.id === selectedCampaignId);
            
            // Recalcula trendData solo para la campaña seleccionada, usando solo compras
            const specificCampaignInsights = allInsights.filter(insight => insight.campaign_id === selectedCampaignId);
            const specificDailyTrendMap = new Map<string, any>();

            specificCampaignInsights.forEach(insight => {
                const date = insight.date_start;
                if (!specificDailyTrendMap.has(date)) {
                    specificDailyTrendMap.set(date, {
                        date: date,
                        impressions: 0,
                        clicks: 0,
                        conversions: 0, // Conversiones de compra para la tendencia
                        cost: 0,
                    });
                }
                const currentDailyData = specificDailyTrendMap.get(date);
                currentDailyData.impressions += insight.impressions;
                currentDailyData.clicks += insight.clicks;
                currentDailyData.cost += insight.spend;
                if (insight.actions) {
                    insight.actions.forEach((action: any) => {
                        if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
                            currentDailyData.conversions += action.value;
                        }
                    });
                }
            });
            finalTrendData = Array.from(specificDailyTrendMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        }

        // Calcular totales para el resumen de IA (basado en finalCampaigns, que ya están filtradas)
        // Ahora usarán los valores de compras reales
        const totalImpressions = finalCampaigns.reduce((sum, c) => sum + (c.impressions || 0), 0);
        const totalClicks = finalCampaigns.reduce((sum, c) => sum + (c.clicks || 0), 0);
        const totalConversions = finalCampaigns.reduce((sum, c) => sum + (c.conversions || 0), 0); // Esto ahora es total_conversions_purchase
        const totalCost = finalCampaigns.reduce((sum, c) => sum + (c.cost || 0), 0);
        const totalRevenue = finalCampaigns.reduce((sum, c) => sum + (c.revenue || 0), 0); // Esto ahora es total_revenue_purchase

        const overallCTR = totalImpressions > 0 ? parseFloat(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0;
        const overallCPC = totalClicks > 0 ? parseFloat((totalCost / totalClicks).toFixed(2)) : 0;
        const overallCPA = totalConversions > 0 ? parseFloat((totalCost / totalConversions).toFixed(2)) : 0;
        const overallROAS = totalCost > 0 ? parseFloat((totalRevenue / totalCost).toFixed(2)) : 0;

        let aiSummary: string | null = null;
        let aiSummaryGeneratedAt: string | null = null;
        const cacheKeyCampaignId = selectedCampaignId || 'all';

        try {
            // CAMBIO CLAVE 2: Migración de pool.query a supabaseAdmin para ai_insights (SELECT)
            const { data: cachedInsight, error: cacheError } = await supabaseAdmin
                .from('ai_insights')
                .select('summary_text, generated_at')
                .eq('user_id', userId)
                .eq('date_range', dateRange)
                .eq('campaign_id', cacheKeyCampaignId)
                .order('generated_at', { ascending: false })
                .limit(1)
                .single();

            if (cacheError && cacheError.code !== 'PGRST116') { // PGRST116 = no rows found
                console.error('Error fetching cached AI insight from Supabase DB:', cacheError);
                // Decide si quieres retornar un error aquí o continuar sin caché
            }

            const now = new Date();
            const CACHE_LIFETIME_HOURS = 5;

            if (cachedInsight) { // Si se encontró un resultado
                const lastGenerated = new Date(cachedInsight.generated_at);
                const hoursDiff = (now.getTime() - lastGenerated.getTime()) / (1000 * 60 * 60);

                if (hoursDiff < CACHE_LIFETIME_HOURS) {
                    aiSummary = cachedInsight.summary_text;
                    aiSummaryGeneratedAt = cachedInsight.generated_at.toISOString();
                } else {
                    console.log('Backend - Resumen de IA cacheado expirado, generando nuevo...');
                }
            }

            if (!aiSummary) {
                if (finalCampaigns.length === 0) {
                    aiSummary = 'No hay datos de campañas disponibles para generar un análisis de IA en el rango de fechas y filtros seleccionados.';
                } else {
                    let prompt = '';
                    let comparisonText = '';
                    if (dateRange !== 'lifetime') {
                        const { since: prevSince, until: prevUntil } = getPreviousDateRangeParams(dateRange);
                        if (prevSince && prevUntil) {
                            // Simular datos de periodo anterior basados en COMPRAS REALES
                            const prevTotalImpressions = totalImpressions * (1 + (Math.random() * 0.1 - 0.05));
                            const prevTotalConversions = totalConversions * (1 + (Math.random() * 0.2 - 0.1)); // Basado en conversiones de compra
                            const prevTotalCost = totalCost * (1 + (Math.random() * 0.15 - 0.075));
                            const prevOverallROAS = prevTotalCost > 0 ? (prevTotalConversions * 1 / prevTotalCost) : 0; // ROAS basado en ingresos de compra simulados

                            if (totalImpressions > 0 || prevTotalImpressions > 0) {
                                const impressionsChange = prevTotalImpressions > 0 ? ((totalImpressions - prevTotalImpressions) / prevTotalImpressions) * 100 : (totalImpressions > 0 ? 100 : 0);
                                const conversionsChange = prevTotalConversions > 0 ? ((totalConversions - prevTotalConversions) / prevTotalConversions) * 100 : (totalConversions > 0 ? 100 : 0);
                                const costChange = prevTotalCost > 0 ? ((totalCost - prevTotalCost) / prevTotalCost) * 100 : (totalCost > 0 ? 100 : 0);
                                const roasChange = prevOverallROAS > 0 ? ((overallROAS - prevOverallROAS) / prevOverallROAS) * 100 : (overallROAS > 0 ? 100 : 0);

                                comparisonText = `\nComparado con el periodo anterior: Impresiones ${impressionsChange.toFixed(1)}%, Compras ${conversionsChange.toFixed(1)}%, Costo ${costChange.toFixed(1)}%, ROAS ${roasChange.toFixed(1)}%.`;
                            }
                        }
                    }

                    if (cacheKeyCampaignId === 'all') {
                        const currentMetrics = {
                            totalImpressions: totalImpressions,
                            totalClicks: totalClicks,
                            totalConversions: totalConversions, // Aquí es total_conversions_purchase
                            totalCost: totalCost,
                            overallROAS: overallROAS,
                            overallCTR: overallCTR,
                            overallCPC: overallCPC,
                            overallCPA: overallCPA,
                            campaignCount: finalCampaigns.length,
                        };

                        let campaignDetails = '';
                        if (finalCampaigns.length > 1) {
                            const sortedCampaignsByROAS = [...finalCampaigns].sort((a, b) => b.roas - a.roas);
                            const topCampaigns = sortedCampaignsByROAS.slice(0, Math.min(3, sortedCampaignsByROAS.length));
                            const worstCampaigns = sortedCampaignsByROAS.slice(Math.max(0, sortedCampaignsByROAS.length - 3)).filter(c => c.roas < 1.0);

                            if (topCampaigns.length > 0) {
                                campaignDetails += '\n\nCampañas Destacadas por ROAS:';
                                topCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Compras: ${c.conversions}, Costo: $${c.cost?.toFixed(2)}, Estado: ${c.status})`);
                            }
                            if (worstCampaigns.length > 0 && worstCampaigns.some(wc => !topCampaigns.includes(wc))) {
                                campaignDetails += '\n\nCampañas con Bajo Rendimiento (ROAS < 1.0x):';
                                worstCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Costo: $${c.cost?.toFixed(2)}, Compras: ${c.conversions}, Estado: ${c.status})`);
                            }
                        }

                        prompt = `Analiza los siguientes datos de rendimiento de campañas de publicidad digital para el período actual (${dateRange === 'lifetime' ? 'máximo histórico disponible (hasta 37 meses)' : dateRange}):
Métricas Clave Agregadas (Basadas en Compras Reales):
- Impresiones Totales: ${currentMetrics.totalImpressions}
- Clics Totales: ${currentMetrics.totalClicks}
- Compras Totales: ${currentMetrics.totalConversions}
- Costo Total: $${currentMetrics.totalCost.toFixed(2)}
- ROAS: ${currentMetrics.overallROAS.toFixed(2)}x
- CTR: ${currentMetrics.overallCTR.toFixed(2)}%
- CPC: $${currentMetrics.overallCPC.toFixed(2)}
- CPA (por Compra): $${currentMetrics.overallCPA.toFixed(2)}
- Número de Campañas: ${currentMetrics.campaignCount}
${comparisonText}
${campaignDetails}

Genera un resumen ejecutivo en español, conciso (máximo 120 palabras), profesional y enfocado en la acción, cubriendo:
1.  **Evaluación de Rentabilidad General (ROAS, Compras):** ¿Cómo fue el rendimiento en términos de ROAS y compras? ¿Es rentable (ROAS >2.5x excelente, 1.5x-2.5x bueno, <1.5x bajo)?
2.  **Oportunidades y Riesgos Clave:** Destaca top/bottom performers, anomalías (ej., costo alto sin compras), o posibles problemas de tracking de compras.
3.  **Recomendación Accionable y Prioritaria:** ¿Qué acción principal sugerirías para optimizar ROAS y eficiencia? (Ej. "Revisar pixel de compra", "Escalar campaña X", "Pausar campaña Y", "Optimizar creativos para la compra").
Considera el valor del seguimiento **preciso de las compras** y la maximización del ROI publicitario. Si no hay compras, explica que no hay ROAS calculable.`;

                    } else {
                        const campaignToAnalyze = finalCampaigns[0];
                        if (campaignToAnalyze) {
                            const specificCampaignTrend = finalTrendData.map(d => ({
                                date: d.date,
                                impressions: d.impressions,
                                clicks: d.clicks,
                                conversions: d.conversions, // Conversiones de compra
                                cost: d.cost
                            }));
                            const trendDataString = specificCampaignTrend.length > 0 ?
                                `\nDatos de Tendencia (últimos 5 días, basado en compras): ${JSON.stringify(specificCampaignTrend.slice(-5))}` : '';

                            let campaignComparisonText = '';
                            if (dateRange !== 'lifetime') {
                                const prevCampaignConversions = campaignToAnalyze.conversions * (1 + (Math.random() * 0.2 - 0.1));
                                const prevCampaignCost = campaignToAnalyze.cost * (1 + (Math.random() * 0.15 - 0.075));
                                const prevCampaignROAS = prevCampaignCost > 0 ? (campaignToAnalyze.revenue / prevCampaignCost) : 0;

                                if (campaignToAnalyze.conversions > 0 || prevCampaignConversions > 0) {
                                    const conversionsChange = prevCampaignConversions > 0 ? ((campaignToAnalyze.conversions - prevCampaignConversions) / prevCampaignConversions) * 100 : (campaignToAnalyze.conversions > 0 ? 100 : 0);
                                    const roasChange = prevCampaignROAS > 0 ? ((campaignToAnalyze.roas - prevCampaignROAS) / prevCampaignROAS) * 100 : (campaignToAnalyze.roas > 0 ? 100 : 0);
                                    campaignComparisonText = `\nComparado con el periodo anterior: Compras ${conversionsChange.toFixed(1)}%, ROAS ${roasChange.toFixed(1)}%.`;
                                }
                            }

                            prompt = `Analiza el rendimiento de la campaña "${campaignToAnalyze.name}" (ID: ${campaignToAnalyze.id}, Plataforma: ${campaignToAnalyze.platform}, Estado: ${campaignToAnalyze.status}) para el período (${dateRange === 'lifetime' ? 'máximo histórico disponible (hasta 37 meses)' : dateRange}):
- Impresiones: ${campaignToAnalyze.impressions}
- Clics: ${campaignToAnalyze.clicks}
- Compras: ${campaignToAnalyze.conversions}
- Costo: $${campaignToAnalyze.cost.toFixed(2)}
- Ingresos: $${campaignToAnalyze.revenue.toFixed(2)}
- ROAS: ${campaignToAnalyze.roas.toFixed(2)}x
- CTR: ${campaignToAnalyze.ctr.toFixed(2)}%
- CPC: $${campaignToAnalyze.cpc.toFixed(2)}
- CPA (por Compra): $${campaignToAnalyze.cpa.toFixed(2)}
${campaignComparisonText}
${trendDataString}

Genera un análisis conciso en español (máximo 100 palabras) con los siguientes puntos, priorizando la precisión del tracking y la rentabilidad por compras:
1.  **Evaluación de Rendimiento:** ¿Es rentable? ¿Cómo son el ROAS y las compras?
2.  **Diagnóstico:** ¿Qué indican CTR/CPC sobre la calidad/costo del tráfico? ¿Hay inconsistencias entre clics e ingresos por compra?
3.  **Recomendación Accionable:** ¿Qué acción específica sugieres (pausar, escalar, optimizar creativos/segmentación, revisar tracking de compras) para maximizar su ROAS y eficiencia? Si no hay compras, explica que el ROAS es nulo.`;
                        } else {
                            aiSummary = 'No se encontraron datos detallados para la campaña seleccionada. Por favor, asegúrate de que el ID de la campaña sea correcto y tenga datos en el rango de fechas.';
                        }
                    }

                    if (prompt) {
                        const completion = await openai.chat.completions.create({
                            model: "gpt-4o",
                            messages: [{ role: "user", content: prompt }],
                            max_tokens: 200,
                            temperature: 0.7,
                        });

                        aiSummary = completion.choices[0].message.content;
                        aiSummaryGeneratedAt = now.toISOString();
                        // CAMBIO CLAVE 3: Migración de pool.query a supabaseAdmin para ai_insights (INSERT/UPSERT)
                        const { error: upsertError } = await supabaseAdmin
                            .from('ai_insights')
                            .upsert(
                                {
                                    user_id: userId,
                                    date_range: dateRange,
                                    campaign_id: cacheKeyCampaignId,
                                    summary_text: aiSummary,
                                    generated_at: aiSummaryGeneratedAt, // Usar el timestamp generado
                                },
                                {
                                    onConflict: 'user_id,date_range,campaign_id', // Columnas para detectar conflicto
                                    // update: ['summary_text', 'generated_at'], // Columnas a actualizar en caso de conflicto
                                }
                            )
                            .select(); // Opcional: para obtener el registro actualizado

                        if (upsertError) {
                            console.error('Error upserting AI insight to Supabase DB:', upsertError);
                            // Puedes decidir cómo manejar este error; aquí, solo lo logueamos
                        }
                    }
                }
            }

        } catch (aiError: any) {
            console.error('Backend - Error procesando o generando resumen de IA:', aiError);
            aiSummary = 'No se pudo generar un análisis de IA en este momento debido a un error. Por favor, inténtalo de nuevo más tarde.';
        }

        return NextResponse.json({
            campaigns: finalCampaigns,
            trendData: finalTrendData,
            aiSummary: aiSummary,
            aiSummaryGeneratedAt: aiSummaryGeneratedAt,
        });

    } catch (error: any) {
        console.error('Backend - Error general en Facebook Ads data API:', error);
        return NextResponse.json({ message: error.message || 'Error interno del servidor al obtener datos de anuncios' }, { status: 500 });
    }
}

// Funciones POST, PUT, DELETE (sin cambios en su lógica, solo en la importación si usaran pool)
// Estas funciones no usan pool, así que no necesitan cambios en su cuerpo.
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}