// ═══════════════════════════════════════════════════════════════════
// Shared propertyIcon — single source of truth for PROPERTY-cell icons
// across the action type wizard + detail view.
//
// Visual contract (mirrors the model manager exactly):
//   · Primary key → BP `key` icon, gold #c9a227, tooltip "Primary key"
//   · Title       → BP `bookmark` icon, blue #2d72d2, tooltip "Title"
//   · Data type   → BP data-type icon, neutral grey, tooltip = formatted
//                   type name (e.g. "Text", "Number", "Date").
//
// Built on top of PropertyRoleBadges (PkBadge/TitleBadge/RoleTooltip)
// so any tweak to the canonical visuals propagates here automatically.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import {
  renderIconByName,
  renderDataTypeIcon,
} from '../../objecttype/IconColorPicker';
import {
  PkBadge,
  TitleBadge,
  RoleTooltip,
  formatTypeLabel,
} from '../../objecttype/PropertyRoleBadges';

interface PropertyLike {
  isPrimaryKey: boolean;
  isTitle: boolean;
  dataType: string;
}

/**
 * Render the canonical icon for a property cell, accounting for role
 * (PK / Title) and data type. The role badges carry their own tooltips;
 * the data-type icon is wrapped so the user always knows what they're
 * looking at on hover.
 */
export function propertyRoleIcon(
  prop: PropertyLike,
  size = 14,
): React.ReactNode {
  if (prop.isPrimaryKey) return <PkBadge size={size} />;
  if (prop.isTitle)      return <TitleBadge size={size} />;

  const icon =
    renderDataTypeIcon(prop.dataType, size) ||
    renderIconByName('citation', size, 'var(--ws-text-tertiary, #8b949e)');

  return <RoleTooltip label={formatTypeLabel(prop.dataType)}>{icon}</RoleTooltip>;
}

/** Convenience overload using positional args (matches legacy call sites). */
export function propertyRoleIconFromFlags(
  isPrimaryKey: boolean,
  isTitle: boolean,
  dataType: string,
  size = 14,
): React.ReactNode {
  return propertyRoleIcon({ isPrimaryKey, isTitle, dataType }, size);
}
