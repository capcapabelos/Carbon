// components/dashboard/map/graph/three/templates/TemplateRegistry.ts
// 3D Template Registry — Maps ontology interfaces → visualization templates
// The scalability engine: any ontology auto-selects the best 3D visualization
// v1.0 — Step 6 Part 1

// ============================================================================
// TEMPLATE DESCRIPTOR — metadata about each template
// ============================================================================

export interface TemplateDescriptor {
  id: string;
  name: string;
  description: string;
  category: 'spatial' | 'relational' | 'temporal' | 'domain' | 'hybrid';

  // ── What this template needs ──
  requiredInterfaces: string[];      // ALL of these must be present on entities
  optionalInterfaces: string[];      // bonus features if present
  preferredEntityTypes: string[];    // type IDs this template is best for
  minEntities: number;               // minimum entities needed to be useful
  maxEntities: number;               // performance ceiling

  // ── Scoring weights for AI selector ──
  interfaceWeight: number;           // how important interface match is (0-1)
  typeWeight: number;                // how important type match is (0-1)
  densityPreference: 'sparse' | 'medium' | 'dense' | 'any';

  // ── Template capabilities ──
  supports3D: boolean;
  supportsAnimation: boolean;
  supportsInteraction: boolean;
  supportsRealtime: boolean;

  // ── Display ──
  icon: string;
  previewColor: string;
}

// ============================================================================
// ENTITY DATA — normalized entity format passed to templates
// ============================================================================

export interface TemplateEntity {
  id: string;
  name: string;
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  confidence: number;
  connectionCount: number;
  properties: Record<string, any>;
  interfaces: string[];
  tags: string[];

  // Derived from interfaces
  location?: { lat: number; lng: number; altitude?: number };
  temporal?: { start: string; end?: string; duration?: number };
  price?: { amount: number; currency: string };
  contact?: { email?: string; phone?: string };

  // Trail/movement data
  trail?: Array<{ lat: number; lng: number; timestamp: number }>;
}

export interface TemplateConnection {
  id: string;
  sourceId: string;
  targetId: string;
  relationship: string;
  strength: number;
  color: string;
}

// ============================================================================
// TEMPLATE PROPS — what every template receives
// ============================================================================

export interface TemplateProps {
  entities: TemplateEntity[];
  connections: TemplateConnection[];
  darkMode: boolean;
  selectedEntityId: string | null;
  onSelectEntity: (id: string) => void;

  // Template-specific parameters (from AI selector)
  params: Record<string, any>;

  // Performance hints
  qualityLevel: 'low' | 'medium' | 'high';
}

// ============================================================================
// TEMPLATE REGISTRY
// ============================================================================

const TEMPLATES: TemplateDescriptor[] = [
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // SPATIAL TEMPLATES
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'globe',
    name: 'Globe',
    description: 'Interactive 3D globe with entities positioned by coordinates. Ideal for logistics, distribution, wildlife tracking, international operations.',
    category: 'spatial',
    requiredInterfaces: ['locatable'],
    optionalInterfaces: ['temporal'],
    preferredEntityTypes: ['location', 'branch', 'warehouse', 'office', 'store', 'animal', 'vehicle', 'shipment', 'sensor'],
    minEntities: 2,
    maxEntities: 5000,
    interfaceWeight: 0.9,
    typeWeight: 0.3,
    densityPreference: 'any',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '🌍',
    previewColor: '#26A69A',
  },
  {
    id: 'heatmap3d',
    name: '3D Heatmap',
    description: 'Geographic heatmap with elevation representing density or value. Perfect for market analysis, customer distribution, risk mapping.',
    category: 'spatial',
    requiredInterfaces: ['locatable'],
    optionalInterfaces: ['priceable'],
    preferredEntityTypes: ['customer', 'lead', 'sale', 'incident', 'complaint', 'property'],
    minEntities: 10,
    maxEntities: 50000,
    interfaceWeight: 0.8,
    typeWeight: 0.4,
    densityPreference: 'dense',
    supports3D: true,
    supportsAnimation: false,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '🗺',
    previewColor: '#ef5350',
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RELATIONAL TEMPLATES
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'network',
    name: 'Network Topology',
    description: '3D force-directed network showing relationships as a spatial web. Great for infrastructure, IT systems, communication networks, dependency mapping.',
    category: 'relational',
    requiredInterfaces: [],
    optionalInterfaces: ['contactable'],
    preferredEntityTypes: ['server', 'device', 'node', 'endpoint', 'api', 'service', 'component', 'module'],
    minEntities: 3,
    maxEntities: 2000,
    interfaceWeight: 0.2,
    typeWeight: 0.7,
    densityPreference: 'medium',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '🕸',
    previewColor: '#4FC3F7',
  },
  {
    id: 'orgchart',
    name: 'Org Chart 3D',
    description: 'Hierarchical 3D tree showing organizational structure, reporting lines, team composition. Ideal for HR, corporate structure, project organization.',
    category: 'relational',
    requiredInterfaces: [],
    optionalInterfaces: ['contactable'],
    preferredEntityTypes: ['person', 'employee', 'team', 'department', 'role', 'manager', 'director', 'executive'],
    minEntities: 3,
    maxEntities: 500,
    interfaceWeight: 0.1,
    typeWeight: 0.8,
    densityPreference: 'sparse',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: false,
    icon: '🏢',
    previewColor: '#5C6BC0',
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TEMPORAL TEMPLATES
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'timeline3d',
    name: 'Timeline Spatial',
    description: '3D timeline where time flows along Z-axis and entities are positioned in XY space. Shows evolution over time with depth perspective.',
    category: 'temporal',
    requiredInterfaces: ['temporal'],
    optionalInterfaces: ['locatable', 'priceable'],
    preferredEntityTypes: ['event', 'meeting', 'milestone', 'release', 'campaign', 'phase', 'sprint', 'task'],
    minEntities: 5,
    maxEntities: 1000,
    interfaceWeight: 0.9,
    typeWeight: 0.3,
    densityPreference: 'any',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '⏱',
    previewColor: '#EC407A',
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // DOMAIN TEMPLATES
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'supplychain',
    name: 'Supply Chain',
    description: 'Multi-tier flow from suppliers through processing to customers. Shows bottlenecks, flow rates, inventory levels across the chain.',
    category: 'domain',
    requiredInterfaces: [],
    optionalInterfaces: ['locatable', 'priceable'],
    preferredEntityTypes: ['supplier', 'vendor', 'manufacturer', 'warehouse', 'distributor', 'retailer', 'product', 'material', 'inventory', 'order', 'shipment'],
    minEntities: 4,
    maxEntities: 1000,
    interfaceWeight: 0.3,
    typeWeight: 0.8,
    densityPreference: 'medium',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '📦',
    previewColor: '#8D6E63',
  },
  {
    id: 'dataflow',
    name: 'Data Flow',
    description: 'Animated data pipeline showing how information moves through systems. APIs, databases, services connected with flowing particles.',
    category: 'domain',
    requiredInterfaces: [],
    optionalInterfaces: [],
    preferredEntityTypes: ['api', 'database', 'service', 'pipeline', 'queue', 'stream', 'integration', 'webhook', 'endpoint', 'connector', 'metric'],
    minEntities: 3,
    maxEntities: 500,
    interfaceWeight: 0.1,
    typeWeight: 0.9,
    densityPreference: 'medium',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '🔄',
    previewColor: '#00BCD4',
  },
  {
    id: 'floorplan',
    name: 'Floor Plan',
    description: 'Top-down spatial layout showing physical space: office floors, retail stores, factory lines. Entities positioned within defined boundaries.',
    category: 'domain',
    requiredInterfaces: ['locatable'],
    optionalInterfaces: ['contactable'],
    preferredEntityTypes: ['room', 'floor', 'building', 'desk', 'zone', 'station', 'machine', 'equipment', 'area', 'bay'],
    minEntities: 5,
    maxEntities: 500,
    interfaceWeight: 0.6,
    typeWeight: 0.7,
    densityPreference: 'sparse',
    supports3D: true,
    supportsAnimation: false,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '🏗',
    previewColor: '#78909C',
  },

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // HYBRID / GENERIC FALLBACK
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  {
    id: 'constellation',
    name: 'Constellation',
    description: 'Generic 3D force-directed graph — the universal fallback. Works for any ontology. Entities float in 3D space connected by relationship lines.',
    category: 'hybrid',
    requiredInterfaces: [],
    optionalInterfaces: ['locatable', 'temporal', 'priceable', 'contactable'],
    preferredEntityTypes: [],    // matches everything
    minEntities: 1,
    maxEntities: 3000,
    interfaceWeight: 0.1,
    typeWeight: 0.1,
    densityPreference: 'any',
    supports3D: true,
    supportsAnimation: true,
    supportsInteraction: true,
    supportsRealtime: true,
    icon: '✦',
    previewColor: '#9575CD',
  },
];

// ============================================================================
// REGISTRY API
// ============================================================================

export function getAllTemplates(): TemplateDescriptor[] {
  return TEMPLATES;
}

export function getTemplate(id: string): TemplateDescriptor | undefined {
  return TEMPLATES.find(t => t.id === id);
}

export function getTemplatesByCategory(category: TemplateDescriptor['category']): TemplateDescriptor[] {
  return TEMPLATES.filter(t => t.category === category);
}