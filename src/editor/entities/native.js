import { isTextFeature } from '../model/catalog.js';
import { osmRef, parseRef } from './ref.js';

const assemblyRecord = (feature, features) => ({
  id: feature.id,
  kind: 'roadAssembly',
  axis: { nodes: [...(feature.nodes || [])] },
  members: features
    .filter((part) => part.extensions?.smartPart?.parent === feature.id)
    .map((part) => ({
      role: part.extensions.smartPart.role || 'member',
      ref: part.geometry === 'point'
        ? osmRef('node', part.nodes[0])
        : osmRef('way', part.id),
      refKind: part.geometry === 'point' ? 'node' : 'way',
      id: part.id,
    })),
  parameters: structuredClone(feature.extensions.smartRoad),
  generator: feature.extensions?.smartFill ? structuredClone(feature.extensions.smartFill) : null,
  exportPolicy: 'flatten',
});

const textRecord = (feature) => ({
  id: feature.id,
  kind: 'text',
  anchor: feature.nodes?.[0] ? osmRef('node', feature.nodes[0]) : null,
  text: feature.name || feature.tags?.name || '',
  exportPolicy: feature.extensions?.exportPolicy || 'convertWithTags',
});

const guideRecord = (guide, scope, index) => {
  const id = guide?.id || `guide-${scope}-${index}`;
  return {
    id,
    kind: 'guide',
    scope,
    geometry: structuredClone(guide),
    exportPolicy: guide?.exportPolicy || 'skip',
  };
};

/**
 * Read-only view of OFMP-native entities. These records are never written to
 * .osm directly; their members/exportPolicy decide what is flattened.
 *
 * Point features are not native entities: one point feature is one tagged OSM
 * node, so it belongs to entities.osm.nodes with a 1:1 relationship.
 */
export function nativeEntities(project) {
  const assemblies = {};
  const texts = {};
  const guides = {};

  const features = project?.features || [];
  for (const feature of features) {
    if (feature.extensions?.smartRoad?.enabled)
      assemblies[feature.id] = assemblyRecord(feature, features);
    if (isTextFeature(feature)) texts[feature.id] = textRecord(feature);
  }

  const guideGroups = project?.extensions?.engineeringGuides || {};
  for (const [scope, list] of Object.entries(guideGroups)) {
    if (!Array.isArray(list)) continue;
    list.forEach((guide, index) => {
      const record = guideRecord(guide, scope, index);
      guides[record.id] = record;
    });
  }

  return { assemblies, texts, guides };
}

/**
 * Single-entity lookup. It reads only the matching source record so it does not
 * clone every assembly or guide. Use createEntityIndex() in loops.
 */
export function nativeEntity(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed || parsed.ns !== 'ofmp') return null;
  const { kind, id } = parsed;

  if (kind === 'assembly') {
    const features = project?.features || [];
    const feature = features.find(
      (item) => item.id === id && item.extensions?.smartRoad?.enabled,
    );
    return feature ? assemblyRecord(feature, features) : null;
  }

  if (kind === 'text') {
    const feature = (project?.features || []).find(
      (item) => item.id === id && isTextFeature(item),
    );
    return feature ? textRecord(feature) : null;
  }

  if (kind === 'guide') {
    for (const [scope, list] of Object.entries(project?.extensions?.engineeringGuides || {})) {
      if (!Array.isArray(list)) continue;
      for (const [index, guide] of list.entries()) {
        const record = guideRecord(guide, scope, index);
        if (record.id === id) return record;
      }
    }
  }

  return null;
}
