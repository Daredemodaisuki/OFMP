import { pointInPolygon } from '../geometry/line-math.js';
import { closedRingNodes, stitchChains } from '../geometry/stitch.js';
import { addFeature } from '../model/model.js';
import { relationTypeOf } from '../model/relation-catalog.js';
import { memberId, relationMembers } from '../model/relation-model.js';
import { createRelation } from './commands.js';
import { orderMembersByConnectivity } from './tools.js';

const uid = () => crypto.randomUUID();
const isWay = (feature) => feature?.geometry === 'line' || feature?.geometry === 'polygon';
const wayById = (project, id) =>
  (project?.features || []).find((feature) => feature.id === id && isWay(feature)) || null;

/**
 * Tags that describe the OSM way itself (a linear feature) and must stay on the
 * member way when a multipolygon moves its area tags to the relation. Mirrors
 * JOSM's `multipoly.lineartagstokeep` idea.
 */
const LINEAR_TAG_KEYS = new Set([
  'barrier', 'fence_type', 'source',
  'highway', 'railway', 'layer', 'bridge', 'tunnel',
  'oneway', 'lanes', 'maxspeed', 'surface',
]);

const ringArea = (points) =>
  Math.abs(points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0)) / 2;

export function multipolygonWayIds(project, relation) {
  return relationMembers(project, relation)
    .filter((member) => member.type === 'way')
    .map((member) => memberId(member));
}

/** Multipolygon relations that already contain at least one of these ways. */
export function multipolygonRelationsForWays(project, wayIds) {
  const ids = new Set(wayIds || []);
  return (project?.relations || []).filter((relation) =>
    relationTypeOf(relation) === 'multipolygon' &&
    multipolygonWayIds(project, relation).some((id) => ids.has(id)));
}

function assertUnclaimed(project, wayIds, ignoreRelationId = null) {
  const ids = new Set(wayIds || []);
  for (const relation of project?.relations || []) {
    if (relation.id === ignoreRelationId || relationTypeOf(relation) !== 'multipolygon') continue;
    const claimed = multipolygonWayIds(project, relation).find((id) => ids.has(id));
    if (claimed)
      throw Error(`线已属于多面关系“${relation.name || relation.id}”，请先更新那条关系`);
  }
}

/**
 * Ring nodes for a member way, with area closure made explicit. Delegates to
 * the geometry layer helper so rings, rendering and commands agree.
 */
export { closedRingNodes as wayRingNodes } from '../geometry/stitch.js';

/** Stitch the selected ways into closed rings, rejecting open or branched input. */
export function multipolygonRingsFromWays(project, wayIds) {
  const chains = [];
  for (const id of wayIds || []) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const nodes = closedRingNodes(feature);
    if (nodes.length >= 2) chains.push(nodes);
  }
  if (!chains.length) throw Error('请选择至少一条闭合线');
  const { rings, open, branched } = stitchChains(chains);
  if (branched.length) throw Error('所选线在端点处存在分叉，无法组成多面关系');
  if (open.length) throw Error('所选线未闭合成环，无法组成多面关系');
  if (!rings.length) throw Error('所选线没有形成闭合环');
  return rings;
}

/**
 * Outer/inner roles from nesting depth: even depth is outer, odd is inner.
 * Disjoint rings never contain each other, so they all stay outer (exclaves).
 */
export function assignRingRoles(project, rings) {
  const entries = rings.map((nodes) => {
    const points = nodes.map((id) => project?.nodes?.[id]).filter(Boolean);
    return { nodes, points, area: ringArea(points) };
  }).filter((entry) => entry.points.length >= 3);
  for (const entry of entries) {
    const probe = entry.points[0];
    entry.depth = entries.reduce((depth, other) =>
      other !== entry && other.area > entry.area && pointInPolygon(probe, other.points)
        ? depth + 1 : depth, 0);
  }
  return entries.map((entry) => ({
    nodes: entry.nodes,
    role: entry.depth % 2 === 0 ? 'outer' : 'inner',
  }));
}

function wayRoleMap(project, wayIds, roles) {
  const map = new Map();
  for (const id of wayIds || []) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const anchor = feature.nodes?.[0];
    const ring = roles.find((candidate) => candidate.nodes.includes(anchor));
    if (ring) map.set(id, ring.role);
  }
  return map;
}

/**
 * Move area tags from member ways to the relation, leaving linear tags on the
 * ways. Conflicting values keep the relation's own tags.
 */
export function moveAreaTagsToRelation(project, relation, outerWayIds, allWayIds = outerWayIds) {
  const tags = { ...(relation.tags || {}) };
  for (const id of outerWayIds || []) {
    const way = wayById(project, id);
    if (!way) continue;
    for (const [key, value] of Object.entries(way.tags || {}))
      if (!LINEAR_TAG_KEYS.has(key) && tags[key] === undefined) tags[key] = value;
  }
  tags.type = 'multipolygon';
  relation.tags = tags;
  for (const id of allWayIds || []) {
    const way = wayById(project, id);
    if (!way) continue;
    const kept = Object.fromEntries(
      Object.entries(way.tags || {}).filter(([key]) => LINEAR_TAG_KEYS.has(key)),
    );
    if (Object.keys(kept).length) way.tags = kept;
    else delete way.tags;
  }
  return tags;
}

/**
 * Create a `type=multipolygon` relation from selected closed ways. All ways are
 * kept as first-class members; only the relation is new.
 */
export function createMultipolygon(project, wayIds, { tags = null, moveTags = true, id = uid() } = {}) {
  const ids = [...new Set((wayIds || []).filter(Boolean))];
  if (!ids.length) throw Error('请选择至少一条闭合线');
  for (const id of ids) if (!wayById(project, id)) throw Error('所选对象不是线或面');
  assertUnclaimed(project, ids);
  const rings = multipolygonRingsFromWays(project, ids);
  const roles = assignRingRoles(project, rings);
  if (!roles.some((ring) => ring.role === 'outer')) throw Error('多面关系至少需要一个外环');
  const roleOf = wayRoleMap(project, ids, roles);
  const members = ids.map((ref) => ({ type: 'way', ref, role: roleOf.get(ref) || 'outer' }));
  const relation = createRelation(project, {
    id,
    tags: { ...(tags || {}), type: 'multipolygon' },
    members,
  });
  if (moveTags)
    moveAreaTagsToRelation(
      project,
      relation,
      members.filter((member) => member.role === 'outer').map((member) => member.ref),
      ids,
    );
  orderMembersByConnectivity(project, relation.id);
  return relation;
}

/**
 * Recompute roles from the existing members plus newly selected ways. Member
 * order is preserved; node/relation members are dropped like JOSM does.
 */
export function updateMultipolygon(project, relationId, extraWayIds = []) {
  const relation = (project?.relations || []).find((item) =>
    item.id === relationId && relationTypeOf(item) === 'multipolygon');
  if (!relation) throw Error('请选择多面关系或它的成员线');
  const existing = multipolygonWayIds(project, relation);
  const extras = [...new Set(extraWayIds || [])].filter((id) => !existing.includes(id));
  assertUnclaimed(project, extras, relation.id);
  const ids = [...existing, ...extras];
  if (!ids.length) throw Error('多面关系没有可用的线成员');
  const rings = multipolygonRingsFromWays(project, ids);
  const roles = assignRingRoles(project, rings);
  if (!roles.some((ring) => ring.role === 'outer')) throw Error('多面关系至少需要一个外环');
  const roleOf = wayRoleMap(project, ids, roles);
  const merged = [];
  const seen = new Set();
  for (const member of relation.members || []) {
    if (member.type !== 'way') continue;
    const id = memberId(member);
    if (!roleOf.has(id) || seen.has(id)) continue;
    seen.add(id);
    merged.push({ type: 'way', ref: id, role: roleOf.get(id) });
  }
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push({ type: 'way', ref: id, role: roleOf.get(id) || 'outer' });
  }
  relation.members = merged;
  moveAreaTagsToRelation(
    project,
    relation,
    merged.filter((member) => member.role === 'outer').map((member) => member.ref),
    ids,
  );
  orderMembersByConnectivity(project, relation.id);
  return relation;
}

/** Way ids grouped by role for a multipolygon relation. */
export function multipolygonWaysByRole(project, relation) {
  const outer = [];
  const inner = [];
  for (const member of relationMembers(project, relation)) {
    if (member.type !== 'way') continue;
    (member.role === 'inner' ? inner : outer).push(memberId(member));
  }
  return { outer, inner };
}

/**
 * The area a multipolygon relation currently represents, as one feature-shaped
 * ring set. Used to validate a new hole against existing outers and inners
 * without materialising a temporary feature in the project. `probe` selects the
 * enclosing outer ring, so relations with disjoint outers (exclaves) validate a
 * hole against the part it was drawn in.
 */
export function relationAreaFeature(project, relation, probe = null) {
  const { outer, inner } = multipolygonWaysByRole(project, relation);
  const outerRings = multipolygonRingsFromWays(project, outer);
  const pointsOf = (nodes) => nodes.map((id) => project?.nodes?.[id]).filter(Boolean);
  const target = (probe && outerRings.find((ring) => {
    const points = pointsOf(ring);
    return points.length >= 3 && pointInPolygon(probe, points);
  })) || outerRings[0];
  const targetPoints = pointsOf(target);
  const innerRings = [];
  for (const id of inner) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const nodes = closedRingNodes(feature);
    const start = project?.nodes?.[nodes[0]];
    if (probe && start && !pointInPolygon(start, targetPoints)) continue;
    innerRings.push(nodes.slice(0, -1));
  }
  return {
    geometry: 'polygon',
    nodes: target.slice(0, -1),
    holes: innerRings,
    rings: outerRings,
  };
}

/** Turn a drawn polygon into a multipolygon relation, reusing its feature id. */
export function convertFeatureToMultipolygon(project, featureId) {
  const feature = wayById(project, featureId);
  if (!feature || feature.geometry !== 'polygon') throw Error('请选择一个面');
  if (feature.openPath) throw Error('开放的面无法转换为多面关系');
  const existing = multipolygonRelationsForWays(project, [featureId]);
  if (existing.length) return existing[0];
  const holes = (feature.holes || []).filter((ring) => ring.length >= 3);
  const relation = createMultipolygon(project, [featureId]);
  if (holes.length) {
    const innerIds = holes.map((ring) => ringWay(project, ring).id);
    updateMultipolygon(project, relation.id, innerIds);
    feature.holes = [];
  }
  return relation;
}

function ringWay(project, nodeIds) {
  return addFeature(project, 'relation_part', nodeIds.map((id) => ({ id, x: 0, y: 0 })));
}

/** Append a drawn ring to a relation as a real inner way. */
export function appendInnerWay(project, relationId, points) {
  if (!Array.isArray(points) || points.length < 3) throw Error('孔洞至少需要三个节点');
  const way = addFeature(project, 'relation_part', points.map(({ x, y }) => ({ x, y })));
  updateMultipolygon(project, relationId, [way.id]);
  return way;
}
