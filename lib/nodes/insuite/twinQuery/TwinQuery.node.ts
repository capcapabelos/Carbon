import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const twinQueryNode: INodeTypeDescription = {
  displayName: 'Twin Query',
  name: 'storely-insuite.twinQuery',
  icon: 'fa:project-diagram',
  iconColor: '#EF4444',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  description: 'Query the Digital Twin — run Cypher queries, check health, refresh network',
  defaults: { name: 'Twin Query' },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Cypher Query', value: 'cypherQuery', description: 'Execute a Cypher query against the knowledge graph' },
        { name: 'Refresh Network', value: 'refreshNetwork', description: 'Refresh the digital twin network' },
        { name: 'Scaffold Knowledge', value: 'scaffold', description: 'Generate knowledge documentation' },
        { name: 'Get Status', value: 'getStatus', description: 'Get current network sync status' },
        { name: 'Pull Data', value: 'pullData', description: 'Pull fresh data from connected sources' },
      ],
      default: 'cypherQuery',
    },
    { displayName: 'Cypher Query', name: 'query', type: 'string', default: '', required: true, typeOptions: { rows: 5 }, displayOptions: { show: { operation: ['cypherQuery'] } }, placeholder: 'MATCH (n) RETURN n LIMIT 25', description: 'Cypher query to execute against Neo4j' },
    { displayName: 'Parameters', name: 'queryParams', type: 'json', default: '{}', displayOptions: { show: { operation: ['cypherQuery'] } }, description: 'Query parameters as JSON' },
    { displayName: 'Object Type ID', name: 'objectTypeId', type: 'string', default: '', displayOptions: { show: { operation: ['pullData', 'getStatus'] } } },
    { displayName: 'Project ID', name: 'projectId', type: 'string', default: '', displayOptions: { show: { operation: ['scaffold'] } } },
  ],
  codex: {
    categories: ['StorelyAI', 'In-Suite'],
    alias: ['twin', 'cypher', 'neo4j', 'graph', 'knowledge', 'network'],
  },
};
