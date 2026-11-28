import { isTextFeature } from '../model/catalog.js';
import { ensureProperties, propertyDisposition } from '../model/properties.js';
import { ofmpRef, osmRef, parseRef } from '../entities/ref.js';
import { emptyRenderEntry, listRefs, removeEntity } from './layered-runtime.js';

const tagValue = (value) => (typeof value === 'string' ? value : String(value));
const tagPresent = (value) => value != null && value !== '' && value !== 'no' && value !== 'false';

const define = (target, key, get, set) => {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get,
    ...(set ? { set } : {}),
  });
};
const hidden = (target, key, value) =>
  Object.defineProperty(target, key, { value, enumerable: false, writable: true, configurable: true });

const ensureRender = (project, ref) => (project.render.entities[ref] ??= emptyRenderEntry());

function bindRender(feature, render) {
  define(feature, 'style', () => render.style, (value) => { render.style = value; });
  define(feature, 'styleRanges', () => render.styleRanges, (value) => { render.styleRanges = value; });
  define(feature, 'label', () => render.label, (value) => { render.label = value; });
  define(feature, 'display', () => render.display, (value) => { render.display = value; });
}

function bindOsmTags(feature, tags) {
  define(feature, 'tags', () => tags, (value) => {
    Object.keys(tags).forEach((key) => delete tags[key]);
    Object.assign(tags, value || {});
  });
  define(feature, 'level', () => {
    const level = Number.parseInt(tags.layer, 10);
    return Number.isFinite(level) ? level : 0;
  }, (value) => {
    if (!Number.isFinite(value) || value === 0) delete tags.layer;
    else tags.layer = String(value);
  });
  define(feature, 'structure', () =>
    tagPresent(tags.tunnel) ? 'tunnel' : tagPresent(tags.bridge) ? 'bridge' : 'ground', (value) => {
    if (value === 'bridge') {
      tags.bridge = 'yes';
      delete tags.tunnel;
    } else if (value === 'tunnel') {
      tags.tunnel = 'yes';
      delete tags.bridge;
    } else {
      delete tags.bridge;
      delete tags.tunnel;
    }
  });
}

function bindWay(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.osm.ways[parsed.id];
  if (!entity) return null;
  entity.nodes ??= [];
  entity.holes ??= [];
  entity.tags ??= {};
  const domain = (project.domain.osmMeta[ref] ??= { geometry: 'line' });
  domain.properties ??= structuredClone(domain.domainProperties || {});
  const feature = {};
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => domain.geometry || 'line', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => entity.nodes, (value) => { entity.nodes = value; });
  define(feature, 'holes', () => entity.holes, (value) => { entity.holes = value; });
  define(feature, 'oid', () => entity.oid ?? null, (value) => { entity.oid = value; });
  define(feature, 'osm', () => entity.osm ?? null, (value) => { entity.osm = value; });
  bindOsmTags(feature, entity.tags);
  define(feature, 'name', () => domain.displayName ?? entity.tags.name ?? '', (value) => { domain.displayName = value; });
  define(feature, 'properties', () => domain.properties, (value) => { domain.properties = value || {}; });
  define(feature, 'spans', () => (domain.spans ??= []), (value) => { domain.spans = value || []; });
  define(feature, 'routeMembers', () => (domain.routeMembers ??= []), (value) => { domain.routeMembers = value || []; });
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function bindPoint(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.osm.nodes[parsed.id];
  if (!entity) return null;
  entity.tags ??= {};
  const domain = (project.domain.osmMeta[ref] ??= { geometry: 'point', point: true });
  domain.featureId ??= parsed.id;
  domain.properties ??= structuredClone(domain.domainProperties || {});
  const nodes = [parsed.id];
  const feature = {};
  define(feature, 'id', () => domain.featureId, (value) => { domain.featureId = value; });
  define(feature, 'geometry', () => 'point');
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => nodes, (value) => {
    const next = value?.[0];
    if (!next || next === nodes[0]) return;
    const oldRef = osmRef('node', nodes[0]);
    const newRef = osmRef('node', next);
    project.domain.osmMeta[newRef] = domain;
    if (project.domain.osmMeta[oldRef] === domain) delete project.domain.osmMeta[oldRef];
    if (project.render.entities[oldRef]) {
      project.render.entities[newRef] = project.render.entities[oldRef];
      delete project.render.entities[oldRef];
    }
    nodes[0] = next;
    feature.__ref = newRef;
  });
  define(feature, 'holes', () => []);
  define(feature, 'oid', () => entity.oid ?? null, (value) => { entity.oid = value; });
  define(feature, 'osm', () => entity.osm ?? null, (value) => { entity.osm = value; });
  bindOsmTags(feature, entity.tags);
  define(feature, 'name', () => domain.displayName ?? entity.tags.name ?? '', (value) => { domain.displayName = value; });
  define(feature, 'properties', () => domain.properties, (value) => { domain.properties = value || {}; });
  define(feature, 'spans', () => [], () => {});
  define(feature, 'routeMembers', () => [], () => {});
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function anchorNode(project, entity) {
  if (!entity.anchor?.startsWith('osm:node:')) return null;
  return entity.anchor.slice('osm:node:'.length);
}

function bindText(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.ofmp.texts[parsed.id];
  if (!entity) return null;
  const domain = (project.domain.ofmpMeta[ref] ??= { geometry: 'point' });
  domain.properties ??= {};
  domain.tags ??= {};
  const nodeId = anchorNode(project, entity);
  const nodes = nodeId ? [nodeId] : [];
  const feature = {};
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => 'point');
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => nodes, (value) => {
    const next = value?.[0] ?? null;
    entity.anchor = next ? osmRef('node', next) : null;
    nodes.splice(0, nodes.length, ...(next ? [next] : []));
  });
  define(feature, 'holes', () => (domain.holes ??= []), (value) => { domain.holes = value || []; });
  define(feature, 'tags', () => domain.tags, (value) => { domain.tags = value || {}; });
  define(feature, 'name', () => domain.displayName ?? entity.text ?? '', (value) => {
    domain.displayName = value;
    entity.text = value;
  });
  define(feature, 'properties', () => domain.properties, (value) => { domain.properties = value || {}; });
  define(feature, 'level', () => domain.level ?? 0, (value) => { domain.level = value; });
  define(feature, 'structure', () => domain.structure ?? 'ground', (value) => { domain.structure = value; });
  define(feature, 'spans', () => [], () => {});
  define(feature, 'routeMembers', () => [], () => {});
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function decorateAssemblyExtensions(extensions, entity) {
  Object.defineProperties(extensions, {
    smartRoad: {
      enumerable: true, configurable: true,
      get: () => entity.parameters,
      set: (value) => { entity.parameters = value; },
    },
    smartFill: {
      enumerable: true, configurable: true,
      get: () => entity.generator,
      set: (value) => { entity.generator = value; },
    },
  });
  return extensions;
}

function bindAssembly(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.ofmp.assemblies[parsed.id];
  if (!entity) return null;
  entity.axis ??= { nodes: [] };
  entity.axis.nodes ??= [];
  const domain = (project.domain.ofmpMeta[ref] ??= { geometry: 'line' });
  domain.properties ??= {};
  domain.tags ??= {};
  const feature = {};
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => domain.geometry || 'line', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => entity.axis.nodes, (value) => { entity.axis.nodes = value; });
  define(feature, 'holes', () => (domain.holes ??= []), (value) => { domain.holes = value || []; });
  define(feature, 'tags', () => domain.tags, (value) => { domain.tags = value || {}; });
  define(feature, 'name', () => domain.displayName ?? domain.tags.name ?? '', (value) => { domain.displayName = value; });
  define(feature, 'properties', () => domain.properties, (value) => { domain.properties = value || {}; });
  define(feature, 'level', () => domain.level ?? 0, (value) => { domain.level = value; });
  define(feature, 'structure', () => domain.structure ?? 'ground', (value) => { domain.structure = value; });
  define(feature, 'spans', () => (domain.spans ??= []), (value) => { domain.spans = value || []; });
  define(feature, 'routeMembers', () => (domain.routeMembers ??= []), (value) => { domain.routeMembers = value || []; });
  const extensions = (domain.extensions ??= {});
  decorateAssemblyExtensions(extensions, entity);
  define(feature, 'extensions', () => extensions, (value) => { domain.extensions = decorateAssemblyExtensions(value || {}, entity); });
  bindRender(feature, ensureRender(project, ref));
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

export function bindFeature(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  if (parsed.ns === 'osm' && parsed.kind === 'way') return bindWay(project, ref);
  if (parsed.ns === 'osm' && parsed.kind === 'node') return bindPoint(project, ref);
  if (parsed.ns === 'ofmp' && parsed.kind === 'text') return bindText(project, ref);
  if (parsed.ns === 'ofmp' && parsed.kind === 'assembly') return bindAssembly(project, ref);
  return null;
}

const isHandle = (value) => value && typeof value === 'object' && Object.hasOwn(value, '__ref');

export class FeatureCollection extends Array {
  // map/filter/slice must return plain arrays, otherwise domain.featureOrder
  // would become a FeatureCollection and re-adopt ids as features.
  static get [Symbol.species]() { return Array; }

  constructor(project, handles = []) {
    super();
    hidden(this, 'project', project);
    for (const handle of handles) super.push(handle);
  }

  syncOrder() {
    this.project.domain.featureOrder = this.map((feature) => feature.id);
    hidden(this.project, '__features', this);
  }

  push(...items) {
    for (const item of items) {
      const handle = isHandle(item) ? item : adoptFeature(this.project, item, { invalidate: false });
      if (handle) super.push(handle);
    }
    this.syncOrder();
    return this.length;
  }

  unshift(...items) {
    const handles = items
      .map((item) => (isHandle(item) ? item : adoptFeature(this.project, item, { invalidate: false })))
      .filter(Boolean);
    super.unshift(...handles);
    this.syncOrder();
    return this.length;
  }

  splice(start, deleteCount, ...items) {
    const removed = super.splice(start, deleteCount);
    for (const feature of removed) if (feature?.__ref) removeEntity(this.project, feature.__ref);
    const handles = items
      .map((item) => (isHandle(item) ? item : adoptFeature(this.project, item, { invalidate: false })))
      .filter(Boolean);
    super.splice(start, 0, ...handles);
    this.syncOrder();
    return removed;
  }

  pop() {
    const feature = super.pop();
    if (feature?.__ref) removeEntity(this.project, feature.__ref);
    this.syncOrder();
    return feature;
  }

  shift() {
    const feature = super.shift();
    if (feature?.__ref) removeEntity(this.project, feature.__ref);
    this.syncOrder();
    return feature;
  }
}

/**
 * Transitional adapter: legacy editor code keeps receiving feature-shaped
 * objects, but every field is a live view over entities/domain/render. This is
 * removed once all subsystems address EntityRefs directly.
 */
export function materializeFeatures(project) {
  if (project.__features) return project.__features;
  const collection = new FeatureCollection(project);
  for (const ref of listRefs(project)) {
    const handle = bindFeature(project, ref);
    if (handle) Array.prototype.push.call(collection, handle);
  }
  hidden(project, '__features', collection);
  return collection;
}

export function replaceFeatures(project, items) {
  const current = materializeFeatures(project);
  const next = items
    .map((item) => (isHandle(item) ? item : adoptFeature(project, item, { invalidate: false })))
    .filter(Boolean);
  const keep = new Set(next.map((feature) => feature.__ref));
  for (const feature of current) if (!keep.has(feature.__ref)) removeEntity(project, feature.__ref);
  const collection = new FeatureCollection(project, next);
  hidden(project, '__features', collection);
  project.domain.featureOrder = next.map((feature) => feature.id);
  return collection;
}

export function invalidateFeatures(project) {
  if (Object.hasOwn(project, '__features')) delete project.__features;
}

function osmTagsOf(record) {
  const tags = { ...(record.tags || {}) };
  const domainProperties = {};
  for (const [key, value] of Object.entries(record.properties || {})) {
    const disposition = propertyDisposition(record.category, key, value);
    if (disposition === 'tag' || disposition === 'fixed') tags[key] = tagValue(value);
    else if (disposition === 'domain') domainProperties[key] = value;
  }
  const level = Number.isFinite(record.level) ? record.level : 0;
  if (level === 0) delete tags.layer;
  else tags.layer = String(level);
  if (record.structure === 'bridge') {
    tags.bridge = 'yes';
    delete tags.tunnel;
  } else if (record.structure === 'tunnel') {
    tags.tunnel = 'yes';
    delete tags.bridge;
  } else {
    delete tags.bridge;
    delete tags.tunnel;
  }
  return { tags, domainProperties };
}

/**
 * Write a flat feature record (from tools, clipboard or import) into the three
 * runtime layers and return its bound handle.
 */
export function adoptFeature(project, record, { invalidate = true } = {}) {
  const id = record.id;
  if (!id) throw Error('新要素缺少 id');
  const { tags, domainProperties } = osmTagsOf(record);
  const render = {
    style: structuredClone(record.style || {}),
    styleRanges: structuredClone(record.styleRanges || []),
    label: structuredClone(record.label || {}),
    display: structuredClone(record.display || {}),
  };

  if (isTextFeature(record)) {
    const nodeId = record.nodes?.[0] ?? null;
    project.entities.ofmp.texts[id] = {
      id, kind: 'text', anchor: nodeId ? osmRef('node', nodeId) : null,
      text: record.name || tags.name || '',
      exportPolicy: record.extensions?.exportPolicy || 'convertWithTags',
    };
    project.domain.ofmpMeta[ofmpRef('text', id)] = {
      category: record.category, geometry: 'point',
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      level: record.level ?? 0, structure: record.structure ?? 'ground',
      tags: { ...(record.tags || {}) },
      extensions: structuredClone(record.extensions || {}),
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ofmpRef('text', id)] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ofmpRef('text', id));
  }

  if (record.extensions?.smartRoad?.enabled) {
    const members = (project.__adoptSiblings || [])
      .filter((part) => part.extensions?.smartPart?.parent === id)
      .map((part) => ({
        role: part.extensions.smartPart.role || 'member',
        ref: part.geometry === 'point' ? osmRef('node', part.nodes?.[0]) : osmRef('way', part.id),
        refKind: part.geometry === 'point' ? 'node' : 'way',
        id: part.id,
      }));
    const { smartRoad, smartFill, ...rest } = record.extensions || {};
    project.entities.ofmp.assemblies[id] = {
      id, kind: 'roadAssembly', axis: { nodes: [...(record.nodes || [])] },
      members, parameters: structuredClone(smartRoad), generator: structuredClone(smartFill) || null,
      exportPolicy: 'flatten',
    };
    project.domain.ofmpMeta[ofmpRef('assembly', id)] = {
      category: record.category, geometry: 'line',
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      level: record.level ?? 0, structure: record.structure ?? 'ground',
      spans: structuredClone(record.spans || []),
      routeMembers: structuredClone(record.routeMembers || []),
      tags: { ...(record.tags || {}) },
      extensions: structuredClone(rest),
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ofmpRef('assembly', id)] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ofmpRef('assembly', id));
  }

  if (record.geometry === 'point') {
    const nodeId = record.nodes?.[0];
    if (!nodeId) throw Error('点要素缺少节点');
    project.entities.osm.nodes[nodeId] ??= { id: nodeId, x: 0, y: 0, oid: null, osm: null };
    project.entities.osm.nodes[nodeId].tags = { ...tags };
    const ref = osmRef('node', nodeId);
    project.domain.osmMeta[ref] = {
      category: record.category, geometry: 'point', point: true, featureId: id,
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      domainProperties,
      extensions: structuredClone(record.extensions || {}),
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ref] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ref);
  }

  if (record.geometry === 'line' || record.geometry === 'polygon') {
    project.entities.osm.ways[id] = {
      id, oid: record.oid ?? null,
      nodes: [...(record.nodes || [])],
      holes: structuredClone(record.holes || []),
      tags, osm: structuredClone(record.osm || null),
    };
    const ref = osmRef('way', id);
    project.domain.osmMeta[ref] = {
      category: record.category, geometry: record.geometry,
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      domainProperties,
      spans: structuredClone(record.spans || []),
      routeMembers: structuredClone(record.routeMembers || []),
      extensions: structuredClone(record.extensions || {}),
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ref] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ref);
  }

  throw Error('不支持的要素类型：' + record.category);
}
