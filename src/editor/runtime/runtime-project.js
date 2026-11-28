import { materializeFeatures, replaceFeatures } from './feature-adapter.js';

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const hasKeys = (value) => value && Object.keys(value).length > 0;
const relationRef = (id) => `osm:relation:${id}`;

const defineAlias = (target, key, get, set, enumerable = true) => {
  Object.defineProperty(target, key, { enumerable, configurable: true, get, set });
};
const hidden = (target, key, value) =>
  Object.defineProperty(target, key, { value, enumerable: false, writable: true, configurable: true });

function relationRecords(data) {
  const records = [];
  for (const [id, relation] of Object.entries(data.entities?.osm?.relations || {})) {
    const meta = data.domain?.osmMeta?.[relationRef(id)] || {};
    const legacy = meta.legacy || {};
    records.push({
      id,
      ...(legacy.type || relation.tags?.type ? { type: legacy.type || relation.tags?.type } : {}),
      ...(legacy.a !== undefined ? { a: legacy.a } : {}),
      ...(legacy.b !== undefined ? { b: legacy.b } : {}),
      ...(meta.name ? { name: meta.name } : {}),
      ...(hasKeys(relation.tags) ? { tags: clone(relation.tags) } : {}),
      ...(relation.members?.length ? { members: clone(relation.members) } : {}),
      ...(Number.isFinite(relation.oid) ? { oid: relation.oid } : {}),
      ...(relation.osm ? { osm: clone(relation.osm) } : {}),
      ...(hasKeys(meta.extensions) ? { extensions: clone(meta.extensions) } : {}),
      ...(clone(meta.extra) || {}),
    });
  }
  return records;
}

function guideGroups(data) {
  const groups = {};
  for (const guide of Object.values(data.entities?.ofmp?.guides || {})) {
    (groups[guide.scope] ??= []).push(clone(guide.geometry || {}));
  }
  return groups;
}

/**
 * Build the layered runtime project. `data` must already be in the saved v6
 * shape; this function only adds the transitional flat aliases used by the
 * editor while subsystems migrate to EntityRef access.
 */
export function runtimeProject(data) {
  const extensions = clone(data.extensions || {});
  const guides = guideGroups(data);
  if (Object.keys(guides).length) extensions.engineeringGuides = guides;

  const project = {
    format: 'ofmp',
    schemaVersion: data.schemaVersion,
    dataModelVersion: data.dataModelVersion,
    id: data.id,
    name: data.name,
    coordinateSystem: clone(data.coordinateSystem),
    extent: clone(data.extent),
    entities: data.entities,
    domain: data.domain,
    render: data.render,
    extensions,
    // Relations stay a runtime array until stage A replaces them with the
    // member model; the writer already splits them back into entities.osm.
    relations: relationRecords(data),
  };
  hidden(project, '__runtimeLayered', true);

  defineAlias(project, 'features', () => materializeFeatures(project), (value) => {
    replaceFeatures(project, value || []);
  });
  defineAlias(project, 'nodes',
    () => project.entities.osm.nodes,
    (value) => { project.entities.osm.nodes = value || {}; });
  defineAlias(project, 'styles',
    () => project.render.layers.styles,
    (value) => { project.render.layers.styles = value || {}; });
  defineAlias(project, 'defaults',
    () => project.domain.defaults,
    (value) => { project.domain.defaults = value || {}; });
  defineAlias(project, 'references',
    () => project.render.assets.references,
    (value) => { project.render.assets.references = value || []; });
  for (const [key, layer] of [
    ['display', 'display'],
    ['stylePolicies', 'stylePolicies'],
    ['styleTheme', 'styleTheme'],
  ]) {
    defineAlias(extensions, key,
      () => project.render.layers[layer],
      (value) => { project.render.layers[layer] = value || {}; });
  }
  return project;
}

export const isRuntimeProject = (project) =>
  !!project && Object.hasOwn(project, '__runtimeLayered') && project.__runtimeLayered === true;
