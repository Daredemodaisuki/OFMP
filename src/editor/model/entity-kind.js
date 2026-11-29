import { relationTypeOf } from './relation-catalog.js';
import { isSmartEntity } from '../../smart-roads/model/smart-entity.js';

// Presentation kinds for map objects and relations. Everything here is derived
// from authoritative data (geometry, smart flags, relation tags); nothing is
// persisted. UI code must ask this module instead of re-implementing pill rules.

export const RELATION_KIND_LABELS = Object.freeze({
  multipolygon: '复合面',
  boundary: '边界',
  route: '线路',
  route_master: '线路总表',
  restriction: '转向限制',
  public_transport: '站点组',
  associatedStreet: '地址关联',
  'administrative-boundary': '行政边界',
});

export const RELATION_KIND_COLORS = Object.freeze({
  multipolygon: '#3b7dd8',
  boundary: '#8a5a8f',
  'administrative-boundary': '#8a5a8f',
  route: '#d9480f',
  restriction: '#c92a2a',
});

export const GEOMETRY_KINDS = Object.freeze({
  point: Object.freeze({ key: 'point', label: '点', color: '#e8590c' }),
  line: Object.freeze({ key: 'line', label: '线', color: '#1c7ed6' }),
  polygon: Object.freeze({ key: 'polygon', label: '面', color: '#7048e8' }),
});

export const SMART_KIND = Object.freeze({ key: 'smart-relation', label: '智能关系', color: '#0ca678' });

export const relationTypeLabel = (type) => RELATION_KIND_LABELS[type] || type || '关系';
export const relationTypeColor = (type) => RELATION_KIND_COLORS[type] || '#6b7280';

/** Kind of a relation, keyed by its OSM type tag. */
export function relationKind(type) {
  return { key: type || 'relation', label: relationTypeLabel(type), color: relationTypeColor(type) };
}

/** Kind of a map feature. Smart entities are relationships; parts stay geometric. */
export const geometryKind = (geometry) => GEOMETRY_KINDS[geometry] || GEOMETRY_KINDS.line;

export function featureKind(feature) {
  if (isSmartEntity(feature)) return SMART_KIND;
  return geometryKind(feature?.geometry);
}

/**
 * Unified resolver for anything the inspector can label: features keep their
 * geometry/smart identity, relation records use their type tag.
 */
export function entityKind(entity) {
  if (!entity) return null;
  return entity.geometry ? featureKind(entity) : relationKind(relationTypeOf(entity));
}
