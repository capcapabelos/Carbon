// app/api/sql-editor/text2sql/route.ts
// Natural-language → SQL for the dataset SQL console. Mirrors the Twin's
// text2sql but targets the user's datasets: it generates SELECT / WHERE / JOIN
// queries against the `"datasetName"` virtual tables the execute endpoint
// (mode:'internal') resolves. To support JOINs it builds the full catalog of
// the user's datasets (names + schemas) and hands it to the model.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

interface Col { name: string; type?: string }
interface CatalogTable { name: string; columns: Col[] }

const MAX_TABLES = 30;
const MAX_COLS = 40;

/** All of the user's datasets (table name + columns), current dataset first. */
async function buildCatalog(userId: string, datasetName: string, fallbackCols: Col[]): Promise<CatalogTable[]> {
  try {
    const { data } = await supabaseAdmin
      .from('datasets')
      .select('name, display_name, schema')
      .eq('created_by', userId)
      .order('updated_at', { ascending: false })
      .limit(200);

    const tables: CatalogTable[] = (data || []).map((d: any) => ({
      name: d.display_name || d.name,
      columns: (d.schema || []).slice(0, MAX_COLS).map((c: any) => ({ name: c.name, type: c.type })),
    }));

    // Surface the current dataset first; ensure it's present even if the query
    // missed it (fall back to the columns the client already has).
    const idx = tables.findIndex((t) => t.name === datasetName);
    if (idx > 0) tables.unshift(tables.splice(idx, 1)[0]);
    if (idx === -1) tables.unshift({ name: datasetName, columns: fallbackCols });
    return tables.slice(0, MAX_TABLES);
  } catch {
    return [{ name: datasetName, columns: fallbackCols }];
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, question, datasetName, columns } = body as {
      userId?: string; question?: string; datasetName?: string; columns?: Col[];
    };

    if (!question || typeof question !== 'string') {
      return NextResponse.json({ error: 'question is required' }, { status: 400 });
    }
    if (!datasetName) {
      return NextResponse.json({ error: 'datasetName is required' }, { status: 400 });
    }

    const catalog = userId
      ? await buildCatalog(userId, datasetName, columns || [])
      : [{ name: datasetName, columns: columns || [] }];

    const catalogText = catalog.map((t) => {
      const cols = t.columns.length
        ? t.columns.map((c) => `"${c.name}" (${c.type || 'string'})`).join(', ')
        : '(no columns known)';
      return `- "${t.name}"${t.name === datasetName ? ' [current]' : ''}: ${cols}`;
    }).join('\n');

    const schemaContext = `
Available dataset tables (PostgreSQL virtual tables). The user is currently viewing "${datasetName}".
${catalogText}`;

    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic();

    const msg = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1000,
      system: `You are a PostgreSQL expert. Given a natural language question about the user's datasets, generate a single read-only SQL query.
${schemaContext}

Rules:
- Default to the current table "${datasetName}" unless the question clearly involves another listed table.
- You MAY use the full SELECT spectrum: specific columns, aliases, WHERE filters, aggregates with GROUP BY, HAVING, ORDER BY, DISTINCT.
- You MAY JOIN across the tables listed above (INNER/LEFT/RIGHT/FULL/CROSS). When you join, qualify every column with its table, e.g. "table"."column".
- Reference table and column names EXACTLY as listed, always double-quoted (names may contain spaces or punctuation). Do not invent tables or columns.
- Only SELECT / WITH statements. Always include a LIMIT (default 100, max 100).
Respond with ONLY a JSON object: { "sql": "...", "explanation": "...", "confidence": "high"|"medium"|"low" }
Do not include markdown code fences. Return raw JSON only.`,
      messages: [{ role: 'user', content: question }],
    });

    const text = msg.content[0].type === 'text' ? msg.content[0].text : '';
    const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(clean);
    return NextResponse.json({
      sql: parsed.sql,
      explanation: parsed.explanation || '',
      confidence: parsed.confidence || 'medium',
    });
  } catch (err: any) {
    return NextResponse.json({ error: `AI generation failed: ${err.message}` }, { status: 500 });
  }
}
