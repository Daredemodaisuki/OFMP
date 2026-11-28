import {
  isLegacyAdminRelation,
  memberId,
  memberKey,
  normalizeMember,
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

