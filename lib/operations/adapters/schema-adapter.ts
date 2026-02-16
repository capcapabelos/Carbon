// ============================================================================
// lib/operations/adapters/schema-adapter.ts — Column Mapping Layer v1.0
// ============================================================================
// Bridges the gap between the new Operations system (which uses generic
// column names) and your existing Supabase schema (which has specific names).
//
// Use this adapter in mutations until you align the schemas.
//
// YOUR SCHEMA                    →  MUTATIONS EXPECT
// ─────────────────────────────────────────────────────
// object_properties.property_name  →  key
// object_properties.property_value →  value
// object_links.relationship        →  label
// object_links.strength            →  confidence
// graph_events.target_id           →  object_id
// graph_events.payload             →  data
// object_tags (no user_id)         →  user_id
// objects.is_current               →  (use deleted_at IS NULL)
// ============================================================================

/**
 * Maps mutation column names to your actual DB column names.
 */
export const COLUMN_MAP = {
  // object_properties
  properties: {
    key: 'property_name',
    value: 'property_value',
    source: 'source',           // may not exist yet
    updated_at: 'updated_at',   // may not exist yet
  },

  // object_links
  links: {
    label: 'relationship',
    confidence: 'strength',
    metadata: 'metadata',
    link_type_id: 'link_type_id',
  },

  // graph_events
  events: {
    object_id: 'target_id',
    data: 'payload',
    event_type: 'event_type',
    user_id: 'user_id',
  },

  // objects — new columns to add
  objects: {
    deleted_at: 'deleted_at',     // ADD this column
    deleted_by: 'deleted_by',     // ADD this column
    created_by: 'created_by',     // ADD this column
    last_modified_by: 'last_modified_by', // ADD this column
    last_modified_at: 'last_modified_at', // ADD this column
  },
} as const;

/**
 * Helper: Insert a property using your actual column names.
 */
export async function insertProperty(
  db: any,
  params: {
    id: string;
    object_id: string;
    user_id: string;
    key: string;
    value: string;
    source?: string;
  }
) {
  if (db.from) {
    return db.from('object_properties').insert({
      id: params.id,
      object_id: params.object_id,
      property_name: params.key,        // ← mapped
      property_value: params.value,     // ← mapped
      confidence: 1.0,
      is_current: true,
    });
  } else {
    return db.query(
      `INSERT INTO object_properties (id, object_id, property_name, property_value, confidence, is_current)
       VALUES ($1, $2, $3, $4, 1.0, true)`,
      [params.id, params.object_id, params.key, params.value]
    );
  }
}

/**
 * Helper: Update a property using your actual column names.
 */
export async function updateProperty(
  db: any,
  propId: string,
  value: string,
) {
  if (db.from) {
    return db.from('object_properties')
      .update({ property_value: value })
      .eq('id', propId);
  } else {
    return db.query(
      `UPDATE object_properties SET property_value = $2 WHERE id = $1`,
      [propId, value]
    );
  }
}

/**
 * Helper: Find a property by object_id and key.
 */
export async function findProperty(
  db: any,
  objectId: string,
  key: string,
): Promise<any | null> {
  if (db.from) {
    const { data } = await db.from('object_properties')
      .select('id, property_value')
      .eq('object_id', objectId)
      .eq('property_name', key)
      .limit(1);
    if (data && data.length > 0) {
      return { id: data[0].id, value: data[0].property_value };
    }
    return null;
  } else {
    const res = await db.query(
      `SELECT id, property_value as value FROM object_properties
       WHERE object_id = $1 AND property_name = $2 LIMIT 1`,
      [objectId, key]
    );
    return res.rows.length > 0 ? res.rows[0] : null;
  }
}

/**
 * Helper: Insert a link using your actual column names.
 */
export async function insertLink(
  db: any,
  params: {
    id: string;
    user_id: string;
    source_object_id: string;
    target_object_id: string;
    label?: string;
    confidence?: number;
  }
) {
  if (db.from) {
    return db.from('object_links').insert({
      id: params.id,
      user_id: params.user_id,
      source_object_id: params.source_object_id,
      target_object_id: params.target_object_id,
      relationship: params.label || 'related_to',  // ← mapped
      strength: params.confidence ?? 1.0,           // ← mapped
      is_current: true,
    });
  } else {
    return db.query(
      `INSERT INTO object_links (id, user_id, source_object_id, target_object_id, relationship, strength, is_current)
       VALUES ($1, $2, $3, $4, $5, $6, true)`,
      [params.id, params.user_id, params.source_object_id, params.target_object_id,
       params.label || 'related_to', params.confidence ?? 1.0]
    );
  }
}

/**
 * Helper: Insert a graph event using your actual column names.
 */
export async function insertGraphEvent(
  db: any,
  params: {
    id: string;
    user_id: string;
    event_type: string;
    object_id: string;
    data: Record<string, unknown>;
  }
) {
  if (db.from) {
    return db.from('graph_events').insert({
      id: params.id,
      user_id: params.user_id,
      event_type: params.event_type,
      target_id: params.object_id,        // ← mapped
      target_table: 'objects',
      payload: params.data,               // ← mapped
      affects_objects: [params.object_id],
      processed: false,
    });
  } else {
    return db.query(
      `INSERT INTO graph_events (id, user_id, event_type, target_id, target_table, payload, affects_objects, processed)
       VALUES ($1, $2, $3, $4, 'objects', $5, ARRAY[$4], false)`,
      [params.id, params.user_id, params.event_type, params.object_id,
       JSON.stringify(params.data)]
    );
  }
}

/**
 * Helper: Insert a new object with is_current flag.
 */
export async function insertObject(
  db: any,
  params: {
    id: string;
    user_id: string;
    name: string;
    type_id: string;
    confidence?: number;
    description?: string;
    metadata?: Record<string, unknown>;
    created_by?: string;
  }
) {
  if (db.from) {
    return db.from('objects').insert({
      id: params.id,
      user_id: params.user_id,
      name: params.name,
      type_id: params.type_id,
      confidence: params.confidence ?? 1.0,
      description: params.description || null,
      metadata: params.metadata || {},
      is_current: true,
      created_by: params.created_by || 'user',
    });
  } else {
    return db.query(
      `INSERT INTO objects (id, user_id, name, type_id, confidence, description, metadata, is_current, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)`,
      [params.id, params.user_id, params.name, params.type_id,
       params.confidence ?? 1.0, params.description || null,
       JSON.stringify(params.metadata || {}), params.created_by || 'user']
    );
  }
}