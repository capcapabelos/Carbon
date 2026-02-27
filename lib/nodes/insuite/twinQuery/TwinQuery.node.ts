// lib/nodes/insuite/twinQuery/TwinQuery.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const twinQueryNode: INodeTypeDescription = {
  displayName: 'Twin Query',
  name: 'twinQuery',
  icon: 'file:twinQuery.svg',
  group: ['transform'],
  version: [1],
  subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
  description: 'Read from your digital twin — query types, objects, anomalies, segments, and relationships',
  defaults: { name: 'Twin Query' },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Object Type', value: 'objectType', description: 'Query ObjectTypes and their metadata' },
        { name: 'Object', value: 'object', description: 'Query individual objects within a type' },
        { name: 'Anomaly', value: 'anomaly', description: 'Query detected anomalies' },
        { name: 'Segment', value: 'segment', description: 'Query population segments' },
        { name: 'Relationship', value: 'relationship', description: 'Query connections between types' },
        { name: 'Pulse', value: 'pulse', description: 'Query canvas pulse history and drift data' },
        { name: 'Scope', value: 'scope', description: 'Query current canvas scope contents' },
      ],
      default: 'objectType',
    },
    // ObjectType operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['objectType'] } },
      options: [
        { name: 'Get', value: 'get', description: 'Get a single ObjectType by name', action: 'Get an ObjectType' },
        { name: 'Get Many', value: 'getAll', description: 'Get all ObjectTypes in scope', action: 'Get many ObjectTypes' },
        { name: 'Get Health', value: 'getHealth', description: 'Get health metrics for a type', action: 'Get health of a type' },
        { name: 'Get Schema', value: 'getSchema', description: 'Get property schema for a type', action: 'Get schema of a type' },
      ],
      default: 'getAll',
    },
    // Object operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['object'] } },
      options: [
        { name: 'Get', value: 'get', description: 'Get a single object by ID', action: 'Get an object' },
        { name: 'Get Many', value: 'getAll', description: 'Get objects with filters', action: 'Get many objects' },
        { name: 'Count', value: 'count', description: 'Count objects matching criteria', action: 'Count objects' },
        { name: 'Search', value: 'search', description: 'Full-text search across objects', action: 'Search objects' },
      ],
      default: 'getAll',
    },
    // Anomaly operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['anomaly'] } },
      options: [
        { name: 'Get Active', value: 'getActive', description: 'Get all active anomalies', action: 'Get active anomalies' },
        { name: 'Get by Type', value: 'getByType', description: 'Get anomalies for a specific type', action: 'Get anomalies by type' },
        { name: 'Get by Severity', value: 'getBySeverity', description: 'Get anomalies above severity threshold', action: 'Get anomalies by severity' },
      ],
      default: 'getActive',
    },
    // Segment operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['segment'] } },
      options: [
        { name: 'Get Many', value: 'getAll', description: 'Get segments for a type', action: 'Get segments' },
        { name: 'Get Distribution', value: 'getDistribution', description: 'Get segment size distribution', action: 'Get segment distribution' },
      ],
      default: 'getAll',
    },
    // Relationship operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['relationship'] } },
      options: [
        { name: 'Get Connections', value: 'getConnections', description: 'Get all connections for a type', action: 'Get connections' },
        { name: 'Get Dependencies', value: 'getDeps', description: 'Get dependency chain', action: 'Get dependencies' },
        { name: 'Get Topology', value: 'getTopology', description: 'Get full relationship topology', action: 'Get topology' },
      ],
      default: 'getConnections',
    },
    // Pulse operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['pulse'] } },
      options: [
        { name: 'Get Current', value: 'getCurrent', description: 'Get the latest pulse snapshot', action: 'Get current pulse' },
        { name: 'Get History', value: 'getHistory', description: 'Get pulse history over time', action: 'Get pulse history' },
        { name: 'Get Drift Events', value: 'getDrift', description: 'Get recent drift events', action: 'Get drift events' },
      ],
      default: 'getCurrent',
    },
    // Scope operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: { show: { resource: ['scope'] } },
      options: [
        { name: 'Get Full Scope', value: 'getFull', description: 'Get everything in current canvas scope', action: 'Get full scope' },
        { name: 'Get Summary', value: 'getSummary', description: 'Get scope summary (counts, health)', action: 'Get scope summary' },
      ],
      default: 'getFull',
    },
    // Common params
    { displayName: 'Type Name', name: 'typeName', type: 'string', default: '',
      displayOptions: { show: { resource: ['objectType', 'object', 'anomaly', 'segment', 'relationship'] } },
      description: 'ObjectType name to query', placeholder: 'e.g. Individual_Bird' },
    { displayName: 'Object ID', name: 'objectId', type: 'string', default: '',
      displayOptions: { show: { resource: ['object'], operation: ['get'] } } },
    { displayName: 'Min Severity', name: 'minSeverity', type: 'options',
      displayOptions: { show: { resource: ['anomaly'], operation: ['getBySeverity'] } },
      options: [
        { name: 'Low', value: 'low' }, { name: 'Medium', value: 'medium' },
        { name: 'High', value: 'high' }, { name: 'Critical', value: 'critical' },
      ], default: 'medium' },
    { displayName: 'Limit', name: 'limit', type: 'number', default: 50,
      displayOptions: { show: { operation: ['getAll', 'getActive', 'getByType', 'getBySeverity', 'search', 'getHistory'] } } },
    { displayName: 'Search Query', name: 'searchQuery', type: 'string', default: '',
      displayOptions: { show: { operation: ['search'] } }, placeholder: 'Search across object fields' },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: { 'Core Nodes': ['Digital Twin'] },
    alias: ['twin', 'query', 'read', 'scope', 'health', 'anomaly', 'graph', 'neo4j'],
  },
};