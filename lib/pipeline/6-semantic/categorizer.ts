// lib/pipeline/6-semantic/categorizer.ts
/**
 * L6: Semantic Categorizer
 * 
 * Classifies objects into business-meaningful categories based on
 * their properties, relationships, and signal context.
 * 
 * Categories are orthogonal to ontology types — a "person" can be
 * categorized as "decision_maker", "influencer", "end_user", etc.
 * A "company" can be "customer", "vendor", "competitor", "partner".
 * 
 * Writes to: object_tags with category='semantic_role'
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// CATEGORY DEFINITIONS
// ============================================================================

export interface SemanticCategory {
  id: string;
  label: string;
  description: string;
  applies_to: string[];  // ontology type_ids
}

const PERSON_CATEGORIES: SemanticCategory[] = [
  { id: 'decision_maker', label: 'Decisor', description: 'Has authority to approve actions/purchases', applies_to: ['person'] },
  { id: 'influencer', label: 'Influencer', description: 'Influences decisions without final authority', applies_to: ['person'] },
  { id: 'end_user', label: 'Usuario final', description: 'Uses the product/service directly', applies_to: ['person'] },
  { id: 'technical_contact', label: 'Contacto técnico', description: 'Handles technical aspects', applies_to: ['person'] },
  { id: 'champion', label: 'Champion', description: 'Actively advocates internally', applies_to: ['person'] },
];

const COMPANY_CATEGORIES: SemanticCategory[] = [
  { id: 'customer', label: 'Cliente', description: 'Has completed transactions', applies_to: ['company'] },
  { id: 'prospect', label: 'Prospecto', description: 'Potential customer, no transactions yet', applies_to: ['company'] },
  { id: 'vendor', label: 'Proveedor', description: 'Provides goods/services to us', applies_to: ['company'] },
  { id: 'partner', label: 'Partner', description: 'Strategic partnership', applies_to: ['company'] },
  { id: 'competitor', label: 'Competidor', description: 'Operates in same market', applies_to: ['company'] },
  { id: 'churned', label: 'Churn', description: 'Was customer, no recent activity', applies_to: ['company'] },
];

const PRODUCT_CATEGORIES: SemanticCategory[] = [
  { id: 'bestseller', label: 'Bestseller', description: 'High transaction volume', applies_to: ['product'] },
  { id: 'rising', label: 'En crecimiento', description: 'Increasing mentions/transactions', applies_to: ['product'] },
  { id: 'declining', label: 'En declive', description: 'Decreasing activity', applies_to: ['product'] },
  { id: 'new_product', label: 'Nuevo', description: 'Recently introduced', applies_to: ['product'] },
];

export const ALL_CATEGORIES = [...PERSON_CATEGORIES, ...COMPANY_CATEGORIES, ...PRODUCT_CATEGORIES];

// ============================================================================
// MAIN
// ============================================================================

/**
 * Categorize a single object based on its data.
 * Returns the assigned category IDs.
 */
export async function categorizeObject(
  userId: string,
  objectId: string,
): Promise<string[]> {
  const { data: obj } = await supabaseAdmin
    .from('objects')
    .select('id, type_id, name, first_seen_at, last_seen_at')
    .eq('id', objectId)
    .single();

  if (!obj) return [];

  const { data: links } = await supabaseAdmin
    .from('object_links')
    .select('relationship, strength')
    .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`)
    .eq('user_id', userId);

  const { data: properties } = await supabaseAdmin
    .from('object_properties')
    .select('property_name, property_value')
    .eq('object_id', objectId);

  const { count: timelineCount } = await supabaseAdmin
    .from('object_timeline')
    .select('id', { count: 'exact', head: true })
    .eq('object_id', objectId);

  const categories = inferCategories(obj, links || [], properties || [], timelineCount || 0);

  // Persist as tags
  for (const catId of categories) {
    await supabaseAdmin
      .from('object_tags')
      .upsert({
        object_id: objectId,
        tag: catId,
        category: 'semantic_role',
        confidence: 0.75,
        source: 'system',
      }, { onConflict: 'object_id,tag' });
  }

  return categories;
}

/**
 * Categorize all uncategorized objects.
 */
export async function categorizeUncategorized(
  userId: string,
  limit: number = 50,
): Promise<{ categorized: number; total_categories: number }> {
  // Find objects without semantic_role tags
  const { data: objects } = await supabaseAdmin
    .from('objects')
    .select('id')
    .eq('user_id', userId)
    .limit(limit);

  let categorized = 0;
  let totalCats = 0;

  for (const obj of objects || []) {
    // Check if already has semantic_role tags
    const { count } = await supabaseAdmin
      .from('object_tags')
      .select('id', { count: 'exact', head: true })
      .eq('object_id', obj.id)
      .eq('category', 'semantic_role');

    if ((count || 0) > 0) continue;

    const cats = await categorizeObject(userId, obj.id);
    if (cats.length > 0) {
      categorized++;
      totalCats += cats.length;
    }
  }

  return { categorized, total_categories: totalCats };
}

// ============================================================================
// INFERENCE LOGIC
// ============================================================================

function inferCategories(
  obj: { type_id: string; first_seen_at: string; last_seen_at: string },
  links: Array<{ relationship: string; strength: number }>,
  properties: Array<{ property_name: string; property_value: string }>,
  timelineCount: number,
): string[] {
  const categories: string[] = [];

  if (obj.type_id === 'person') {
    categories.push(...inferPersonCategories(links, properties, timelineCount));
  } else if (obj.type_id === 'company') {
    categories.push(...inferCompanyCategories(obj, links, timelineCount));
  } else if (obj.type_id === 'product') {
    categories.push(...inferProductCategories(obj, links, timelineCount));
  }

  return categories;
}

function inferPersonCategories(
  links: Array<{ relationship: string; strength: number }>,
  properties: Array<{ property_name: string; property_value: string }>,
  timelineCount: number,
): string[] {
  const categories: string[] = [];
  const roleProp = properties.find(p => p.property_name === 'role');
  const role = roleProp?.property_value?.toLowerCase() || '';

  // Role-based hints
  if (/ceo|cto|cfo|vp|director|head|chief|founder/i.test(role)) {
    categories.push('decision_maker');
  } else if (/manager|lead|senior/i.test(role)) {
    categories.push('influencer');
  } else if (/engineer|developer|designer|analyst/i.test(role)) {
    categories.push('technical_contact');
  }

  // Behavior-based: frequent communication = champion
  const contactLinks = links.filter(l => l.relationship === 'contacted');
  const totalContactStrength = contactLinks.reduce((s, l) => s + l.strength, 0);
  if (totalContactStrength >= 5 && timelineCount >= 10) {
    categories.push('champion');
  }

  // Fallback
  if (categories.length === 0) {
    categories.push('end_user');
  }

  return categories;
}

function inferCompanyCategories(
  obj: { first_seen_at: string; last_seen_at: string },
  links: Array<{ relationship: string; strength: number }>,
  timelineCount: number,
): string[] {
  const categories: string[] = [];

  const hasTransactions = links.some(l => l.relationship === 'transacted_with' || l.relationship === 'purchased');
  const daysSinceSeen = (Date.now() - new Date(obj.last_seen_at).getTime()) / (1000 * 60 * 60 * 24);

  if (hasTransactions) {
    if (daysSinceSeen > 60) {
      categories.push('churned');
    } else {
      categories.push('customer');
    }
  } else {
    categories.push('prospect');
  }

  // Multi-contact = potential partner
  const personLinks = links.filter(l => l.relationship === 'works_at');
  if (personLinks.length >= 5) {
    categories.push('partner');
  }

  return categories;
}

function inferProductCategories(
  obj: { first_seen_at: string },
  links: Array<{ relationship: string; strength: number }>,
  timelineCount: number,
): string[] {
  const categories: string[] = [];

  const purchaseLinks = links.filter(l => l.relationship === 'purchased');
  const totalStrength = purchaseLinks.reduce((s, l) => s + l.strength, 0);
  const daysSinceCreated = (Date.now() - new Date(obj.first_seen_at).getTime()) / (1000 * 60 * 60 * 24);

  if (daysSinceCreated < 14) {
    categories.push('new_product');
  }

  if (totalStrength >= 10) {
    categories.push('bestseller');
  } else if (timelineCount >= 5 && daysSinceCreated < 30) {
    categories.push('rising');
  }

  return categories;
}