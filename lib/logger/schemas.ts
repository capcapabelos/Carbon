/**
 * JSON Schemas for structured output enforcement.
 *
 * These schemas are passed to Together AI's response_format.json_schema
 * to guarantee valid JSON output at the decoding level — no more
 * fallback parsing needed.
 *
 * When using Claude (which doesn't support json_schema natively),
 * these are included in the system prompt as documentation.
 */
 
/**
 * Schema for entity extraction output.
 * Used by entity-extraction-worker when taskType = 'entity_extraction'.
 */
export const ENTITY_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    objectTypes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tempId: { type: 'string' },
          name: { type: 'string' },
          pluralName: { type: 'string' },
          description: { type: 'string' },
          color: { type: 'string' },
          datasetId: { type: 'string' },
          datasetName: { type: 'string' },
          sourceService: { type: 'string' },
          sourceId: { type: 'string' },
          primaryKeyColumn: { type: 'string' },
          titleColumn: { type: 'string' },
          properties: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                columnName: { type: 'string' },
                displayName: { type: 'string' },
                dataType: { type: 'string' },
                rawType: { type: 'string' },
                role: { type: ['string', 'null'] },
                enabled: { type: 'boolean' },
                searchable: { type: 'boolean' },
              },
              required: ['columnName', 'displayName', 'dataType'],
            },
          },
          instances: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                properties: { type: 'object' },
              },
              required: ['name'],
            },
          },
        },
        required: ['name', 'properties'],
      },
    },
    linkTypes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          displayName: { type: 'string' },
          description: { type: 'string' },
          sourceTypeName: { type: 'string' },
          targetTypeName: { type: 'string' },
          cardinality: { type: 'string' },
        },
        required: ['name', 'sourceTypeName', 'targetTypeName'],
      },
    },
  },
  required: ['objectTypes', 'linkTypes'],
} as const;
 
/**
 * Schema for object population output.
 * Used by object-population-worker when taskType = 'object_population'.
 */
export const OBJECT_POPULATION_SCHEMA = {
  type: 'object',
  properties: {
    objects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          properties: { type: 'object' },
          merge: { type: 'boolean' },
          confidence: { type: 'number' },
          sourceExcerpt: { type: 'string' },
        },
        required: ['name', 'properties', 'confidence'],
      },
    },
    links: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sourceName: { type: 'string' },
          targetName: { type: 'string' },
          targetType: { type: 'string' },
          linkTypeName: { type: 'string' },
          relationship: { type: 'string' },
          confidence: { type: 'number' },
          sourceContext: { type: 'string' },
        },
        required: ['sourceName', 'targetName', 'confidence'],
      },
    },
  },
  required: ['objects', 'links'],
} as const;
 
/**
 * Schema for property enrichment output.
 * Used by object-population-worker when taskType = 'enrichment'.
 */
export const ENRICHMENT_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      properties: { type: 'object' },
    },
    required: ['id', 'properties'],
  },
} as const;