import {
  isLegacyAdminRelation,
  memberId,
  memberKey,
  normalizeMember,
  relationMembers,
} from '../model/relation-model.js';

const uid = () => crypto.randomUUID();
const legacyError = () =>
  Error('旧行政关系由行政工具维护，请先迁移为标准 boundary 关系再编辑成员');

function relationOf(project, relationId) {
  const relation = (project?.relations || []).find((item) => item.id === relationId);
  if (!relation) throw Error('关系不存在：' + relationId);
  return relation;
}

/** Member edits are rejected for the legacy `{a, b}` administrative records. */
function editable(project, relationId) {
  const relation = relationOf(project, relationId);
  if (isLegacyAdminRelation(relation)) throw legacyError();
  relation.members ??= [];
  return relation;
}

export function relationById(project, relationId) {
  return (project?.relations || []).find((item) => item.id === relationId) || null;
}

/**
 * Create a general OSM relation. Tags are the authority for type; `name` is a
 * display helper only and is stored on the relation record like legacy tools do.
 */
export function createRelation(project, { id = uid(), tags = {}, members = [], name, extensions } = {}) {
  project.relations ??= [];
  if (relationById(project, id)) throw Error('关系已存在：' + id);
  const normalized = [];
  const seen = new Set();
  for (const member of members) {
    const next = normalizeMember(member);
    if (!next) continue;
    const key = memberKey(next);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(next);
  }
  const relation = {
    id,
    ...(tags && Object.keys(tags).length ? { tags: { ...tags } } : {}),
    ...(name ? { name } : {}),
    members: normalized,
    ...(extensions ? { extensions: structuredClone(extensions) } : {}),
  };
  project.relations.push(relation);
  return relation;
}

export function deleteRelation(project, relationId) {
  const before = project?.relations?.length ?? 0;
  project.relations = (project?.relations || []).filter((item) => item.id !== relationId);
  // Parent relations must not keep a dangling relation member.
  for (const relation of project.relations) {
    if (!Array.isArray(relation.members)) continue;
    const members = relation.members.filter((member) =>
      !(member.type === 'relation' && memberId(member) === relationId));
    if (members.length !== relation.members.length) relation.members = members;
  }
  return project.relations.length !== before;
}

export function addMembers(project, relationId, members, index = -1) {
  const relation = editable(project, relationId);
  const existing = new Set(relation.members.map(memberKey));
  const inserted = [];
  for (const member of members) {
    const next = normalizeMember(member);
    if (!next) continue;
    const key = memberKey(next);
    if (existing.has(key)) continue;
    existing.add(key);
    inserted.push(next);
  }
  if (!inserted.length) return [];
  const at = index < 0 || index > relation.members.length ? relation.members.length : index;
  relation.members.splice(at, 0, ...inserted);
  return inserted;
}

export function removeMembers(project, relationId, keys) {
  const relation = editable(project, relationId);
  const drop = new Set(keys);
  const before = relation.members.length;
  relation.members = relation.members.filter((member) => !drop.has(memberKey(member)));
  return before - relation.members.length;
}

export function changeMemberRole(project, relationId, index, role) {
  const relation = editable(project, relationId);
  const member = relation.members[index];
  if (!member) throw Error('成员不存在：' + index);
  member.role = role ?? '';
  return member;
}

export function reorderMembers(project, relationId, from, to) {
  const relation = editable(project, relationId);
  if (from === to) return relation.members;
  if (from < 0 || from >= relation.members.length) throw Error('成员不存在：' + from);
  const [moved] = relation.members.splice(from, 1);
  const at = Math.max(0, Math.min(to, relation.members.length));
  relation.members.splice(at, 0, moved);
  return relation.members;
}

export function reverseMembers(project, relationId) {
  const relation = editable(project, relationId);
  relation.members.reverse();
  return relation.members;
}

/**
 * Replace tags while keeping unknown keys supplied by callers. The relation
 * type is not stored separately for general relations, so `tags.type` is the
 * only identity that matters.
 */
export function setRelationTags(project, relationId, tags) {
  const relation = relationOf(project, relationId);
  if (isLegacyAdminRelation(relation)) throw legacyError();
  relation.tags = { ...(tags || {}) };
  return relation.tags;
}

/**
 * Relations that travel with a copied selection.
 *
 * A relation is copied only when every member is inside the selection, so a
 * paste can never create a member pointing at an object the user did not copy.
 * Nested relations are resolved in passes until no more parents qualify.
 */
export function relationsForCopy(project, selectedIds) {
  const ids = new Set(selectedIds || []);
  const nodeIds = new Set();
  for (const feature of project?.features || []) {
    if (!ids.has(feature.id) || !Array.isArray(feature.nodes)) continue;
    for (const id of feature.nodes) nodeIds.add(id);
    for (const ring of feature.holes || []) for (const id of ring) nodeIds.add(id);
  }
  const relations = project?.relations || [];
  const included = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const relation of relations) {
      if (!relation?.id || included.has(relation.id)) continue;
      const endpoints = [relation.a, relation.b].filter((id) => id !== undefined);
      let inside = false;
      if (endpoints.length)
        inside = endpoints.every((id) => ids.has(id));
      else {
        const members = relationMembers(project, relation);
        inside = members.length > 0 && members.every((member) => {
          if (member.type === 'relation') return included.has(memberId(member));
          const id = memberId(member);
          return member.type === 'node' ? nodeIds.has(id) : ids.has(id);
        });
      }
      if (inside) {
        included.add(relation.id);
        changed = true;
      }
    }
  }
  return relations
    .filter((relation) => included.has(relation.id))
    .map((relation) => structuredClone(relation));
}

/**
 * Paste relation copies, remapping feature, node and nested-relation members.
 * Fresh internal ids are used and OSM metadata is dropped so a paste can never
 * upload the original server object twice.
 */
export function pasteRelations(
  project,
  relations,
  { featureIds = new Map(), nodeIds = new Map(), offset = null } = {},
) {
  if (!Array.isArray(relations) || !relations.length) return [];
  const relationIdSet = new Set(relations.map((relation) => relation.id));
  const insertable = relations.filter((relation) => {
    const endpoints = [relation.a, relation.b].filter((id) => id !== undefined);
    if (endpoints.length) return endpoints.every((id) => featureIds.has(id));
    return (relation.members || []).every((member) =>
      member.type === 'relation'
        ? relationIdSet.has(memberId(member))
        : (member.type === 'node' ? nodeIds : featureIds).has(memberId(member)));
  });
  const relationIds = new Map(insertable.map((relation) => [relation.id, uid()]));
  const remapMember = (member) => {
    const normalized = normalizeMember(member);
    if (!normalized) return null;
    if (normalized.type === 'relation') {
      const next = relationIds.get(memberId(normalized));
      return next ? { ...normalized, ref: next } : null;
    }
    const next = (normalized.type === 'node' ? nodeIds : featureIds).get(normalized.ref);
    return next ? { ...normalized, ref: next } : null;
  };
  const inserted = [];
  for (const relation of insertable) {
    const next = { ...structuredClone(relation), id: relationIds.get(relation.id) };
    delete next.oid;
    delete next.osm;
    if (Array.isArray(relation.members)) next.members = relation.members.map(remapMember).filter(Boolean);
    if (relation.a !== undefined) next.a = featureIds.get(relation.a);
    if (relation.b !== undefined) next.b = featureIds.get(relation.b);
    // 行政关系的地名关联也指向被粘贴出的新对象。
    const placeId = next.extensions?.administrative?.placeId;
    if (placeId) {
      const mapped = featureIds.get(placeId);
      if (mapped) next.extensions.administrative.placeId = mapped;
      else delete next.extensions.administrative.placeId;
    }
    if (next.anchor && offset)
      next.anchor = { x: next.anchor.x + offset.x, y: next.anchor.y + offset.y };
    project.relations.push(next);
    inserted.push(next);
  }
  return inserted;
}

