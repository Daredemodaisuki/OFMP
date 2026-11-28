import { createEntityIndex } from '../entities/index.js';
import { RELATION_ROLES, relationTypeOf } from '../model/relation-catalog.js';
import { memberId, memberKey, relationMembers } from '../model/relation-model.js';
import { buildRelationIndex, relationCycles } from './index.js';

const issue = (severity, code, message, extra = {}) => ({ severity, code, message, ...extra });

/**
 * Typed validation for one relation. It only reports; callers decide whether an
 * issue blocks an edit or is an import warning.
 */
export function validateRelation(project, relation, { index, entityIndex, cycles } = {}) {
  const issues = [];
  if (!relation?.id) return [issue('error', 'missing-relation-id', '关系缺少 id')];

  const type = relationTypeOf(relation);
  if (relation.type && relation.tags?.type && relation.type !== relation.tags.type)
    issues.push(issue(
      'warning',
      'conflicting-type',
      `关系 type=${relation.type} 与 tags.type=${relation.tags.type} 不一致`,
    ));
  const members = relationMembers(project, relation);
  const entities = entityIndex || createEntityIndex(project);
  const roles = type ? RELATION_ROLES[type] : null;
  const seen = new Set();

  members.forEach((member, memberIndex) => {
    const key = memberKey(member);
    if (seen.has(key))
      issues.push(issue('warning', 'duplicate-member', '关系包含重复成员', { memberIndex }));
    seen.add(key);

    if (!entities.has(member.type, memberId(member)))
      issues.push(issue('warning', 'missing-member', '关系成员不存在', { memberIndex, member }));
    if (member.type === 'relation' && memberId(member) === relation.id)
      issues.push(issue('error', 'self-member', '关系不能包含自身', { memberIndex }));
    if (roles && !roles.includes(member.role ?? ''))
      issues.push(issue('warning', 'unknown-role', '未知成员角色：' + member.role, { memberIndex }));
  });

  if (type === 'multipolygon' && !members.some((member) => !member.role || member.role === 'outer'))
    issues.push(issue('warning', 'no-outer', '多面关系缺少 outer 成员'));

  const relationIndex = index || buildRelationIndex(project);
  const foundCycles = cycles || relationCycles(project, relationIndex);
  if (foundCycles.some((cycle) => cycle.includes(relation.id)))
    issues.push(issue('error', 'relation-cycle', '关系成员形成环'));

  return issues;
}

export function validateRelations(project) {
  const index = buildRelationIndex(project);
  const entityIndex = createEntityIndex(project);
  const cycles = relationCycles(project, index);
  const byId = new Map();
  const issues = [];
  for (const relation of project?.relations || []) {
    if (!relation?.id) continue;
    if (byId.has(relation.id)) issues.push({ relationId: relation.id, ...issue('error', 'duplicate-relation-id', '关系 id 重复') });
    byId.set(relation.id, relation);
    for (const item of validateRelation(project, relation, { index, entityIndex, cycles }))
      issues.push({ relationId: relation.id, ...item });
  }
  return issues;
}
