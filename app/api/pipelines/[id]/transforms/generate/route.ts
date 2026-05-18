// app/api/pipelines/[id]/transforms/generate/route.ts
//
// POST /api/pipelines/<id>/transforms/generate
//   Body: { transformType, schema, prompt }
//   →     { params }
//
// Phase H.3 — given a transform spec + the input dataset's schema +
// a free-text user prompt, ask Claude Haiku for a JSON object whose
// keys match the spec's `fields[].id`. The widget pre-fills its
// params with whatever Claude returns.
//
// The system prompt is deliberately short and gets cached at the
// SDK layer for repeat calls within the same model session.

import { NextRequest, NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  AGGREGATION_FUNCTIONS,
  getTransformSpec,
} from '@/lib/pipelines/transformSpecs';
import type { AggregationItem, FieldSpec } from '@/lib/pipelines/transformSpecs';

const MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 600;

interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
}

function describeField(f: FieldSpec): string {
  // Q.Aggregate Phase F — `aggregationList` carries enough structure
  // that a one-line description loses too much. Emit a multi-line
  // block with shape + allowed fns + per-fn rules.
  if (f.type === 'aggregationList') {
    return [
      `- ${f.id} (aggregationList${f.required ? ', required' : ''}) · label: "${f.label}"`,
      `  shape: an array of objects { fn, column?, expression?, percentile?, alias }`,
      `  allowed fn values: ${AGGREGATION_FUNCTIONS.map((s) => JSON.stringify(s)).join(', ')}`,
      `  rules:`,
      `    - "Custom expression": set "expression" to a SQL aggregate expression`,
      `      (e.g. "SUM(price * qty)"); do NOT include a "column" key.`,
      `    - "Percentile": set both "column" (numeric) and "percentile" (number, 0-100).`,
      `    - All other fns: set "column" (the column to aggregate).`,
      `    - "alias" is required on every entry — it becomes the output column name`,
      `      and must be unique across the list.`,
    ].join('\n');
  }

  const parts: string[] = [`- ${f.id} (${f.type}${f.required ? ', required' : ''})`];
  if (f.label) parts.push(`label: "${f.label}"`);
  if (f.options && f.options.length) parts.push(`options: [${f.options.map((o) => JSON.stringify(o)).join(', ')}]`);
  if (f.acceptsGroups && f.acceptsGroups.length) parts.push(`accepts column groups: [${f.acceptsGroups.join(', ')}]`);
  if (f.helperText) parts.push(`hint: ${f.helperText}`);
  return parts.join(' · ');
}

function describeSchema(schema: SchemaColumn[]): string {
  if (schema.length === 0) return '(no columns)';
  return schema.map((c) => `- "${c.name}" (${c.type})`).join('\n');
}

const AGGREGATE_FEW_SHOT =
  `Examples for Aggregate:\n` +
  `  Request: "total spend per country"\n` +
  `  → {"group_by":["country"],"aggregations":[{"fn":"Sum","column":"spend","alias":"total_spend"}]}\n\n` +
  `  Request: "avg age, p90 of spend, count of customers per country"\n` +
  `  → {"group_by":["country"],"aggregations":[\n` +
  `      {"fn":"Avg","column":"age","alias":"avg_age"},\n` +
  `      {"fn":"Percentile","column":"spend","percentile":90,"alias":"spend_p90"},\n` +
  `      {"fn":"Count","column":"id","alias":"customer_count"}\n` +
  `    ]}\n\n` +
  `  Request: "revenue defined as sum of price * quantity, by region"\n` +
  `  → {"group_by":["region"],"aggregations":[\n` +
  `      {"fn":"Custom expression","expression":"SUM(price * quantity)","alias":"revenue"}\n` +
  `    ]}\n`;

// Q.Numeric Phase E — unit conversions. Haiku without examples often
// flips from/to or invents short codes ("m"/"kg") that don't match the
// closed enum options (which use full English names).
const UNIT_CONVERSION_FEW_SHOT =
  `Examples (use the EXACT enum strings — Meters, Kilograms, etc.):\n` +
  `  Request: "convert weight_g from grams to kilograms"\n` +
  `  → {"column":"weight_g","from":"Grams","to":"Kilograms","output":"weight_kg"}\n\n` +
  `  Request: "give me distance_m in miles"\n` +
  `  → {"column":"distance_m","from":"Meters","to":"Miles","output":"distance_mi"}\n`;

// Q.Date Phase F — timezone conversions. Haiku tends to use short
// codes ("EST", "PST") that aren't IANA. Force IANA form via examples.
const TIMEZONE_FEW_SHOT =
  `Use IANA time zone names (NOT short codes like "EST" or "PST"):\n` +
  `  Request: "convert event_at from UTC to New York time"\n` +
  `  → {"column":"event_at","from":"UTC","to":"America/New_York","output":"event_at_ny"}\n\n` +
  `  Request: "interpret created_at as Madrid time and convert to UTC"\n` +
  `  → {"column":"created_at","from":"Europe/Madrid","to":"UTC","output":"created_at_utc"}\n`;

// Q.Date Phase F — Last day of period uses period names like "Month".
// Haiku occasionally writes "EOM" / "end of month".
const LAST_DAY_FEW_SHOT =
  `Use the EXACT period values: Week, Month, Quarter, Year.\n` +
  `  Request: "end of month for order_date"\n` +
  `  → {"column":"order_date","period":"Month","output":"order_eom"}\n\n` +
  `  Request: "last day of the quarter for invoice_date"\n` +
  `  → {"column":"invoice_date","period":"Quarter","output":"invoice_eoq"}\n`;

// Q.Geospatial Phase E — Calculate destination point. Bearing is in
// DEGREES on our side (0=N, 90=E, 180=S, 270=W) — Haiku otherwise
// tends to emit radians. Distance is in metres.
const DESTINATION_POINT_FEW_SHOT =
  `Bearing is DEGREES (0=N, 90=E, 180=S, 270=W). Distance is METRES.\n` +
  `  Request: "5 km east of warehouse_location"\n` +
  `  → {"point":"warehouse_location","bearing":90,"distance":5000,"output":"warehouse_5km_east"}\n\n` +
  `  Request: "1.5 km north-west of store_pt"\n` +
  `  → {"point":"store_pt","bearing":315,"distance":1500,"output":"store_nw_1500m"}\n`;

// Q.Structured Phase D — struct field paths use dot-notation. Haiku
// otherwise tends to emit SQL fragments like `data.address.city` (not
// valid in our path field) or quote keys with brackets.
const STRUCT_FIELD_FEW_SHOT =
  `Use dot-notation paths (no leading "$" or brackets). Numeric segments are array indices.\n` +
  `  Request: "extract address city from data column as text"\n` +
  `  → {"column":"data","field":"address.city","as_type":"Text","output":"city"}\n\n` +
  `  Request: "first item's price from order_data"\n` +
  `  → {"column":"order_data","field":"items.0.price","as_type":"Text","output":"first_item_price"}\n\n` +
  `  Request: "preserve the address subobject as JSON"\n` +
  `  → {"column":"data","field":"address","as_type":"JSON","output":"address_json"}\n`;

const STRUCT_FIELDS_LIST_FEW_SHOT =
  `Fields is a JSON array of dot-notation paths. Each becomes its own column.\n` +
  `  Request: "pull name, email and address.city from profile_data"\n` +
  `  → {"column":"profile_data","fields":["name","email","address.city"],"as_type":"Text"}\n`;

// Q.DataPrep — Clean string. Haiku tends to forget the toggles and just
// returns trim-only or aggregate everything on. Force explicit mapping.
const CLEAN_STRING_FEW_SHOT =
  `Each option is "Yes" or "No". Default behavior (no overrides) does trim+collapse.\n` +
  `  Request: "trim and collapse whitespace in note"\n` +
  `  → {"column":"note","trim":"Yes","collapse_whitespace":"Yes","remove_control_chars":"No","output":"note_clean"}\n\n` +
  `  Request: "strip control characters from imported_text without trimming"\n` +
  `  → {"column":"imported_text","trim":"No","collapse_whitespace":"No","remove_control_chars":"Yes","output":"imported_text_clean"}\n`;

// Q.Identity — Extract URL parts. Closed enum for parts; Haiku tends
// to invent things like "userinfo" or "scheme". Pin to the exact set.
const URL_PARTS_FEW_SHOT =
  `Allowed parts (lowercase only): protocol, host, port, path, query, fragment.\n` +
  `  Request: "give me the host and path of website_url"\n` +
  `  → {"column":"website_url","parts":["host","path"]}\n\n` +
  `  Request: "extract everything from page_url with prefix u_"\n` +
  `  → {"column":"page_url","parts":["protocol","host","port","path","query","fragment"],"prefix":"u_"}\n`;

// Q.Series — Resample. Two common confusions: (a) frequency value
// names (Daily not "day"), (b) using "group_by" with the right key
// name (Haiku sometimes emits "groupBy" / "partition_by").
const RESAMPLE_FEW_SHOT =
  `frequency: Hourly, Daily, Weekly, Monthly, Quarterly, Yearly. fn: Sum, Avg, Min, Max, Count.\n` +
  `Use "group_by" (not "partition_by") for per-entity resampling — Resample is schema-changing.\n` +
  `  Request: "daily total revenue per store from event_at"\n` +
  `  → {"time_column":"event_at","value_column":"revenue","frequency":"Daily","fn":"Sum","group_by":["store_id"],"output":"store_revenue_daily"}\n\n` +
  `  Request: "weekly average page views"\n` +
  `  → {"time_column":"date","value_column":"views","frequency":"Weekly","fn":"Avg","output":"views_weekly"}\n`;

// Pivot. Declarative shape — Haiku must produce pivot_values as a JSON
// array of strings even when the user describes them in prose. Common
// confusion: emitting "First" or "Last" as fn (we only support
// Sum/Avg/Count/Min/Max), or skipping pivot_values entirely.
const PIVOT_FEW_SHOT =
  `pivot_values is REQUIRED and must be a JSON array. fn ∈ {Sum, Avg, Count, Min, Max}.\n` +
  `  Request: "revenue per country pivoted by category Electronics, Apparel, Home"\n` +
  `  → {"index":["country"],"pivot":"category","pivot_values":["Electronics","Apparel","Home"],"value":"revenue","fn":"Sum"}\n\n` +
  `  Request: "count of orders per region for years 2023 and 2024"\n` +
  `  → {"index":["region"],"pivot":"year","pivot_values":["2023","2024"],"value":"order_id","fn":"Count","prefix":"orders_"}\n`;

// Q.Structured — JSONB array lambdas (Array filter / All / Any).
// The element is referenced as `x`. Path access (x.field, x[0]) returns
// TEXT, so numeric comparisons require an explicit cast. Haiku tends to
// (a) use SQL syntax like `col->>'field'` (don't), (b) skip the cast
// and let comparisons fail at runtime.
const ARRAY_LAMBDA_FEW_SHOT =
  `Predicate uses \`x\` as the element. Path: x.field for objects, x[0] for indices.\n` +
  `Path access returns TEXT — cast for numeric: (x.qty)::int > 5.\n\n` +
  `  Request: "items where price > 100"\n` +
  `  → {"column":"items","expression":"(x.price)::numeric > 100","output":"expensive_items"}\n\n` +
  `  Request: "all items have status active"\n` +
  `  → {"column":"items","expression":"x.status = 'active'","output":"all_active"}\n\n` +
  `  Request: "any item with the first sku equal to TOP-SELLER"\n` +
  `  → {"column":"items","expression":"x.skus[0] = 'TOP-SELLER'","output":"has_top_seller"}\n`;

function newAggregationId(seq: number): string {
  return `ai_${seq}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Sanitize Claude's `aggregations` payload: keep only known keys,
 *  ensure required strings, generate stable ids. Anything malformed
 *  is silently dropped — the widget's validation layer will surface
 *  whatever's left as inline errors. */
function sanitizeAggregations(raw: unknown): AggregationItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AggregationItem[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const fn = typeof obj.fn === 'string' ? obj.fn : '';
    if (!fn) return;
    const item: AggregationItem = {
      id: typeof obj.id === 'string' && obj.id ? obj.id : newAggregationId(idx),
      fn,
      alias: typeof obj.alias === 'string' ? obj.alias : '',
    };
    if (typeof obj.column === 'string' && obj.column) item.column = obj.column;
    if (typeof obj.expression === 'string' && obj.expression) item.expression = obj.expression;
    if (typeof obj.percentile === 'number' && Number.isFinite(obj.percentile)) {
      item.percentile = obj.percentile;
    }
    out.push(item);
  });
  return out;
}

export async function POST(
  request: NextRequest,
  { params: routeParams }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await routeParams;
    if (!pipelineId) {
      return NextResponse.json({ error: 'pipeline_id_required' }, { status: 400 });
    }

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const transformType = String(body?.transformType ?? '').trim();
    const prompt        = String(body?.prompt ?? '').trim();
    const schema = Array.isArray(body?.schema) ? (body.schema as SchemaColumn[]) : [];

    if (!transformType) {
      return NextResponse.json({ error: 'transformType_required' }, { status: 400 });
    }
    if (!prompt) {
      return NextResponse.json({ error: 'prompt_required' }, { status: 400 });
    }

    const spec = getTransformSpec(transformType);
    if (!spec) {
      return NextResponse.json({ error: 'unknown_transform_type' }, { status: 400 });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { error: 'anthropic_not_configured', message: 'ANTHROPIC_API_KEY not set' },
        { status: 500 },
      );
    }

    try {
      const Anthropic = (await import('@anthropic-ai/sdk')).default;
      const client = new Anthropic();

      const fieldsBlock = spec.fields.map(describeField).join('\n');
      const schemaBlock = describeSchema(schema);

      const system =
        `You configure data-transform widgets. The user describes what they want; ` +
        `you return ONE JSON object whose keys match the field ids of the chosen ` +
        `transform. The values must respect the field types and any "options" or ` +
        `"accepts column groups" constraints. Reference column names exactly as ` +
        `they appear in the schema (case-sensitive). Return ONLY the JSON object — ` +
        `no markdown, no prose, no code fences.`;

      let fewShot = '';
      if (spec.name === 'Aggregate') {
        fewShot = `\n${AGGREGATE_FEW_SHOT}\n`;
      } else if (
        spec.name === 'Convert between distance units' ||
        spec.name === 'Convert between weight units' ||
        spec.name === 'Convert between time units'
      ) {
        fewShot = `\n${UNIT_CONVERSION_FEW_SHOT}\n`;
      } else if (spec.name === 'Change timestamp time zone') {
        fewShot = `\n${TIMEZONE_FEW_SHOT}\n`;
      } else if (spec.name === 'Last day of period') {
        fewShot = `\n${LAST_DAY_FEW_SHOT}\n`;
      } else if (spec.name === 'Calculate destination point') {
        fewShot = `\n${DESTINATION_POINT_FEW_SHOT}\n`;
      } else if (spec.name === 'Get struct field') {
        fewShot = `\n${STRUCT_FIELD_FEW_SHOT}\n`;
      } else if (
        spec.name === 'Extract many struct fields' ||
        spec.name === 'Flatten struct'
      ) {
        fewShot = `\n${STRUCT_FIELDS_LIST_FEW_SHOT}\n`;
      } else if (spec.name === 'Clean string') {
        fewShot = `\n${CLEAN_STRING_FEW_SHOT}\n`;
      } else if (spec.name === 'Extract URL parts') {
        fewShot = `\n${URL_PARTS_FEW_SHOT}\n`;
      } else if (spec.name === 'Resample series') {
        fewShot = `\n${RESAMPLE_FEW_SHOT}\n`;
      } else if (
        spec.name === 'Array filter' ||
        spec.name === 'All array elements satisfy' ||
        spec.name === 'Any array element satisfies'
      ) {
        fewShot = `\n${ARRAY_LAMBDA_FEW_SHOT}\n`;
      } else if (spec.name === 'Pivot') {
        fewShot = `\n${PIVOT_FEW_SHOT}\n`;
      }

      const userMessage =
        `Transform: ${spec.name}\n\n` +
        `Fields:\n${fieldsBlock}\n${fewShot}\n` +
        `Available columns:\n${schemaBlock}\n\n` +
        `User request: ${prompt}\n\n` +
        `Output the JSON params object now.`;

      const msg = await client.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: 'user', content: userMessage }],
      });

      const text = msg.content[0]?.type === 'text' ? msg.content[0].text.trim() : '';
      // Strip a stray code fence just in case.
      const jsonText = text.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        return NextResponse.json(
          { error: 'generate_parse_failed', message: 'Claude response was not valid JSON', raw: text.slice(0, 500) },
          { status: 502 },
        );
      }

      // Filter to known field ids — Claude occasionally hallucinates extras.
      const allowed = new Set(spec.fields.map((f) => f.id));
      const fieldTypes = new Map(spec.fields.map((f) => [f.id, f.type]));
      const filtered: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (!allowed.has(k)) continue;
        // Q.Aggregate Phase F — sanitize aggregationList payloads so
        // missing ids / extra keys don't leak into widget state.
        if (fieldTypes.get(k) === 'aggregationList') {
          filtered[k] = sanitizeAggregations(v);
        } else {
          filtered[k] = v;
        }
      }

      return NextResponse.json({ params: filtered });
    } catch (err: any) {
      const message = err?.message ?? 'Generate failed';
      return NextResponse.json(
        { error: 'generate_failed', message },
        { status: 500 },
      );
    }
  });
}
