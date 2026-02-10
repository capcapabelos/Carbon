// lib/pipeline/index.ts
/**
 * StorelyAI Data Pipeline — Full Stack
 *
 * 9-layer intelligence platform with AI-driven orchestration.
 * The Cortex is the primary entry point for signal processing.
 *
 * @module lib/pipeline
 */

// ─── CORTEX (primary entry point) ──────────────────────────────
export {
  processSignal, processBatch, runDeepAnalysis, getUnprocessedSignals,
  type CortexResult, type CortexPlan, type CortexEvent, type CortexAction, type CapabilityId,
} from './cortex';

// ─── L1: Ingestion ─────────────────────────────────────────────
export { cleanContent, cleanStructuredContent } from './1-ingestion/content-cleaner';
export { normalize, type RawIngestionPayload, type NormalizedSignal } from './1-ingestion/normalizer';
export { getAdapter, type SourceAdapter } from './1-ingestion/adapters';

// ─── L2: Ontology ──────────────────────────────────────────────
export {
  CoreObjectTypes, CoreRelationships,
  getObjectTypes, getProperties, getRelationships,
  getIdentifierProperties, isValidObjectType, isValidRelationship, isValidLink,
  invalidateOntologyCache,
  type ObjectType, type ObjectProperty, type RelationshipType,
} from './2-ontology/schema';
export { getAllIdentifiers, validatePropertyValue, castPropertyValue, resolveFieldName } from './2-ontology/properties';
export { inferRelationship, getValidRelationships, isBidirectional } from './2-ontology/relationships';

// ─── L3: Extraction ────────────────────────────────────────────
export {
  extractEntities,
  type ExtractedEntity, type ExtractedRelationship, type ExtractionResult, type DataSignalInput,
} from './3-extraction/entity-extractor';
export { mapProperties, getIdentifiersFromMapped, type MappedProperty } from './3-extraction/property-mapper';
export { scoreConfidence, scoreBatch } from './3-extraction/confidence-scorer';

// ─── L4: Resolution ────────────────────────────────────────────
export { resolveEntities, type ResolvedEntity, type ResolutionResult } from './4-resolution/resolver';
export { similarity, personNameSimilarity, findBestMatch } from './4-resolution/fuzzy-matcher';
export { mergeProperties, selectCanonicalName, type MergeDecision } from './4-resolution/merge-strategy';
export { getOrCreateCluster, mergeClusters, addAlias, getClusters, type IdentityCluster } from './4-resolution/identity-graph';

// ─── L5: Object Graph ──────────────────────────────────────────
export {
  storeRelationships, recordTimelineEvent, getObjects, getLinks, getNeighbors,
  type GraphObject, type GraphLink,
} from './5-object-graph/object-store';
export { upsertLink, getLinksForObject, getStrongestLinks, type LinkInput, type ObjectLink } from './5-object-graph/relationship-store';
export { recordLineage, recordBatchLineage, getLineage, getSignalImpact, getLayerOutput } from './5-object-graph/lineage-tracker';
export { getDirectNeighbors, findConnectedComponents, getMostConnected, exportGraph } from './5-object-graph/graph-queries';

// ─── L6: Semantic ──────────────────────────────────────────────
export { enrichObject, enrichAll, type EnrichmentResult } from './6-semantic/enricher';
export { categorizeObject, categorizeUncategorized, ALL_CATEGORIES, type SemanticCategory } from './6-semantic/categorizer';
export { autoTag, tagFromSignalBatch, type TagSuggestion } from './6-semantic/tagger';

// ─── L7: Kinetic ───────────────────────────────────────────────
export { detectChanges, detectAllChanges, type DetectedChange, type ChangeDetectionResult } from './7-kinetic/change-detector';
export { buildTimeline, addTimelineEvent, buildMultiObjectTimeline, type TimelineEntry, type ObjectTimeline } from './7-kinetic/timeline-builder';
export { analyzeTrends, findSignificantTrends, type Trend, type TrendAnalysisResult } from './7-kinetic/trend-analyzer';
export { detectAnomalies, type Anomaly, type AnomalyDetectionResult } from './7-kinetic/anomaly-detector';

// ─── L8: Patterns ──────────────────────────────────────────────
export { findCrossSourceCorrelations, findSourceGaps, type CrossSourceCorrelation } from './8-patterns/cross-source-correlator';
export { detectClusters, type ObjectCluster, type ClusterResult } from './8-patterns/cluster-detector';
export { storePattern, storePatternBatch, getActivePatterns, getPatternsForObject, updatePatternStatus, expirePatterns, type PatternInput, type StoredPattern } from './8-patterns/pattern-store';
export { generateInsights, type Insight } from './8-patterns/insight-generator';

// ─── L9: Orchestration ─────────────────────────────────────────
export { recommendActions, type ActionRecommendation, type RecommendationResult } from './9-orchestration/action-recommender';
export { designWorkflow, designAllWorkflows } from './9-orchestration/workflow-designer';
export { canAccess, canExecuteWorkflow, markSensitive, isSensitive, logAudit, getAuditTrail } from './9-orchestration/access-control';