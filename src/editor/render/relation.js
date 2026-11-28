import { pointInPolygon } from '../geometry/line-math.js';
import { relationTypeOf } from '../model/relation-catalog.js';
import { memberId, relationMembers } from '../model/relation-model.js';
import { esc } from './render.js';

const DEFAULT_COLORS = {
  multipolygon: '#3b7dd8',
  boundary: '#8a5a8f',
  'administrative-boundary': '#8a5a8f',
  route: '#d9480f',
  restriction: '#c92a2a',
};

const geometryCache = new WeakMap();
const cacheFor = (project) => {
  let cache = geometryCache.get(project);
  if (!cache) geometryCache.set(project, (cache = new Map()));
  return cache;
};

const featureOf = (project, id) => (project?.features || []).find((feature) => feature.id === id) || null;
const nodeOf = (project, id) => project?.nodes?.[id] || null;

const wayNodeIds = (project, member) => {
  if (member?.type !== 'way') return null;
  const feature = featureOf(project, memberId(member));
  return feature && Array.isArray(feature.nodes) ? feature.nodes : null;
};

const toPoints = (project, ids) =>
  (ids || []).map((id) => nodeOf(project, id)).filter(Boolean);

/**
 * Stitch way node chains into closed rings. Branches are reported rather than
 * silently guessed: OSM rings can be malformed and must stay inspectable.
 */
export function stitchChains(chains) {
  const rings = [];
  const open = [];
  const branched = [];
  const used = new Set();

  for (let index = 0; index < chains.length; index++) {
    if (used.has(index)) continue;
    used.add(index);
    const ring = [...chains[index]];
    while (ring.length > 1 && ring[0] !== ring[ring.length - 1]) {
      const end = ring[ring.length - 1];
      const next = [];
      for (let other = 0; other < chains.length; other++) {
        if (used.has(other)) continue;
        const chain = chains[other];
        if (chain.length < 2) continue;
        if (chain[0] === end) next.push({ index: other, part: chain.slice(1) });
        else if (chain[chain.length - 1] === end)
          next.push({ index: other, part: chain.slice(0, -1).reverse() });
      }
      if (!next.length) break;
      if (next.length > 1) branched.push(end);
      const pick = next[0];
      used.add(pick.index);
      ring.push(...pick.part);
    }
    if (ring.length > 2 && ring[0] === ring[ring.length - 1]) rings.push(ring);
    else if (ring.length > 1) open.push(ring);
  }
  return { rings, open, branched };
}

const ringArea = (points) => {
  let area = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++)
    area += points[j].x * points[i].y - points[i].x * points[j].y;
  return area / 2;
};

const roleChains = (project, members, role) => {
  const chains = [];
  for (const member of members) {
    const wanted = role === 'outer' ? member.role === 'outer' || !member.role : member.role === role;
    if (!wanted || member.type !== 'way') continue;
    const ids = wayNodeIds(project, member);
    if (ids && ids.length > 1) chains.push([...ids]);
  }
  return chains;
};

function multipolygonGeometry(project, members) {
  const outer = stitchChains(roleChains(project, members, 'outer'));
  const inner = stitchChains(roleChains(project, members, 'inner'));
  const rings = outer.rings.map((nodes) => ({ nodes, holes: [] }));
  const unassignedInners = [];

  for (const hole of inner.rings) {
    const probe = toPoints(project, hole)[0];
    if (!probe) continue;
    let target = null;
    let targetArea = Infinity;
    for (const ring of rings) {
      const points = toPoints(project, ring.nodes);
      if (points.length < 3 || !pointInPolygon(probe, points)) continue;
      const area = Math.abs(ringArea(points));
      if (area < targetArea) {
        targetArea = area;
        target = ring;
      }
    }
    if (target) target.holes.push(hole);
    else unassignedInners.push(hole);
  }

  return {
    kind: 'multipolygon',
    rings,
    open: [...outer.open, ...inner.open],
    branched: [...new Set([...outer.branched, ...inner.branched])],
    unassignedInners,
    error: outer.rings.length ? null : 'no-outer',
  };
}

function pathGeometry(project, members) {
  const paths = [];
  const points = [];
  for (const member of members) {
    if (member.type === 'way') {
      const ids = wayNodeIds(project, member);
      if (ids && ids.length > 1) paths.push({ role: member.role || '', nodes: ids });
    } else if (member.type === 'node') {
      const point = nodeOf(project, memberId(member));
      if (point) points.push({ role: member.role || '', node: memberId(member), point });
    }
  }
  return { kind: 'path', paths, points };
}

const endpointNear = (project, ids, reference) => {
  if (!ids || !reference) return null;
  const candidates = [nodeOf(project, ids[0]), nodeOf(project, ids[ids.length - 1])].filter(Boolean);
  return candidates.reduce(
    (best, point) => (!best || Math.hypot(point.x - reference.x, point.y - reference.y) <
      Math.hypot(best.x - reference.x, best.y - reference.y) ? point : best),
    null,
  );
};

function restrictionGeometry(project, members) {
  const via = members.find((member) => member.role === 'via' && member.type === 'node');
  const viaPoint = via ? nodeOf(project, memberId(via)) : null;
  const fromWay = members.find((member) => member.role === 'from' && member.type === 'way');
  const toWay = members.find((member) => member.role === 'to' && member.type === 'way');
  return {
    kind: 'restriction',
    viaPoint,
    from: endpointNear(project, fromWay && wayNodeIds(project, fromWay), viaPoint),
    to: endpointNear(project, toWay && wayNodeIds(project, toWay), viaPoint),
  };
}

/**
 * Resolve relation geometry from member ways/nodes. `revision` enables a small
 * cache keyed by revision + member order; callers that omit it always rebuild.
 */
export function relationGeometry(project, relation, { revision = null } = {}) {
  if (!relation?.id) return null;
  const members = relationMembers(project, relation);
  const key = revision === null ? null : `${revision}|${relation.id}|${JSON.stringify(members)}`;
  if (key) {
    const hit = cacheFor(project).get(key);
    if (hit) return hit;
  }
  const type = relationTypeOf(relation);
  let geometry;
  if (type === 'multipolygon') geometry = multipolygonGeometry(project, members);
  else if (type === 'restriction') geometry = restrictionGeometry(project, members);
  else geometry = pathGeometry(project, members);
  geometry.type = type;
  if (key) {
    const cache = cacheFor(project);
    if (cache.size > 2000) cache.clear();
    cache.set(key, geometry);
  }
  return geometry;
}

function relationStyle(project, type, relation) {
  const key = type === 'administrative-boundary' ? 'relation_boundary' : `relation_${type}`;
  const style = project?.styles?.[key] || {};
  const own = relation?.style || {};
  return {
    color: own.color || style.color || DEFAULT_COLORS[type] || '#6b7280',
    widthPx: own.widthPx || style.widthPx || 2,
    dashed: type === 'boundary' || type === 'administrative-boundary',
  };
}

const ringPath = (project, ids) => {
  const points = toPoints(project, ids);
  if (points.length < 3) return '';
  return `M${points.map((point) => `${point.x} ${point.y}`).join('L')}Z`;
};

function pathMarkup(project, geometry, common, color, scale, selected) {
  const lines = geometry.paths.map((path) => {
    const points = toPoints(project, path.nodes);
    if (points.length < 2) return '';
    return `<polyline points="${points.map((point) => `${point.x},${point.y}`).join(' ')}" ${common}/>`;
  });
  const dots = geometry.points.map((item) =>
    `<circle cx="${item.point.x}" cy="${item.point.y}" r="${(selected ? 5 : 3.5) / scale}" fill="${esc(color)}" stroke="#ffffff" stroke-width="${1 / scale}"/>`,
  );
  return lines.join('') + dots.join('');
}

function labelMarkup(project, relation, geometry, scale) {
  const labels = geometry.points.filter((item) => item.role === 'label' || item.role === 'admin_centre');
  return labels.map((item) => {
    const feature = (project?.features || []).find(
      (candidate) => candidate.geometry === 'point' && candidate.nodes?.[0] === item.node,
    );
    const text = relation.tags?.name || relation.name || feature?.name || feature?.tags?.name;
    if (!text) return '';
    return `<text x="${item.point.x}" y="${item.point.y - 8 / scale}" font-size="${13 / scale}" fill="#333333" stroke="#ffffff" stroke-width="${3 / scale}" paint-order="stroke" text-anchor="middle">${esc(text)}</text>`;
  }).join('');
}

function restrictionMarkup(geometry, common, color, scale, selected) {
  if (!geometry.viaPoint) return '';
  const { x, y } = geometry.viaPoint;
  const radius = (selected ? 8 : 6) / scale;
  const links = [geometry.from, geometry.to]
    .filter(Boolean)
    .map((point) => `<line x1="${x}" y1="${y}" x2="${point.x}" y2="${point.y}" ${common} stroke-dasharray="${4 / scale} ${3 / scale}" opacity=".7"/>`)
    .join('');
  return `${links}<circle cx="${x}" cy="${y}" r="${radius}" fill="#ffffff" stroke="${esc(color)}" stroke-width="${2 / scale}"/>` +
    `<path d="M${x - radius * 0.45} ${y - radius * 0.45}L${x + radius * 0.45} ${y + radius * 0.45}M${x + radius * 0.45} ${y - radius * 0.45}L${x - radius * 0.45} ${y + radius * 0.45}" stroke="${esc(color)}" stroke-width="${1.8 / scale}" stroke-linecap="round"/>`;
}

/** SVG overlay markup for one relation. Coordinates use project metres. */
export function relationMarkup(project, relation, { scale = 1, selected = false, revision = null } = {}) {
  const geometry = relationGeometry(project, relation, { revision });
  if (!geometry) return '';
  const style = relationStyle(project, geometry.type, relation);
  const color = selected ? '#e8590c' : style.color;
  const width = ((style.widthPx || 2) / scale) * (selected ? 1.7 : 1);
  const dash = style.dashed && !selected
    ? ` stroke-dasharray="${7 / scale} ${4 / scale}"`
    : '';
  const common = `fill="none" stroke="${esc(color)}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"${dash}`;
  let body = '';

  if (geometry.kind === 'multipolygon') {
    const path = [
      ...geometry.rings.map((ring) => ringPath(project, ring.nodes)),
      ...geometry.rings.flatMap((ring) => ring.holes.map((hole) => ringPath(project, hole))),
    ].join('');
    if (path)
      body = `<path d="${path}" fill="${esc(color)}" fill-opacity="${selected ? 0.28 : 0.16}" fill-rule="evenodd" stroke="${esc(color)}" stroke-width="${width}" stroke-linejoin="round"/>`;
    for (const chain of geometry.open) body += pathMarkup(project, { paths: [{ nodes: chain }], points: [] }, common, color, scale, selected);
  } else if (geometry.kind === 'restriction') {
    body = restrictionMarkup(geometry, common, color, scale, selected);
  } else {
    body = pathMarkup(project, geometry, common, color, scale, selected);
    body += labelMarkup(project, relation, geometry, scale);
  }

  return `<g data-relation-id="${esc(relation.id)}" pointer-events="none">${body}</g>`;
}

/** Overlay markup for every relation, with the selected ones emphasized. */
export function relationLayerMarkup(project, { scale = 1, selectedIds = [], revision = null } = {}) {
  const relations = project?.relations || [];
  if (!relations.length) return '';
  const selected = new Set(selectedIds);
  return relations
    .map((relation) => relationMarkup(project, relation, {
      scale,
      selected: selected.has(relation.id),
      revision,
    }))
    .join('');
}

const segmentDistance = (q, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (!length2) return Math.hypot(q.x - a.x, q.y - a.y);
  const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / length2));
  return Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
};

const chainDistance = (project, ids, q) => {
  const points = toPoints(project, ids);
  if (points.length === 1) return Math.hypot(points[0].x - q.x, points[0].y - q.y);
  let best = Infinity;
  for (let i = 1; i < points.length; i++)
    best = Math.min(best, segmentDistance(q, points[i - 1], points[i]));
  return best;
};

function geometryDistance(project, geometry, q) {
  if (geometry.kind === 'multipolygon') {
    const inside = geometry.rings.some((ring) => {
      const outer = toPoints(project, ring.nodes);
      if (outer.length < 3 || !pointInPolygon(q, outer)) return false;
      return !ring.holes.some((hole) => pointInPolygon(q, toPoints(project, hole)));
    });
    if (inside) return 0;
    let best = Infinity;
    for (const ring of geometry.rings) {
      best = Math.min(best, chainDistance(project, ring.nodes, q));
      for (const hole of ring.holes) best = Math.min(best, chainDistance(project, hole, q));
    }
    for (const chain of geometry.open) best = Math.min(best, chainDistance(project, chain, q));
    return best;
  }
  if (geometry.kind === 'restriction')
    return geometry.viaPoint
      ? Math.hypot(geometry.viaPoint.x - q.x, geometry.viaPoint.y - q.y)
      : Infinity;
  let best = Infinity;
  for (const path of geometry.paths) best = Math.min(best, chainDistance(project, path.nodes, q));
  for (const item of geometry.points) best = Math.min(best, Math.hypot(item.point.x - q.x, item.point.y - q.y));
  return best;
}

/**
 * Nearest relation under a project-space point. Ordinary objects are expected
 * to be resolved by the caller first; this is the fallback hit layer.
 */
export function hitRelation(project, q, { tolerance = 0, revision = null } = {}) {
  let best = null;
  for (const relation of project?.relations || []) {
    const geometry = relationGeometry(project, relation, { revision });
    const distance = geometryDistance(project, geometry, q);
    if (!Number.isFinite(distance) || distance > tolerance) continue;
    if (!best || distance < best.distance) best = { relationId: relation.id, distance };
  }
  return best;
}

export function relationBounds(project, relation, { revision = null } = {}) {
  const geometry = relationGeometry(project, relation, { revision });
  const points = [];
  const collect = (ids) => {
    for (const point of toPoints(project, ids)) points.push(point);
  };
  if (geometry.kind === 'multipolygon') {
    for (const ring of geometry.rings) {
      collect(ring.nodes);
      for (const hole of ring.holes) collect(hole);
    }
    for (const chain of geometry.open) collect(chain);
  } else if (geometry.kind === 'path') {
    for (const path of geometry.paths) collect(path.nodes);
    for (const item of geometry.points) points.push(item.point);
  } else if (geometry.kind === 'restriction') {
    for (const point of [geometry.viaPoint, geometry.from, geometry.to]) if (point) points.push(point);
  }
  if (!points.length) return null;
  return points.reduce(
    (box, point) => ({
      x: Math.min(box.x, point.x),
      y: Math.min(box.y, point.y),
      x2: Math.max(box.x2, point.x),
      y2: Math.max(box.y2, point.y),
    }),
    { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity },
  );
}
