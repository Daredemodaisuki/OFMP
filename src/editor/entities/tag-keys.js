/**
 * Runtime key namespaces.
 *
 * The persisted .ofmp/.osm formats keep raw OSM tag keys. The in-memory
 * runtime uses two explicit namespaces so an editor-only field can never be
 * confused with an OSM tag of the same name:
 *
 *   osm:<raw>   OSM tags
 *   ofmp:<key>  editor-only domain properties
 *
 * Conversion must happen only at file/OSM boundaries. `osmKey()` and
 * `ofmpKey()` add one prefix unconditionally, even when the raw key already
 * starts with the same text. Stripping always removes exactly one prefix, so
 * a real OSM tag named `ofmp:flow` round-trips as `osm:ofmp:flow`.
 */
export const OSM_NAMESPACE = 'osm:';
export const OFMP_NAMESPACE = 'ofmp:';

export const isOsmKey = (key) =>
  typeof key === 'string' && key.startsWith(OSM_NAMESPACE);
export const isOfmpKey = (key) =>
  typeof key === 'string' && key.startsWith(OFMP_NAMESPACE);

/** Raw OSM key -> runtime key. Always adds exactly one prefix. */
export const osmKey = (rawKey) => OSM_NAMESPACE + rawKey;
/** Raw domain key -> runtime key. Always adds exactly one prefix. */
export const ofmpKey = (rawKey) => OFMP_NAMESPACE + rawKey;

/** Runtime OSM key -> raw key. Removes exactly one prefix. */
export function rawOsmKey(key) {
  if (!isOsmKey(key)) throw Error(`OSM 键缺少 ${OSM_NAMESPACE} 前缀：${key}`);
  return key.slice(OSM_NAMESPACE.length);
}
/** Runtime domain key -> raw key. Removes exactly one prefix. */
export function rawOfmpKey(key) {
  if (!isOfmpKey(key)) throw Error(`领域键缺少 ${OFMP_NAMESPACE} 前缀：${key}`);
  return key.slice(OFMP_NAMESPACE.length);
}

const ownEntries = (value) =>
  value && typeof value === 'object' ? Object.entries(value) : [];

/** File/OSM raw tags -> runtime canonical tags. */
export function canonicalOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags).map(([key, value]) => [osmKey(key), value]));
}
/** Runtime canonical tags -> file/OSM raw tags. */
export function rawOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags).map(([key, value]) => [rawOsmKey(key), value]));
}
/** File domain properties -> runtime canonical domain properties. */
export function canonicalDomainProperties(properties) {
  return Object.fromEntries(ownEntries(properties).map(([key, value]) => [ofmpKey(key), value]));
}
/** Runtime canonical domain properties -> file domain properties. */
export function rawDomainProperties(properties) {
  return Object.fromEntries(ownEntries(properties).map(([key, value]) => [rawOfmpKey(key), value]));
}

export function isCanonicalOsmTags(tags) {
  return ownEntries(tags).every(([key]) => isOsmKey(key));
}
export function isCanonicalDomainProperties(properties) {
  return ownEntries(properties).every(([key]) => isOfmpKey(key));
}
export function assertOsmTags(tags, label = 'tags') {
  for (const [key] of ownEntries(tags))
    if (!isOsmKey(key)) throw Error(`${label} 包含未命名空间化的 OSM 键：${key}`);
}
export function assertDomainProperties(properties, label = 'domainProperties') {
  for (const [key] of ownEntries(properties))
    if (!isOfmpKey(key)) throw Error(`${label} 包含未命名空间化的领域键：${key}`);
}

/**
 * Runtime accessors.
 *
 * These are the only functions that know how the live runtime stores keys.
 * They currently pass raw keys through unchanged; switching the two `runtime*`
 * functions to `osmKey()` / `ofmpKey()` is the single change that turns on the
 * full runtime namespace. Call sites must never read/write a tag map directly.
 */
const runtimeOsmKey = (rawKey) => osmKey(rawKey);
const runtimeOfmpKey = (rawKey) => rawKey;
const runtimeRawOsmKey = (key) => rawOsmKey(key);
const runtimeRawOfmpKey = (key) => key;

const getOsmTag = (tags, rawKey, fallback = undefined) => {
  const key = runtimeOsmKey(rawKey);
  return tags && Object.hasOwn(tags, key) ? tags[key] : fallback;
};
const hasOsmTag = (tags, rawKey) =>
  !!tags && Object.hasOwn(tags, runtimeOsmKey(rawKey));

function setOsmTag(tags, rawKey, value) {
  if (!tags || typeof tags !== 'object') throw Error(`无法写入 OSM 标签：${rawKey}`);
  tags[runtimeOsmKey(rawKey)] = value;
  return value;
}

function deleteOsmTag(tags, rawKey) {
  if (tags && typeof tags === 'object') delete tags[runtimeOsmKey(rawKey)];
}

export function clearOsmTags(tags) {
  if (tags && typeof tags === 'object') for (const key of Object.keys(tags)) delete tags[key];
}

/** Replace all OSM tags from a raw-key source. */
export function replaceOsmTags(tags, source) {
  clearOsmTags(tags);
  for (const [key, value] of ownEntries(source)) setOsmTag(tags, key, value);
  return tags;
}

/** Entries keyed by raw OSM names. */
export function osmTagEntries(tags) {
  return ownEntries(tags).map(([key, value]) => [runtimeRawOsmKey(key), value]);
}

/** Raw-key snapshot of the current runtime tags. */
export function osmTagObject(tags) {
  return Object.fromEntries(osmTagEntries(tags));
}

/**
 * File/raw tags -> runtime tags under the current namespace mode.
 *
 * Callers must pass file-shaped input. Once the runtime namespace is enabled,
 * passing an already-runtime-shaped map would add the prefix twice.
 */
export function runtimeOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags).map(([key, value]) => [runtimeOsmKey(key), value]));
}

const getDomainValue = (properties, rawKey, fallback = undefined) => {
  const key = runtimeOfmpKey(rawKey);
  return properties && Object.hasOwn(properties, key) ? properties[key] : fallback;
};
const hasDomainValue = (properties, rawKey) =>
  !!properties && Object.hasOwn(properties, runtimeOfmpKey(rawKey));

function setDomainValue(properties, rawKey, value) {
  if (!properties || typeof properties !== 'object')
    throw Error(`无法写入领域属性：${rawKey}`);
  properties[runtimeOfmpKey(rawKey)] = value;
  return value;
}

function deleteDomainValue(properties, rawKey) {
  if (properties && typeof properties === 'object')
    delete properties[runtimeOfmpKey(rawKey)];
}

export function replaceDomainValues(properties, source) {
  if (properties && typeof properties === 'object')
    for (const key of Object.keys(properties)) delete properties[key];
  for (const [key, value] of ownEntries(source)) setDomainValue(properties, key, value);
  return properties;
}

export function domainValueEntries(properties) {
  return ownEntries(properties).map(([key, value]) => [runtimeRawOfmpKey(key), value]);
}

export function domainValueObject(properties) {
  return Object.fromEntries(domainValueEntries(properties));
}

/**
 * Unified field accessors.
 *
 * Every call site decides once whether a field is an OSM tag, an editor-only
 * domain property, or a free tag; the descriptor carries that decision. `read`
 * is strictly single-home: it never consults the other map. Legacy flat files
 * are translated at the persistence boundary (`osmViewOf`), not here.
 *
 * `defaultValue` is optional. A missing default makes `read` return `undefined`
 * when the key is absent, which keeps "explicitly set?" checks working.
 */
const fieldDefault = (field) =>
  field && Object.hasOwn(field, 'defaultValue') ? field.defaultValue : undefined;

export function read(feature, field) {
  return field.kind === 'properties'
    ? getDomainValue(feature.properties, field.key, fieldDefault(field))
    : getOsmTag(feature.tags, field.key, fieldDefault(field));
}

export function write(feature, field, value) {
  if (field.kind === 'properties') {
    setDomainValue(feature.properties, field.key, value);
    return value;
  }
  const fallback = fieldDefault(field);
  const omitted =
    value === '' ||
    value == null ||
    (fallback !== undefined && String(value) === String(fallback));
  if (omitted) deleteOsmTag(feature.tags, field.key);
  else setOsmTag(feature.tags, field.key, value);
  // Transitional: the authored value is still mirrored into the editor view so
  // panels and the save-time projection keep working. This write-through is
  // removed once `properties` is derived from tags in the last phase.
  if (field.kind === 'tag' && feature.properties)
    setDomainValue(feature.properties, field.key, value);
  return value;
}

export function remove(feature, field) {
  if (field.kind === 'properties') {
    deleteDomainValue(feature.properties, field.key);
    return;
  }
  deleteOsmTag(feature.tags, field.key);
  if (field.kind === 'tag' && feature.properties)
    deleteDomainValue(feature.properties, field.key);
}

/** Whether the field is present in its declared home. */
export function has(feature, field) {
  return field.kind === 'properties'
    ? hasDomainValue(feature.properties, field.key)
    : hasOsmTag(feature.tags, field.key);
}

/**
 * Read the authoring view (`properties`), preserving an explicit empty value.
 * Only for author-state reads such as remembered defaults; OSM semantics must
 * use `read()`.
 */
export function readView(feature, field) {
  return getDomainValue(feature.properties, field.key, fieldDefault(field));
}

/**
 * Whole-map boundary adapters.
 *
 * These are for code that builds a layer from a raw map (persistence view,
 * feature binder). Ordinary business code must use `read/write/remove/has`.
 */
export function osmTagMap(tags) {
  return {
    get: (key, fallback) => getOsmTag(tags, key, fallback),
    set: (key, value) => {
      setOsmTag(tags, key, value);
      return value;
    },
    delete: (key) => deleteOsmTag(tags, key),
    has: (key) => hasOsmTag(tags, key),
    entries: () => osmTagEntries(tags),
  };
}

export function domainPropertyMap(properties) {
  return {
    get: (key, fallback) => getDomainValue(properties, key, fallback),
    set: (key, value) => {
      setDomainValue(properties, key, value);
      return value;
    },
    delete: (key) => deleteDomainValue(properties, key),
    has: (key) => hasDomainValue(properties, key),
    entries: () => domainValueEntries(properties),
  };
}

/**
 * Thin accessor over a canonical-key object.
 *
 * Callers use raw OSM/domain keys (`name`, `flow`); the store owns the prefix.
 * This keeps the runtime representation namespaced while making direct prefix
 * spelling mistakes unnecessary. Use `OsmTagStore` for OSM tags and
 * `DomainPropertyStore` for editor-only domain values.
 */
export class KeyStore {
  constructor(namespace, data = {}) {
    this.namespace = namespace;
    this.data = data;
  }

  key(rawKey) {
    return this.namespace + rawKey;
  }

  get(rawKey, fallback = undefined) {
    const key = this.key(rawKey);
    return Object.hasOwn(this.data, key) ? this.data[key] : fallback;
  }

  set(rawKey, value) {
    this.data[this.key(rawKey)] = value;
    return this;
  }

  delete(rawKey) {
    return delete this.data[this.key(rawKey)];
  }

  has(rawKey) {
    return Object.hasOwn(this.data, this.key(rawKey));
  }

  /** Entries keyed by raw names. */
  entries() {
    return Object.entries(this.data).map(([key, value]) => [
      key.slice(this.namespace.length),
      value,
    ]);
  }

  keys() {
    return Object.keys(this.data).map((key) => key.slice(this.namespace.length));
  }

  /** Canonical object, suitable for runtime serialization. */
  canonicalObject() {
    return this.data;
  }

  /** Raw object, suitable for .ofmp/.osm persistence. */
  rawObject() {
    return Object.fromEntries(this.entries());
  }
}

export class OsmTagStore extends KeyStore {
  constructor(data = {}) {
    super(OSM_NAMESPACE, data);
  }

  static fromRaw(rawTags) {
    return new OsmTagStore(canonicalOsmTags(rawTags));
  }

  static fromCanonical(tags) {
    assertOsmTags(tags);
    return new OsmTagStore(tags);
  }
}

export class DomainPropertyStore extends KeyStore {
  constructor(data = {}) {
    super(OFMP_NAMESPACE, data);
  }

  static fromRaw(rawProperties) {
    return new DomainPropertyStore(canonicalDomainProperties(rawProperties));
  }

  static fromCanonical(properties) {
    assertDomainProperties(properties);
    return new DomainPropertyStore(properties);
  }
}
