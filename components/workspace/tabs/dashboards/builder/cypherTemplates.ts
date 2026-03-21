// components/workspace/tabs/dashboards/builder/cypherTemplates.ts
/**
 * Cypher Query Templates for Dashboard Data Tab
 *
 * When a user selects a graph source (object_type, objects, link_type, twin_graph)
 * in the Data tab sidebar, we auto-generate a relevant Cypher query and pre-populate
 * the embedded editor in Cypher mode.
 *
 * These templates mirror the patterns from twin/query/templates/TemplateLibrary.tsx
 * but are adapted for the dashboard context — focused on producing tabular data
 * that widgets can consume (not graph visualization).
 *
 * The queries use the same /api/model/twin endpoint (action: 'query') with
 * user isolation via $userId injection, LIMIT enforcement, and read-only safety.
 */

import type { AttachedSource } from '../data';

// ============================================================================
// MAIN FUNCTION — returns Cypher query + name for any source type
// ============================================================================

export function generateCypherForSource(source: AttachedSource): {
  query: string;
  suggestedName: string;
  language: 'cypher';
} {
  switch (source.type) {

    // ── OBJECT TYPE: instances with properties and connections ──
    case 'object_type': {
      const typeName = source.name || source.displayName;
      return {
        suggestedName: `${typeName}_instances`,
        language: 'cypher',
        query: `// Instances of ${typeName} with connection stats
MATCH (o:Object)-[:INSTANCE_OF]->(t:ObjectType {name: '${typeName}'})
OPTIONAL MATCH (o)-[r:LINKED_TO]-()
WITH o, count(r) AS connections
RETURN o.name AS name,
       o.primaryKey AS id,
       connections,
       COALESCE(o.hubScore, 0) AS hub_score,
       COALESCE(o.pageRank, 0) AS page_rank,
       o.communityLabel AS community
ORDER BY connections DESC
LIMIT 200`,
      };
    }

    // ── OBJECTS: single object with all relationships ──
    case 'objects': {
      const objName = source.name || source.displayName;
      return {
        suggestedName: `${objName}_relationships`,
        language: 'cypher',
        query: `// Relationships of ${objName}
MATCH (o:Object {name: '${objName}'})-[r]-(neighbor)
RETURN o.name AS source,
       type(r) AS relationship,
       CASE
         WHEN neighbor:Object THEN neighbor.name
         WHEN neighbor:ObjectType THEN neighbor.name
         ELSE labels(neighbor)[0] + ': ' + COALESCE(neighbor.name, neighbor.id)
       END AS target,
       labels(neighbor)[0] AS target_type,
       COALESCE(r.confidence, 1.0) AS confidence,
       COALESCE(r.linkTypeName, type(r)) AS link_type
ORDER BY relationship, target
LIMIT 100`,
      };
    }

    // ── LINK TYPE: all edges of this relationship type with endpoints ──
    case 'link_type': {
      const linkName = source.name || source.displayName;
      const sourceName = source.meta?.source_type_name || '?';
      const targetName = source.meta?.target_type_name || '?';
      return {
        suggestedName: `${linkName}_links`,
        language: 'cypher',
        query: `// ${linkName} relationships (${sourceName} → ${targetName})
MATCH (a:Object)-[r:LINKED_TO]->(b:Object)
WHERE r.linkTypeName = '${linkName}'
MATCH (a)-[:INSTANCE_OF]->(ta:ObjectType)
MATCH (b)-[:INSTANCE_OF]->(tb:ObjectType)
RETURN a.name AS source,
       ta.name AS source_type,
       b.name AS target,
       tb.name AS target_type,
       COALESCE(r.confidence, 1.0) AS confidence
ORDER BY a.name
LIMIT 200`,
      };
    }

    // ── TWIN GRAPH: full overview — types, instances, connections ──
    case 'twin_graph': {
      return {
        suggestedName: 'twin_overview',
        language: 'cypher',
        query: `// Twin graph overview — types with instance and connection counts
MATCH (t:ObjectType)
OPTIONAL MATCH (o:Object)-[:INSTANCE_OF]->(t)
WITH t, count(o) AS instances
OPTIONAL MATCH (t)-[r:RELATES_TO]->(t2:ObjectType)
RETURN t.name AS type,
       t.description AS description,
       instances,
       COALESCE(t.healthScore, 0) AS health,
       COALESCE(t.hubScore, 0) AS hub_score,
       t.riskCategory AS risk,
       t.flowRole AS flow_role,
       count(r) AS relationships
ORDER BY instances DESC`,
      };
    }

    // ── FALLBACK: generic node query ──
    default:
      return {
        suggestedName: source.displayName || 'query_result',
        language: 'cypher',
        query: `// Browse all node labels and counts
MATCH (n)
RETURN labels(n)[0] AS label, count(n) AS count
ORDER BY count DESC
LIMIT 25`,
      };
  }
}

// ============================================================================
// ADDITIONAL TEMPLATES — user can pick from these in the editor
// ============================================================================

export interface DashboardCypherTemplate {
  name: string;
  description: string;
  cypher: string;
  category: 'overview' | 'instances' | 'relationships' | 'analytics' | 'health';
}

export const DASHBOARD_CYPHER_TEMPLATES: DashboardCypherTemplate[] = [
  // ── Overview ──
  {
    category: 'overview', name: 'Type overview',
    description: 'All object types with instance counts and health scores',
    cypher: `MATCH (t:ObjectType)\nRETURN t.name AS type, t.description AS description,\n       COALESCE(t.instanceCount, 0) AS instances,\n       COALESCE(t.healthScore, 0) AS health,\n       COALESCE(t.hubScore, 0) AS hub,\n       t.flowRole AS role, t.riskCategory AS risk\nORDER BY instances DESC`,
  },
  {
    category: 'overview', name: 'Twin summary stats',
    description: 'Node and edge counts by label/type',
    cypher: `MATCH (n)\nRETURN labels(n)[0] AS label, count(n) AS count\nORDER BY count DESC`,
  },

  // ── Instances ──
  {
    category: 'instances', name: 'Top connected objects',
    description: 'Most connected objects across all types',
    cypher: `MATCH (o:Object)-[r]-()\nRETURN o.name AS name, count(r) AS degree\nORDER BY degree DESC LIMIT 30`,
  },
  {
    category: 'instances', name: 'Instance count per type',
    description: 'How many real objects per type',
    cypher: `MATCH (o:Object)-[:INSTANCE_OF]->(t:ObjectType)\nRETURN t.name AS type, count(o) AS count\nORDER BY count DESC`,
  },
  {
    category: 'instances', name: 'Orphan objects',
    description: 'Objects with zero connections',
    cypher: `MATCH (o:Object)\nWHERE NOT (o)-[:LINKED_TO]-()\nRETURN o.name AS name, o.objectTypeId AS type_id\nLIMIT 50`,
  },

  // ── Relationships ──
  {
    category: 'relationships', name: 'Cross-type link distribution',
    description: 'Link distribution between object types',
    cypher: `MATCH (a:Object)-[:LINKED_TO]->(b:Object)\nMATCH (a)-[:INSTANCE_OF]->(ta:ObjectType)\nMATCH (b)-[:INSTANCE_OF]->(tb:ObjectType)\nRETURN ta.name AS source, tb.name AS target,\n       count(*) AS links\nORDER BY links DESC`,
  },
  {
    category: 'relationships', name: 'Strongest type attractions',
    description: 'Gravitational pull between types',
    cypher: `MATCH (a:ObjectType)-[r:GRAVITATIONAL_PULL]->(b:ObjectType)\nRETURN a.name AS from_type, b.name AS to_type,\n       r.gravity AS gravity\nORDER BY r.gravity DESC LIMIT 30`,
  },

  // ── Analytics ──
  {
    category: 'analytics', name: 'Community members',
    description: 'Types grouped by community with hub scores',
    cypher: `MATCH (ot:ObjectType)\nWHERE ot.communityLabel IS NOT NULL\nRETURN ot.communityLabel AS community,\n       ot.name AS type,\n       COALESCE(ot.hubScore, 0) AS hub,\n       COALESCE(ot.influenceScore, 0) AS influence\nORDER BY community, influence DESC`,
  },
  {
    category: 'analytics', name: 'Inferred foreign keys',
    description: 'Discovered FK relationships between types',
    cypher: `MATCH (a:ObjectType)-[r:INFERRED_FK]->(b:ObjectType)\nRETURN a.name AS from_type, b.name AS to_type,\n       r.fkProperty AS property, r.confidence AS confidence\nORDER BY r.confidence DESC`,
  },

  // ── Health ──
  {
    category: 'health', name: 'Risk types',
    description: 'Types with critical or warning risk levels',
    cypher: `MATCH (ot:ObjectType)\nWHERE ot.riskCategory IN ['critical', 'warning']\nOPTIONAL MATCH (a:Anomaly {parentTypeId: ot.id})\nRETURN ot.name AS type, ot.riskCategory AS risk,\n       ot.healthScore AS health, count(a) AS anomalies\nORDER BY ot.riskScore DESC`,
  },
  {
    category: 'health', name: 'Anomaly resonance map',
    description: 'How anomalies propagate between types',
    cypher: `MATCH (a:Anomaly)-[r:ANOMALY_RESONANCE]->(target)\nRETURN a.parentTypeName AS source_type,\n       a.anomalyType AS anomaly,\n       a.severity AS severity,\n       r.resonanceType AS resonance,\n       CASE WHEN target:ObjectType THEN target.name\n            ELSE target.parentTypeName END AS target_type\nORDER BY a.severity DESC`,
  },
];