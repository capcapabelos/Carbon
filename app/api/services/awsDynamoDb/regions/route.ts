// ═══════════════════════════════════════════════════════════════════
// GET /api/services/awsDynamoDb/regions?credentialId=...
//
// Lista de AWS regions estándar donde DynamoDB está disponible. La lista
// es estática (AWS no expone "ListRegions" sin permisos EC2 elevados).
// El credentialId se exige por consistencia con bases/tables y para
// enforcing auth — no se usa para resolver los regions.
//
// Si AWS añade un nuevo region, actualizar `STANDARD_REGIONS` aquí.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

interface AwsRegionEntry {
  /** AWS region id (ej. 'us-east-1'). */
  id:    string;
  /** Display label legible (ej. 'US East (N. Virginia)'). */
  label: string;
}

const STANDARD_REGIONS: ReadonlyArray<AwsRegionEntry> = [
  { id: 'us-east-1',      label: 'US East (N. Virginia)' },
  { id: 'us-east-2',      label: 'US East (Ohio)' },
  { id: 'us-west-1',      label: 'US West (N. California)' },
  { id: 'us-west-2',      label: 'US West (Oregon)' },
  { id: 'ca-central-1',   label: 'Canada (Central)' },
  { id: 'sa-east-1',      label: 'South America (São Paulo)' },
  { id: 'eu-west-1',      label: 'Europe (Ireland)' },
  { id: 'eu-west-2',      label: 'Europe (London)' },
  { id: 'eu-west-3',      label: 'Europe (Paris)' },
  { id: 'eu-central-1',   label: 'Europe (Frankfurt)' },
  { id: 'eu-north-1',     label: 'Europe (Stockholm)' },
  { id: 'eu-south-1',     label: 'Europe (Milan)' },
  { id: 'me-south-1',     label: 'Middle East (Bahrain)' },
  { id: 'af-south-1',     label: 'Africa (Cape Town)' },
  { id: 'ap-northeast-1', label: 'Asia Pacific (Tokyo)' },
  { id: 'ap-northeast-2', label: 'Asia Pacific (Seoul)' },
  { id: 'ap-northeast-3', label: 'Asia Pacific (Osaka)' },
  { id: 'ap-southeast-1', label: 'Asia Pacific (Singapore)' },
  { id: 'ap-southeast-2', label: 'Asia Pacific (Sydney)' },
  { id: 'ap-south-1',     label: 'Asia Pacific (Mumbai)' },
  { id: 'ap-east-1',      label: 'Asia Pacific (Hong Kong)' },
];

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // credentialId no se usa para resolver — solo para mantener el patrón
  // de los demás locator endpoints. No es 400 si falta.
  void req.nextUrl.searchParams.get('credentialId');

  return NextResponse.json({ success: true, regions: STANDARD_REGIONS });
}
