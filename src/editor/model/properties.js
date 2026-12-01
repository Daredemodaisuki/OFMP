import { LABEL_DEFAULT_PLACE, LABEL_TYPES } from './catalog.js';
import { isRail } from './catalog.js';
import { syncSmartRoadProperty } from '../../smart-roads/model/member-properties.js';
import { adminLevel, isAdministrativePlace } from './administrative-semantics.js';
import {
  osmTagObject,
  osmTagMap,
  replaceDomainValues,
  read,
  write,
  remove,
  has,
  readView,
} from '../entities/tag-keys.js';
import {
  allPropertyFields,
  categorySemantics,
  propertyFields,
  freeTag,
  hasBuiltInSemantics,
} from './field-schema.js';

// 字段定义已下沉到 field-schema.js；这里继续 re-export，保持现有 import 路径兼容。
export {
  allPropertyFields,
  categorySemantics,
  propertyFields,
  resolveField,
  freeTag,
  isOsmPropertyKey,
} from './field-schema.js';

const tagValue = (value) => (typeof value === 'string' ? value : String(value));
const tagField = (key, defaultValue) => ({ kind: 'tag', key, defaultValue });
const viewField = (key, defaultValue) => ({ kind: 'properties', key, defaultValue });

/**
 * Build the persisted OSM view of a feature record.
 *
 * `tags` is the only authority for OSM semantics. `properties` is a typed view:
 * only fields declared by the current category may add, update or remove a tag.
 * Values left behind by another layer stay in `domainProperties`, so switching
 * layers can never project them back into OSM tags.
 *
 * A field at its default value means "tag omitted", but an existing tag whose
 * value already equals the field value is kept, so imported data is not
 * rewritten by merely opening a file.
 */
export function osmViewOf(record) {
  // Input tags are runtime-shaped. Copy before projecting: this function must
  // never mutate the live feature, and the returned tags must stay file-shaped.
  const runtimeTags = { ...(record.tags || {}) };
  const map = osmTagMap(runtimeTags);
  const domainProperties = {};
  const fixed = categorySemantics(record.category);
  const fields = new Map(propertyFields(record.category).map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(record.properties || {})) {
    const field = fields.get(key);
    // Domain fields and editor-only keys never become OSM tags.
    if (!field || field.kind !== 'tag') {
      if (!(key in fixed)) domainProperties[key] = value;
      continue;
    }
    const sameAsDefault =
      value === field.defaultValue || String(value) === String(field.defaultValue);
    const omitted = value === '' || value == null || sameAsDefault;
    if (!omitted) map.set(key, tagValue(value));
    else {
      if (map.has(key) && String(map.get(key)) !== String(value)) map.delete(key);
      // An explicit clear is authoring state, not a tag, and must survive a
      // reload instead of being replaced by the field default.
      if (!sameAsDefault) domainProperties[key] = value;
    }
  }
  for (const [key, value] of Object.entries(fixed)) map.set(key, tagValue(value));
  const level = Number.isFinite(record.level) ? record.level : 0;
  if (level === 0) map.delete('layer');
  else map.set('layer', String(level));
  if (record.structure === 'bridge' || record.structure === 'elevated') {
    map.set('bridge', 'yes');
    map.delete('tunnel');
  } else if (record.structure === 'tunnel') {
    map.set('tunnel', 'yes');
    map.delete('bridge');
  } else {
    map.delete('bridge');
    map.delete('tunnel');
  }
  return { tags: osmTagObject(runtimeTags), domainProperties };
}

const propertyDefaults = new Map();
const labelTemplates = new Map(LABEL_TYPES.map((item) => [`label_${item.id}`, item]));
const defaultLabelTemplate = LABEL_TYPES.find((item) => item.id === LABEL_DEFAULT_PLACE);
const isBuildingPolygon = (f) =>
  f.geometry === 'polygon' &&
  (f.category === 'building' ||
    f.category?.startsWith('building_') ||
    ['house', 'apartments', 'warehouse'].includes(f.category));

export function ensureProperties(f) {
  f.properties ??= {};
  // Multipolygon member geometry is untyped; do not synthesize editable
  // business defaults on the internal member layer.
  if (f.category === 'relation_part') {
    replaceDomainValues(f.properties, {});
    return f;
  }
  // Each railway path represents one alignment. Legacy road controls and
  // aggregate track counts must not survive as hidden railway properties.
  if (isRail(f.category))
    for (const key of ['oneway', 'driving_side', 'tracks']) remove(f, viewField(key));
  if (isBuildingPolygon(f)) remove(f, viewField('building'));
  let defaults = propertyDefaults.get(f.category);
  if (!defaults) {
    const fixed = categorySemantics(f.category);
    defaults = {
      fixed: Object.entries(fixed),
      fields: allPropertyFields(f.category).filter((field) => !(field.key in fixed)),
    };
    if (hasBuiltInSemantics(f.category)) propertyDefaults.set(f.category, defaults);
  }
  for (const [key, value] of defaults.fixed) {
    const keepView = !(key === 'building' && isBuildingPolygon(f));
    if (keepView && !has(f, tagField(key))) write(f, viewField(key), value);
    else if (keepView || has(f, tagField(key))) write(f, tagField(key), value);
  }
  // Building type is represented by the selected OSM layer. Keep it in tags
  // for import/export, never as an editable property field.
  if (isBuildingPolygon(f)) remove(f, viewField('building'));
  if (isAdministrativePlace(f) && !has(f, viewField('admin_level')))
    write(f, viewField('admin_level'), String(adminLevel(f)));
  for (const field of defaults.fields)
    if (!has(f, viewField(field.key))) write(f, viewField(field.key), read(f, field));
  // Tag fields are the OSM authority. Mirror the effective authored value into
  // tags so a freshly created feature (whose remembered defaults live only in
  // the view) reads back correctly through `read()`. Default-equal imported
  // tags are kept as-is, so opening a file never rewrites them.
  for (const field of defaults.fields) {
    if (field.kind !== 'tag' || !f.tags) continue;
    const value = readView(f, field);
    if (value === '' || value == null || String(value) === String(field.defaultValue)) {
      if (has(f, field) && String(read(f, field)) !== String(value ?? '')) write(f, field, value);
    } else write(f, field, value);
  }
  // Legacy roundabouts stored the free `junction` tag only in the properties
  // view. Promote it once so tag readers (fill snapshot, render) keep working
  // after the move to strict tag access.
  if (f.tags && readView(f, freeTag('junction')) === 'roundabout' && !has(f, tagField('junction')))
    write(f, tagField('junction'), 'roundabout');
  if (f.category.startsWith('label_')) {
    const template = labelTemplates.get(f.category) || defaultLabelTemplate;
    write(f, viewField('place'), template.place || template.id);
    if (!f.label) {
      f.label = { template: template.id };
    }
  }
  return f;
}

export function setProperty(f, key, value, project = null) {
  const field = propertyFields(f.category).find((item) => item.key === key);
  if (!field) throw Error('未知属性');
  if (field.type === 'select' && !field.options.some(([v]) => v === value)) throw Error('属性选项无效');
  if (['number', 'integer'].includes(field.type)) {
    value = value === '' ? null : Number(value);
    if (value !== null && (!Number.isFinite(value) || value < 0)) throw Error('请输入非负有效数值');
    if (value !== null && field.type === 'integer') value = Math.round(value);
  }
  write(f, field, value);
  if (project) syncSmartRoadProperty(project, f, key, field);
}

export function reverseDirection(f) {
  if (f.extensions?.administrativeManualEnds) {
    const { start, end } = f.extensions.administrativeManualEnds;
    f.extensions.administrativeManualEnds = { ...(end ? { start: true } : {}), ...(start ? { end: true } : {}) };
  }
  f.nodes.reverse();
  if (f.style && ('startCap' in f.style || 'endCap' in f.style)) {
    const { startCap = 'round', endCap = 'round' } = f.style;
    f.style.startCap = endCap;
    f.style.endCap = startCap;
  }
  ensureProperties(f);
}

export function rememberCustomAppearance(p, f) {
  if (!['custom_point', 'custom_line', 'custom_polygon', 'custom_text'].includes(f?.category)) return;
  p.defaults ??= {};
  const appearance = { style: f.style || {} };
  for (const key of ['styleRanges', 'display', 'label']) if (f[key] !== undefined) appearance[key] = f[key];
  const prior = p.defaults[f.category] || {};
  if (JSON.stringify(prior.appearance) === JSON.stringify(appearance)) return;
  p.defaults[f.category] = { ...prior, appearance: structuredClone(appearance), style: structuredClone(f.style || {}) };
  return true;
}

export function rememberDefaults(p, f, changedProperty = null) {
  p.defaults ??= {};
  const properties = {};
  for (const field of propertyFields(f.category))
    if (!['ref', 'description'].includes(field.key)) {
      properties[field.key] =
        field.key === 'oneway' && changedProperty !== 'oneway'
          ? (p.defaults[f.category]?.properties?.oneway ?? field.defaultValue)
          : readView(f, field);
    }
  p.defaults[f.category] = {
    ...p.defaults[f.category],
    properties,
    style: structuredClone(f.style || {}),
    level: f.level,
    structure: f.structure,
    appearance: Object.fromEntries(
      ['styleRanges', 'display', 'label']
        .filter((key) => f[key] !== undefined)
        .map((key) => [key, structuredClone(f[key])]),
    ),
    ...(changedProperty === 'oneway' ? { explicitDirection: true } : {}),
    ...(changedProperty === 'startCap' ||
    changedProperty === 'endCap' ||
    changedProperty === 'caps' ||
    (f.geometry === 'line' &&
      ((f.style?.startCap && f.style.startCap !== 'round') || (f.style?.endCap && f.style.endCap !== 'round')))
      ? { explicitCaps: true }
      : {}),
  };
  rememberCustomAppearance(p, f);
}
