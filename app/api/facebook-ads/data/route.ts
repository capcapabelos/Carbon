// app/api/facebook-ads/data/route.ts
import { NextResponse } from 'next/server';
import pool from '@/lib/db/client';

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
      sinceDate.setDate(today.getDate() - 30);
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
        console.log('Backend - No se encontraron cuentas de anuncios para este usuario.');
        return NextResponse.json({
            campaigns: [],
            trendData: [],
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

        // 2. Obtener los Insights (convertir a número aquí)
        const insightFields = 'campaign_id,campaign_name,impressions,clicks,actions,spend,reach'; // Esta es la definición correcta

        const insightsUrl = `${BASE_GRAPH_URL}/${accountId}/insights?fields=${insightFields}&level=campaign&time_range={'since':'${since}','until':'${until}'}&time_increment=1&access_token=${accessToken}`;
        
        // --- CONSOLE.LOG CRÍTICO PARA DEPURACIÓN ---
        console.log(`Backend - LLAMADA A INSIGHTS URL: ${insightsUrl}`); 
        // --- FIN CONSOLE.LOG CRÍTICO ---

        const insightsResponse = await fetch(insightsUrl); // Usa la URL construida

        if (!insightsResponse.ok) {
            const errorData = await insightsResponse.json();
            console.error(`Backend - Error fetching insights for account ${accountId}:`, errorData);
            continue;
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
                platform: 'Facebook Ads',
                impressions: 0,
                clicks: 0,
                conversions: 0,
                cost: 0,
                revenue: 0,
                status: allCampaignStatuses.get(campaignId) || 'UNKNOWN',
            });
        }
        const currentCampaign = campaignAggregates.get(campaignId);
        currentCampaign.impressions += insight.impressions;
        currentCampaign.clicks += insight.clicks;
        currentCampaign.cost += insight.spend;

        if (insight.actions) {
            insight.actions.forEach((action: any) => {
                if (action.action_type === 'omni_purchase' || action.action_type === 'lead' || action.action_type === 'offsite_conversion.fb_pixel_purchase') {
                    currentCampaign.conversions += action.value;
                }
            });
        }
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
                if (action.action_type === 'omni_purchase' || action.action_type === 'lead' || action.action_type === 'offsite_conversion.fb_pixel_purchase') {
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

    if (selectedCampaignId && selectedCampaignId !== 'all') {
        finalCampaigns = transformedCampaigns.filter(c => c.id === selectedCampaignId);
        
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
                    if (action.action_type === 'omni_purchase' || action.action_type === 'lead' || action.action_type === 'offsite_conversion.fb_pixel_purchase') {
                        currentDailyData.conversions += action.value;
                    }
                });
            }
        });
        finalTrendData = Array.from(specificDailyTrendMap.values()).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    console.log('Backend - Datos finales enviados al frontend:', { campaigns: finalCampaigns, trendData: finalTrendData });
    return NextResponse.json({
      campaigns: finalCampaigns,
      trendData: finalTrendData,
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