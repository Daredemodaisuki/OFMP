import { isLegacyAdminRelation, memberId, normalizeMember } from '../model/relation-model.js';

const isWay = (feature) => feature?.geometry === 'line' || feature?.geometry === 'polygon';
const wayOf = (project, id) =>
  (project?.features || []).find((feature) => feature.id === id && isWay(feature)) || null;

function wayEntry(project, member, index) {
  if (member?.type !== 'way') return null;
  const feature = wayOf(project, memberId(member));
  if (!feature || !Array.isArray(feature.nodes) || feature.nodes.length < 2) return null;
  return { index, member, nodes: feature.nodes };
}

/**
 * Order way members by shared endpoints. Way direction cannot be changed from a
 * relation member, so a chain reports an open break rather than pretending the
 * geometry is continuous.
 */
function chainWays(entries) {
  const used = new Set();
  const chains = [];
  const extend = (chain, atEnd) => {
    for (;;) {
      const anchor = atEnd ? chain.at(-1) : chain[0];
      const edge = atEnd ? anchor.nodes.at(-1) : anchor.nodes[0];
      const next = entries.find((entry) => !used.has(entry.index) &&
        (entry.nodes[0] === edge || entry.nodes.at(-1) === edge));
      if (!next) return;
      used.add(next.index);
      if (atEnd) chain.push(next);
      else chain.unshift(next);
    }
  };
  for (const entry of entries) {
    if (used.has(entry.index)) continue;
    used.add(entry.index);
    const chain = [entry];
    extend(chain, true);
    extend(chain, false);
    chains.push(chain);
  }
  return chains;
}

const roleOf = (member, grouped) => (grouped ? member?.role || '' : '');

/**
 * Connectivity report and deterministic member order for a relation.
 *
 * Way members are grouped by role for multipolygon/boundary so inner rings can
 * never be interleaved with outer rings. Non-way members keep their slots, which
 * preserves the stop ordering of a route while the way segments are sorted.
 */
export function relationConnectivity(project, relation, { grouped = true } = {}) {
  const members = Array.isArray(relation?.members) ? relation.members : [];
  const entryByIndex = new Map();
  for (const [index, member] of members.entries()) {
    const entry = wayEntry(project, member, index);
    if (entry) entryByIndex.set(index, entry);
  }

  const roles = new Map();
  for (const entry of entryByIndex.values()) {
    const role = roleOf(entry.member, grouped);
    if (!roles.has(role)) roles.set(role, []);
    roles.get(role).push(entry);
  }

  let chains = 0;
  let openChains = 0;
  let orderBreaks = 0;
  const orderByRole = new Map();
  const sharesEndpoint = (a, b) => {
    const ends = new Set([a.nodes[0], a.nodes.at(-1)]);
    return ends.has(b.nodes[0]) || ends.has(b.nodes.at(-1));
  };
  for (const [role, entries] of roles) {
    const roleChains = chainWays(entries);
    chains += roleChains.length;
    for (const chain of roleChains) {
      const start = chain[0].nodes[0];
      const end = chain.at(-1).nodes.at(-1);
      if (start !== end) openChains++;
    }
    for (let index = 1; index < entries.length; index++)
      if (!sharesEndpoint(entries[index - 1], entries[index])) orderBreaks++;
    orderByRole.set(role, roleChains.flat().map((entry) => entry.index));
  }

  return { chains, openChains, orderBreaks, orderByRole, wayCount: entryByIndex.size };
}

/**
 * Reorder way members in place. Returns the connectivity report so the caller
 * can report breaks without treating a valid open route as an error.
 */
export function orderMembersByConnectivity(project, relationId) {
  const relation = (project?.relations || []).find((item) => item.id === relationId);
  if (!relation) throw Error('关系不存在：' + relationId);
  if (isLegacyAdminRelation(relation)) throw Error('旧行政关系不能按连接性重排');

  const report = relationConnectivity(project, relation);
  const members = relation.members || [];
  const slotsByRole = new Map();
  for (const [index, member] of members.entries()) {
    if (member?.type !== 'way') continue;
    const role = member.role || '';
    if (!slotsByRole.has(role)) slotsByRole.set(role, []);
    slotsByRole.get(role).push(index);
  }
  for (const [role, slots] of slotsByRole) {
    const order = report.orderByRole.get(role) || [];
    if (order.length !== slots.length) continue;
    const ordered = order.map((index) => members[index]);
    slots.forEach((slot, index) => {
      members[slot] = ordered[index];
    });
  }
  relation.members = members;
  return report;
}

/** Current from/via/to members of a turn restriction, by role. */
export function restrictionSlots(relation) {
  const slots = { from: null, via: null, to: null };
  for (const member of relation?.members || []) {
    if (member?.role in slots && !slots[member.role]) slots[member.role] = member;
  }
  return slots;
}

/**
 * Replace a restriction's members with the standard three slots. The caller
 * supplies them in from → via → to order; a wrong primitive type is rejected so
 * validation does not have to guess what the mapper meant.
 */
export function setRestrictionSlots(project, relationId, members) {
  const relation = (project?.relations || []).find((item) => item.id === relationId);
  if (!relation) throw Error('关系不存在：' + relationId);
  if (isLegacyAdminRelation(relation)) throw Error('旧行政关系不能用作转向限制');
  const roles = ['from', 'via', 'to'];
  const expected = { from: 'way', via: 'node', to: 'way' };
  const next = [];
  members.slice(0, 3).forEach((member, index) => {
    const normalized = normalizeMember(member);
    if (!normalized) return;
    const role = roles[index];
    if (normalized.type !== expected[role])
      throw Error(`${role} 必须是 ${expected[role] === 'way' ? '线' : '节点'}成员`);
    next.push({ ...normalized, role });
  });
  if (next.length !== 3) throw Error('转向限制需要 from、via、to 三个成员');
  relation.members = next;
  return next;
}
