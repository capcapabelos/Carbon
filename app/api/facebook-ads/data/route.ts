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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const dateRange = searchParams.get('dateRange') || 'last30days';
  const selectedCampaignId = searchParams.get('campaignId');

  console.log('Backend - Recibido userId:', userId);

  if (!userId) {
    console.error('Backend - userId es nulo o vacío');
    return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
  }

  try {
    console.log('Backend - Buscando token para userId:', userId);
    const userConnection = await pool.query(
      `SELECT access_token FROM api_connections WHERE user_id = $1 AND service_type = 'instagram'`,
      [userId]
    );

    console.log('Backend - Resultado de la consulta DB:', userConnection.rows);

    if (userConnection.rows.length === 0 || !userConnection.rows[0].access_token) {
      console.error('Backend - No se encontró conexión o access_token para userId:', userId);
      return NextResponse.json({ message: 'Facebook/Instagram connection not found or token expired. Please reconnect.' }, { status: 404 });
    }

    const accessToken = userConnection.rows[0].access_token;
    const { since, until } = getDateRangeParams(dateRange);

    const GRAPH_API_VERSION = 'v19.0';
    const BASE_GRAPH_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

    // --- Obtener Cuentas de Anuncios ---
    console.log('Backend - Llamando a /me/adaccounts');
    const adAccountsResponse = await fetch(`${BASE_GRAPH_URL}/me/adaccounts?fields=id,name,account_status,currency,timezone_name&access_token=${accessToken}`);
    if (!adAccountsResponse.ok) {
        const errorData = await adAccountsResponse.json();
        console.error('Backend - Error fetching ad accounts from Facebook Graph API:', errorData);
        throw new Error(`Failed to fetch ad accounts: ${errorData.error?.message || 'Unknown error'}`);
    }
    const adAccountsData = await adAccountsResponse.json();
    const adAccountIds = adAccountsData.data.map((account: any) => account.id);
    console.log('Backend - IDs de cuentas de anuncios obtenidas:', adAccountIds);

    if (adAccountIds.length === 0) {
        console.log('Backend - No se encontraron cuentas de anuncios para este user.');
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
        console.log(`Backend - Llamando a /${accountId}/campaigns para obtener estado.`);
        const campaignsStatusResponse = await fetch(
            `${BASE_GRAPH_URL}/${accountId}/campaigns?fields=id,name,effective_status,status&access_token=${accessToken}`
        );
        if (campaignsStatusResponse.ok) {
            const statusData = await campaignsStatusResponse.json();
            statusData.data.forEach((campaign: any) => {
                allCampaignStatuses.set(campaign.id, campaign.effective_status || campaign.status);
            });
            console.log(`Backend - Estados de campañas obtenidos para ${accountId}:`, statusData.data.map((c:any) => ({ id: c.id, status: c.effective_status || c.status })));
        } else {
            const errorData = await campaignsStatusResponse.json();
            console.error(`Backend - Error fetching campaign statuses for account ${accountId}:`, errorData);
        }

        // 2. Obtener los Insights
        const insightFields = 'campaign_id,campaign_name,impressions,clicks,actions,spend,reach,date_start,date_stop'; 
        const insightsUrl = `${BASE_GRAPH_URL}/${accountId}/insights?fields=${insightFields}&level=campaign&time_range={'since':'${since}','until':'${until}'}&time_increment=1&access_token=${accessToken}`;
        
        console.log(`Backend - LLAMADA A INSIGHTS URL: ${insightsUrl}`); 

        const insightsResponse = await fetch(insightsUrl); 

        if (!insightsResponse.ok) {
            const errorData = await insightsResponse.json();
            console.error(`Backend - Error fetching insights for account ${accountId}:`, errorData);
            continue; // Continúa con la siguiente cuenta si hay un error
        }
        const insightsData = await insightsResponse.json();
        console.log(`Backend - Insights crudos recibidos para ${accountId} (antes de parsear):`, insightsData);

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
                // Consideramos estas action_types como conversiones
                if (['omni_purchase', 'lead', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
                    currentCampaign.conversions += action.value;
                }
            });
        }
        // Asumiendo un valor de $20 por conversión como ejemplo
        currentCampaign.revenue = currentCampaign.conversions * 20;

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
                if (['omni_purchase', 'lead', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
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
                    if (['omni_purchase', 'lead', 'offsite_conversion.fb_pixel_purchase'].includes(action.action_type)) {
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
    const cacheKeyCampaignId = selectedCampaignId || 'all'; // Usar 'all' para el resumen global

    try {
        // 1. Intentar recuperar de la caché de la DB
        const cachedInsight = await pool.query(
            `SELECT summary_text, generated_at FROM ai_insights WHERE user_id = $1 AND date_range = $2 AND campaign_id = $3 ORDER BY generated_at DESC LIMIT 1`,
            [userId, dateRange, cacheKeyCampaignId]
        );

        const now = new Date();
        const CACHE_LIFETIME_HOURS = 12; // Define cada cuánto tiempo refrescar el resumen de IA (12 horas por ejemplo)

        if (cachedInsight.rows.length > 0) {
            const lastGenerated = new Date(cachedInsight.rows[0].generated_at);
            const hoursDiff = (now.getTime() - lastGenerated.getTime()) / (1000 * 60 * 60);

            if (hoursDiff < CACHE_LIFETIME_HOURS) {
                aiSummary = cachedInsight.rows[0].summary_text;
                console.log('Backend - Resumen de IA recuperado de la caché.');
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
                        const topCampaigns = sortedCampaignsByROAS.slice(0, Math.min(3, sortedCampaignsByROAS.length)); // Top 3
                        const worstCampaigns = sortedCampaignsByROAS.slice(Math.max(0, sortedCampaignsByROAS.length - 3)); // Peor 3

                        if (topCampaigns.length > 0) {
                            campaignDetails += '\n\nCampañas Destacadas por ROAS:';
                            topCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Conversiones: ${c.conversions}, Costo: $${c.cost?.toFixed(2)}, Estado: ${c.status})`);
                        }
                        // Solo muestra las peores si son distintas de las mejores y hay un número significativo
                        if (worstCampaigns.length > 0 && worstCampaigns.some(wc => !topCampaigns.includes(wc)) && finalCampaigns.length > 3) { 
                            campaignDetails += '\n\nCampañas con Bajo Rendimiento (ROAS):';
                            worstCampaigns.forEach(c => campaignDetails += `\n- ${c.name} (ROAS: ${c.roas?.toFixed(2)}x, Costo: $${c.cost?.toFixed(2)}, Conversiones: ${c.conversions}, Estado: ${c.status})`);
                        }
                    }

                    prompt = `Analiza los siguientes datos de rendimiento de campañas de publicidad digital para el período actual:
                    Métricas Clave Agregadas:
                    - Impresiones Totales: ${currentMetrics.totalImpressions}
                    - Clics Totales: ${currentMetrics.totalClicks}
                    - Conversiones Totales: ${currentMetrics.totalConversions}
                    - Costo Total: $${currentMetrics.totalCost.toFixed(2)}
                    - ROAS (Retorno de la Inversión Publicitaria): ${currentMetrics.overallROAS.toFixed(2)}x
                    - CTR (Tasa de Clics): ${currentMetrics.overallCTR.toFixed(2)}%
                    - CPC (Costo por Clic): $${currentMetrics.overallCPC.toFixed(2)}
                    - CPA (Costo por Adquisición): $${currentMetrics.overallCPA.toFixed(2)}
                    - Número de Campañas Analizadas: ${currentMetrics.campaignCount}
                    
                    ${campaignDetails}

                    Genera un resumen ejecutivo en español con los siguientes puntos:
                    1.  **Evaluación General:** Un análisis conciso del rendimiento global, enfocándote en el ROAS y las conversiones. Considera un ROAS > 2x como bueno, 1.5x-2x como regular, y < 1.5x como un área a mejorar.
                    2.  **Puntos Clave:** Resalta el rendimiento de campañas específicas (positivas o negativas) si los datos lo permiten.
                    3.  **Recomendación Accionable:** Ofrece una sugerencia clara para optimizar el rendimiento general.

                    El resumen debe ser directo, no más de 150 palabras, y con un tono profesional y enfocado en resultados. Evita información redundante y frases introductorias o de disculpa.`;

                } else {
                    // --- PROMPT PARA CAMPAÑA ESPECÍFICA ---
                    const campaignToAnalyze = finalCampaigns[0]; // Ya filtrado, así que es el primero
                    if (campaignToAnalyze) {
                        // Incluir datos de tendencia para la campaña específica si están disponibles
                        // Filtrar trendData para que solo contenga los insights de esta campaña si es posible
                        const specificCampaignTrend = finalTrendData.map(d => ({
                            date: d.date,
                            impressions: d.impressions,
                            clicks: d.clicks,
                            conversions: d.conversions,
                            cost: d.cost
                        }));
                        const trendDataString = specificCampaignTrend.length > 0 ? 
                            `\n\nDatos de Tendencia Diaria de esta campaña (últimos 5 días): ${JSON.stringify(specificCampaignTrend.slice(-5))}` : '';

                        prompt = `Analiza el rendimiento de la campaña específica "${campaignToAnalyze.name}" (ID: ${campaignToAnalyze.id}, Plataforma: ${campaignToAnalyze.platform}, Estado: ${campaignToAnalyze.status}) con las siguientes métricas para el período:
                        - Impresiones: ${campaignToAnalyze.impressions}
                        - Clics: ${campaignToAnalyze.clicks}
                        - Conversiones: ${campaignToAnalyze.conversions}
                        - Costo: $${campaignToAnalyze.cost.toFixed(2)}
                        - Ingresos: $${campaignToAnalyze.revenue.toFixed(2)}
                        - ROAS: ${campaignToAnalyze.roas.toFixed(2)}x
                        - CTR: ${campaignToAnalyze.ctr.toFixed(2)}%
                        - CPC: $${campaignToAnalyze.cpc.toFixed(2)}
                        - CPA: $${campaignToAnalyze.cpa.toFixed(2)}
                        ${trendDataString}

                        Genera un análisis conciso en español (máximo 120 palabras) con los siguientes puntos:
                        1.  **Evaluación Específica:** ¿Cómo está rindiendo esta campaña? (Bien, regular, mal) y por qué (basado en ROAS, conversiones, costo).
                        2.  **Inferencia de Tráfico:** Basado en el CTR, CPC y volumen (impresiones/clics), ¿qué puedes inferir sobre la calidad o el origen del tráfico de esta campaña? (Ej: ¿parece que el público es relevante? ¿el costo por clic es alto/bajo para el volumen?).
                        3.  **Recomendación Accionable:** ¿Debería pausarse la campaña, aumentarse el presupuesto, optimizarse los creativos/segmentación, o mantenerse el estado actual? Justifica tu recomendación. Sé específico, por ejemplo: "Aumentar presupuesto si ROAS > 2x", "Pausar si ROAS < 1x y costo alto", "Revisar creativos si CTR bajo", "Revisar segmentación si CPC alto y conversiones nulas".
                        
                        El análisis debe ser directo, profesional y enfocado en decisiones.`;
                    } else {
                        aiSummary = 'No se encontraron datos detallados para la campaña seleccionada. Por favor, asegúrate de que el ID de la campaña sea correcto y tenga datos en el rango de fechas.';
                    }
                }

                if (prompt) { // Solo si se generó un prompt válido
                    console.log('Backend - Enviando prompt a OpenAI...');
                    const completion = await openai.chat.completions.create({
                        model: "gpt-4o", // Puedes probar con "gpt-3.5-turbo" para menor costo
                        messages: [{ role: "user", content: prompt }],
                        max_tokens: 250, // Permite un poco más para el resumen y recomendaciones
                        temperature: 0.7, // Ajusta la creatividad, 0.7 es un buen balance
                    });

                    aiSummary = completion.choices[0].message.content;
                    console.log('Backend - Resumen de IA generado.');

                    // 3. Guardar el nuevo resumen en la base de datos
                    await pool.query(
                        `INSERT INTO ai_insights (user_id, date_range, campaign_id, summary_text)
                         VALUES ($1, $2, $3, $4)
                         ON CONFLICT (user_id, date_range, campaign_id) DO UPDATE SET
                         summary_text = EXCLUDED.summary_text,
                         generated_at = CURRENT_TIMESTAMP;`,
                        [userId, dateRange, cacheKeyCampaignId, aiSummary]
                    );
                    console.log('Backend - Resumen de IA guardado en la caché.');
                }
            }
        }

    } catch (aiError: any) {
        console.error('Backend - Error procesando o generando resumen de IA:', aiError);
        aiSummary = 'No se pudo generar un análisis de IA en este momento debido a un error. Por favor, inténtalo de nuevo más tarde.';
    }

    console.log('Backend - Datos finales enviados al frontend, incluyendo resumen AI.');
    return NextResponse.json({
      campaigns: finalCampaigns,
      trendData: finalTrendData,
      aiSummary: aiSummary, // Asegúrate de enviar esto al frontend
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