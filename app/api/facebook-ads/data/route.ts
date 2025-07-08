import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';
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
        case 'lifetime': // Nueva opción para "Siempre"
            // Facebook API limit: start date cannot be beyond 37 months from the current date.
            // Calculate 37 months ago from today (or untilDate).
            sinceDate = new Date(untilDate); // Start from the end date
            sinceDate.setMonth(sinceDate.getMonth() - 37); // Go back 37 months
            // Cap it at a very old date just in case, but 37 months is the primary constraint.
            // For now, we trust Facebook's limit.
            break;
        default:
            sinceDate.setDate(today.getDate() - 30); // Default a los últimos 30 días
            break;
    }

    const format = (date: Date) => date.toISOString().split('T')[0];

    return {
        since: format(sinceDate),
        until: format(untilDate),
    };
}

// Función para obtener la fecha de un periodo anterior (para simular comparaciones)
function getPreviousDateRangeParams(dateRange: string) {
    // If the option is 'lifetime', it doesn't make sense to compare with a 'previous period'
    // as 'lifetime' already covers the maximum available.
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
        const userConnection = await pool.query(
            `SELECT access_token FROM api_connections WHERE user_id = $1 AND service_type = 'instagram'`,
            [userId]
        );

        if (userConnection.rows.length === 0 || !userConnection.rows[0].access_token) {
            return NextResponse.json({ message: 'Facebook/Instagram connection not found or token expired. Please reconnect.' }, { status: 404 });
        }

        const accessToken = userConnection.rows[0].access_token;
        const { since, until } = getDateRangeParams(dateRange);

        const GRAPH_API_VERSION = 'v19.0';
        const BASE_GRAPH_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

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

        let allInsights: any[] = [];
        let allCampaignStatuses: Map<string, string> = new Map();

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
            
            // Construct insights URL using the calculated `since` and `until` dates
            let insightsUrl = `${BASE_GRAPH_URL}/${accountId}/insights?fields=${insightFields}&level=campaign&time_range={'since':'${since}','until':'${until}'}&time_increment=1&access_token=${accessToken}`;
            
            // IMPORTANT: For 'lifetime' (which is now capped at 37 months), if the daily time_increment
            // causes too much data, Facebook API might error. It's common to remove time_increment
            // for very large date ranges if the API supports aggregate data without daily breakdown.
            // However, since we're providing daily trend data, we will keep time_increment=1 for now.
            // If you face API error 100 for too much data, this is the first place to look.

            console.log(`Backend - Fetching insights for ${accountId} from ${since} to ${until}`);
            const insightsResponse = await fetch(insightsUrl);

            if (!insightsResponse.ok) {
                const errorData = await insightsResponse.json();
                console.error(`Backend - Error fetching insights for account ${accountId}:`, errorData);
                // Specifically log the Facebook API error message
                if (errorData.error && errorData.error.message) {
                    console.error(`Facebook API Error: ${errorData.error.message} (Code: ${errorData.error.code})`);
                }
                continue; // Continue with the next account if there's an error for the current one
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
                    platform: 'Facebook Ads', // Asumimos Facebook Ads por la API
                    impressions: 0,
                    clicks: 0,
                    conversions: 0,
                    cost: 0,
                    revenue: 0, // Se calculará después
                    status: allCampaignStatuses.get(campaignId) || 'UNKNOWN',
                });
            }
            const currentCampaign = campaignAggregates.get(campaignId);
            currentCampaign.impressions += insight.impressions;
            currentCampaign.clicks += insight.clicks;
            currentCampaign.cost += insight.spend;

            if (insight.actions) {
                insight.actions.forEach((action: any) => {
                    if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'lead', 'complete_registration', 'add_to_cart', 'initiate_checkout'].includes(action.action_type)) {
                        currentCampaign.conversions += action.value;
                        if (action.action_type === 'omni_purchase' || action.action_type === 'offsite_conversion.fb_pixel_purchase') {
                            currentCampaign.revenue += parseFloat(action.value);
                        }
                    }
                });
            }
            if (currentCampaign.revenue === 0 && currentCampaign.conversions > 0) {
                 currentCampaign.revenue = currentCampaign.conversions * 20;
            }


            if (!dailyTrendMap.has(date)) {
                dailyTrendMap.set(date, {
                    date: date,
                    impressions: 0,
                    clicks: 0,
                    conversions: 0,
                    cost: 0,
                });
            }
            const currentDailyData = dailyTrendMap.get(date);
            currentDailyData.impressions += insight.impressions;
            currentDailyData.clicks += insight.clicks;
            currentDailyData.cost += insight.spend;
            if (insight.actions) {
                insight.actions.forEach((action: any) => {
                    if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'lead', 'complete_registration'].includes(action.action_type)) {
                        currentDailyData.conversions += action.value;
                    }
                });
            }
        });

        campaignAggregates.forEach(campaign => {
            campaign.ctr = campaign.impressions > 0 ? parseFloat(((campaign.clicks / campaign.impressions) * 100).toFixed(2)) : 0;
            campaign.cpc = campaign.clicks > 0 ? parseFloat((campaign.cost / campaign.clicks).toFixed(2)) : 0;
            campaign.cpa = campaign.conversions > 0 ? parseFloat((campaign.cost / campaign.conversions).toFixed(2)) : 0;
            campaign.roas = campaign.cost > 0 ? parseFloat((campaign.revenue / campaign.cost).toFixed(2)) : 0;
            transformedCampaigns.push(campaign);
        });

        const transformedTrendData = Array.from(dailyTrendMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        let finalCampaigns = transformedCampaigns;
        let finalTrendData = transformedTrendData;

        // Si se selecciona una campaña específica, filtra los datos finales
        if (selectedCampaignId && selectedCampaignId !== 'all') {
            finalCampaigns = transformedCampaigns.filter(c => c.id === selectedCampaignId);

            // Recalcula trendData solo para la campaña seleccionada
            const specificCampaignInsights = allInsights.filter(insight => insight.campaign_id === selectedCampaignId);
            const specificDailyTrendMap = new Map<string, any>();

            specificCampaignInsights.forEach(insight => {
                const date = insight.date_start;
                if (!specificDailyTrendMap.has(date)) {
                    specificDailyTrendMap.set(date, {
                        date: date,
                        impressions: 0,
                        clicks: 0,
                        conversions: 0,
                        cost: 0,
                    });
                }
                const currentDailyData = specificDailyTrendMap.get(date);
                currentDailyData.impressions += insight.impressions;
                currentDailyData.clicks += insight.clicks;
                currentDailyData.cost += insight.spend;
                if (insight.actions) {
                    insight.actions.forEach((action: any) => {
                        if (['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'lead', 'complete_registration'].includes(action.action_type)) {
                            currentDailyData.conversions += action.value;
                        }
                    });
                }
            });
            finalTrendData = Array.from(specificDailyTrendMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        }

        // Calcular totales para el resumen de IA (basado en finalCampaigns, que ya están filtradas)
        const totalImpressions = finalCampaigns.reduce((sum, c) => sum + (c.impressions || 0), 0);
        const totalClicks = finalCampaigns.reduce((sum, c) => sum + (c.clicks || 0), 0);
        const totalConversions = finalCampaigns.reduce((sum, c) => sum + (c.conversions || 0), 0);
        const totalCost = finalCampaigns.reduce((sum, c) => sum + (c.cost || 0), 0);
        const totalRevenue = finalCampaigns.reduce((sum, c) => sum + (c.revenue || 0), 0);

        const overallCTR = totalImpressions > 0 ? parseFloat(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0;
        const overallCPC = totalClicks > 0 ? parseFloat((totalCost / totalClicks).toFixed(2)) : 0;
        const overallCPA = totalConversions > 0 ? parseFloat((totalCost / totalConversions).toFixed(2)) : 0;
        const overallROAS = totalCost > 0 ? parseFloat((totalRevenue / totalCost).toFixed(2)) : 0;

        let aiSummary: string | null = null;
        let aiSummaryGeneratedAt: string | null = null;
        const cacheKeyCampaignId = selectedCampaignId || 'all';

        try {
            // 1. Intentar recuperar de la caché de la DB
            const cachedInsight = await pool.query(
                `SELECT summary_text, generated_at FROM ai_insights WHERE user_id = $1 AND date_range = $2 AND campaign_id = $3 ORDER BY generated_at DESC LIMIT 1`,
                [userId, dateRange, cacheKeyCampaignId]
            );

            const now = new Date();
            const CACHE_LIFETIME_HOURS = 2; // Reducido a 2 horas para demostración, puedes ajustar

            if (cachedInsight.rows.length > 0) {
                const lastGenerated = new Date(cachedInsight.rows[0].generated_at);
                const hoursDiff = (now.getTime() - lastGenerated.getTime()) / (1000 * 60 * 60);

                if (hoursDiff < CACHE_LIFETIME_HOURS) {
                    aiSummary = cachedInsight.rows[0].summary_text;
                    aiSummaryGeneratedAt = cachedInsight.rows[0].generated_at.toISOString();
                } else {
                    console.log('Backend - Resumen de IA cacheado expirado, generando nuevo...');
                }
            }

            // 2. Si no hay cache o está expirada, generar con OpenAI
            if (!aiSummary) {
                if (finalCampaigns.length === 0) {
                    aiSummary = 'No hay datos de campañas disponibles para generar un análisis de IA en el rango de fechas y filtros seleccionados.';
                } else {
                    let prompt = '';

                    // Datos de comparación del período anterior (simulados)
                    let comparisonText = '';
                    if (dateRange !== 'lifetime') { // Only compare if NOT 'lifetime'
                        const { since: prevSince, until: prevUntil } = getPreviousDateRangeParams(dateRange);
                        if (prevSince && prevUntil) { // Ensure prev dates are valid
                            // Here in a real scenario, you would make a similar API call to get previous period data
                            // For demonstration, we simulate a change in metrics
                            const prevTotalImpressions = totalImpressions * (1 + (Math.random() * 0.1 - 0.05));
                            const prevTotalConversions = totalConversions * (1 + (Math.random() * 0.2 - 0.1));
                            const prevTotalCost = totalCost * (1 + (Math.random() * 0.15 - 0.075));
                            const prevOverallROAS = prevTotalCost > 0 ? (prevTotalConversions * 20 / prevTotalCost) : 0; // Assuming value of 20 per conv.
                        
                            if (totalImpressions > 0 || prevTotalImpressions > 0) {
                                const impressionsChange = prevTotalImpressions > 0 ? ((totalImpressions - prevTotalImpressions) / prevTotalImpressions) * 100 : (totalImpressions > 0 ? 100 : 0);
                                const conversionsChange = prevTotalConversions > 0 ? ((totalConversions - prevTotalConversions) / prevTotalConversions) * 100 : (totalConversions > 0 ? 100 : 0);
                                const costChange = prevTotalCost > 0 ? ((totalCost - prevTotalCost) / prevTotalCost) * 100 : (totalCost > 0 ? 100 : 0);
                                const roasChange = prevOverallROAS > 0 ? ((overallROAS - prevOverallROAS) / prevOverallROAS) * 100 : (overallROAS > 0 ? 100 : 0);

                                comparisonText = `\nComparado con el periodo anterior: Impresiones ${impressionsChange.toFixed(1)}%, Conversiones ${conversionsChange.toFixed(1)}%, Costo ${costChange.toFixed(1)}%, ROAS ${roasChange.toFixed(1)}%.`;
                            }
                        }
                    }


                    if (cacheKeyCampaignId === 'all') {
                        // --- PROMPT PARA TODAS LAS CAMPAÑAS ---
                        const currentMetrics = {
                            totalImpressions: totalImpressions,
                            totalClicks: totalClicks,
                            totalConversions: totalConversions,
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
                                topCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Conversiones: ${c.conversions}, Costo: $${c.cost?.toFixed(2)}, Estado: ${c.status})`);
                            }
                            if (worstCampaigns.length > 0 && worstCampaigns.some(wc => !topCampaigns.includes(wc))) {
                                campaignDetails += '\n\nCampañas con Bajo Rendimiento (ROAS):';
                                worstCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Costo: $${c.cost?.toFixed(2)}, Conversiones: ${c.conversions}, Estado: ${c.status})`);
                            }
                        }

                        prompt = `Analiza los siguientes datos de rendimiento de campañas de publicidad digital para el período actual (${dateRange === 'lifetime' ? 'máximo histórico disponible' : dateRange}):
Métricas Clave Agregadas:
- Impresiones Totales: ${currentMetrics.totalImpressions}
- Clics Totales: ${currentMetrics.totalClicks}
- Conversiones Totales: ${currentMetrics.totalConversions}
- Costo Total: $${currentMetrics.totalCost.toFixed(2)}
- ROAS: ${currentMetrics.overallROAS.toFixed(2)}x
- CTR: ${currentMetrics.overallCTR.toFixed(2)}%
- CPC: $${currentMetrics.overallCPC.toFixed(2)}
- CPA: $${currentMetrics.overallCPA.toFixed(2)}
- Número de Campañas: ${currentMetrics.campaignCount}
${comparisonText}
${campaignDetails}

Genera un resumen ejecutivo en español, conciso (máximo 120 palabras), profesional y enfocado en la acción, cubriendo:
1.  **Evaluación de Rentabilidad General (ROAS, Conversiones):** ¿Cómo fue el rendimiento en términos de ROAS y conversiones? Considera un ROAS > 2.5x excelente, 1.5x-2.5x bueno, <1.5x bajo.
2.  **Oportunidades/Alertas Clave:** Destaca campañas de alto o bajo rendimiento, o anomalías (ej., costo subiendo sin conversiones).
3.  **Recomendación Accionable Inmediata:** ¿Qué acción principal sugerirías? (Ej. "Revisar pixel de seguimiento", "Aumentar presupuesto en X", "Pausar Y", "Optimizar creativos"). Prioriza la rentabilidad y la eficiencia.
Enfócate en la precisión del seguimiento y la maximización del valor de cada inversión publicitaria, como si fueras un experto en atribución y optimización de e-commerce.`;

                    } else {
                        // --- PROMPT PARA CAMPAÑA ESPECÍFICA ---
                        const campaignToAnalyze = finalCampaigns[0];
                        if (campaignToAnalyze) {
                            const specificCampaignTrend = finalTrendData.map(d => ({
                                date: d.date,
                                impressions: d.impressions,
                                clicks: d.clicks,
                                conversions: d.conversions,
                                cost: d.cost
                            }));
                            const trendDataString = specificCampaignTrend.length > 0 ?
                                `\nDatos de Tendencia (últimos 5 días): ${JSON.stringify(specificCampaignTrend.slice(-5))}` : '';

                            // Simular datos del periodo anterior para la campaña específica
                            let campaignComparisonText = '';
                            if (dateRange !== 'lifetime') { // Only compare if NOT 'lifetime'
                                const prevCampaignConversions = campaignToAnalyze.conversions * (1 + (Math.random() * 0.2 - 0.1));
                                const prevCampaignCost = campaignToAnalyze.cost * (1 + (Math.random() * 0.15 - 0.075));
                                const prevCampaignROAS = prevCampaignCost > 0 ? (campaignToAnalyze.revenue / prevCampaignCost) : 0;

                                if (campaignToAnalyze.conversions > 0 || prevCampaignConversions > 0) {
                                    const conversionsChange = prevCampaignConversions > 0 ? ((campaignToAnalyze.conversions - prevCampaignConversions) / prevCampaignConversions) * 100 : (campaignToAnalyze.conversions > 0 ? 100 : 0);
                                    const roasChange = prevCampaignROAS > 0 ? ((campaignToAnalyze.roas - prevCampaignROAS) / prevCampaignROAS) * 100 : (campaignToAnalyze.roas > 0 ? 100 : 0);
                                    campaignComparisonText = `\nComparado con el periodo anterior: Conversiones ${conversionsChange.toFixed(1)}%, ROAS ${roasChange.toFixed(1)}%.`;
                                }
                            }

                            prompt = `Analiza el rendimiento de la campaña "${campaignToAnalyze.name}" (ID: ${campaignToAnalyze.id}, Plataforma: ${campaignToAnalyze.platform}, Estado: ${campaignToAnalyze.status}) para el período (${dateRange === 'lifetime' ? 'máximo histórico disponible' : dateRange}):
- Impresiones: ${campaignToAnalyze.impressions}
- Clics: ${campaignToAnalyze.clicks}
- Conversiones: ${campaignToAnalyze.conversions}
- Costo: $${campaignToAnalyze.cost.toFixed(2)}
- Ingresos: $${campaignToAnalyze.revenue.toFixed(2)}
- ROAS: ${campaignToAnalyze.roas.toFixed(2)}x
- CTR: ${campaignToAnalyze.ctr.toFixed(2)}%
- CPC: $${campaignToAnalyze.cpc.toFixed(2)}
- CPA: $${campaignToAnalyze.cpa.toFixed(2)}
${campaignComparisonText}
${trendDataString}

Genera un análisis conciso en español (máximo 100 palabras) con los siguientes puntos, priorizando la precisión del tracking y la rentabilidad:
1.  **Evaluación de Rendimiento (ROAS, Conversiones):** ¿Cómo está rindiendo esta campaña? ¿Es rentable? ¿Hay datos de conversión suficientes?
2.  **Diagnóstico del Tráfico:** ¿Qué indican el CTR y el CPC sobre la calidad y el costo del tráfico?
3.  **Recomendación de Optimización:** ¿Debería pausarse, aumentarse el presupuesto, optimizarse los creativos/segmentación, o mantenerse el estado actual? Justifica la recomendación enfocándote en maximizar el ROAS y asegurar un seguimiento correcto.`;
                        } else {
                            aiSummary = 'No se encontraron datos detallados para la campaña seleccionada. Por favor, asegúrate de que el ID de la campaña sea correcto y tenga datos en el rango de fechas.';
                        }
                    }

                    if (prompt) {
                        const completion = await openai.chat.completions.create({
                            model: "gpt-4o", // O "gpt-3.5-turbo" para menor costo
                            messages: [{ role: "user", content: prompt }],
                            max_tokens: 200, // Ajuste para concisión y control de costos
                            temperature: 0.7,
                        });

                        aiSummary = completion.choices[0].message.content;
                        aiSummaryGeneratedAt = now.toISOString(); // Marca la hora de generación
                        // Guardar el nuevo resumen en la base de datos
                        await pool.query(
                            `INSERT INTO ai_insights (user_id, date_range, campaign_id, summary_text)
                             VALUES ($1, $2, $3, $4)
                             ON CONFLICT (user_id, date_range, campaign_id) DO UPDATE SET
                             summary_text = EXCLUDED.summary_text,
                             generated_at = CURRENT_TIMESTAMP;`,
                            [userId, dateRange, cacheKeyCampaignId, aiSummary]
                        );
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
            aiSummaryGeneratedAt: aiSummaryGeneratedAt, // Envía la fecha de generación
        });

    } catch (error: any) {
        console.error('Backend - Error general en Facebook Ads data API:', error);
        return NextResponse.json({ message: error.message || 'Error interno del servidor al obtener datos de anuncios' }, { status: 500 });
    }
}

// Funciones POST, PUT, DELETE (sin cambios)
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}