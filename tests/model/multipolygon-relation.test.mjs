import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

import { createProject, addFeature } from '../../src/editor/model/model.js';
import { relationTypeOf } from '../../src/editor/model/relation-catalog.js';
import { areaContains, areaRings } from '../../src/editor/geometry/area-rings.js';
import {
  appendInnerWay,
  convertFeatureToMultipolygon,
  createMultipolygon,
  relationAreaFeature,
  updateMultipolygon,
  wayRingNodes,
} from '../../src/editor/relation/multipolygon.js';

/** Drawn area: the closing edge back to the first node stays implicit. */
function drawnArea(project, category, points) {
  return addFeature(project, category, points);
}

function closed(project, category, points, extra = {}) {
  const feature = addFeature(project, category, points, extra);
  feature.nodes = [...feature.nodes, feature.nodes[0]];
  return feature;
}

const roles = (relation) => Object.fromEntries(
  relation.members.map((member) => [member.ref, member.role]),
);

function square(x, y, size) {
  return [
    { x, y }, { x: x + size, y },
    { x: x + size, y: y + size }, { x, y: y + size },
  ];
}

test('drawn areas close implicitly, without a duplicated last node', () => {
  const project = createProject();
  const outer = drawnArea(project, 'water', square(0, 0, 20));
  assert.notEqual(outer.nodes[0], outer.nodes.at(-1), 'fixture really is implicit');
  const inner = drawnArea(project, 'water', square(5, 5, 10));
  assert.deepEqual(wayRingNodes(outer).at(-1), wayRingNodes(outer)[0]);
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
});

test('an open face is still rejected', () => {
  const project = createProject();
  const open = drawnArea(project, 'water', square(0, 0, 20));
  open.openPath = true;
  assert.throws(() => createMultipolygon(project, [open.id]), /未闭合/);
});

test('an open line is still rejected', () => {
  const project = createProject();
  const open = addFeature(project, 'street', [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 5 },
  ]);
  assert.equal(open.geometry, 'line');
  assert.throws(() => createMultipolygon(project, [open.id]), /未闭合/);
});

test('createMultipolygon assigns outer and inner roles and keeps ways', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.equal(relationTypeOf(relation), 'multipolygon');
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
  assert.equal(project.features.length, 2, 'ways stay as first-class features');
});

test('disjoint rings are all outer; an inner belongs to the containing ring', () => {
  const project = createProject();
  const outerA = closed(project, 'water', square(0, 0, 10));
  const outerB = closed(project, 'water', square(20, 0, 10));
  const innerA = closed(project, 'water', square(2, 2, 4));
  const relation = createMultipolygon(project, [outerA.id, outerB.id, innerA.id]);
  assert.deepEqual(roles(relation), {
    [outerA.id]: 'outer',
    [outerB.id]: 'outer',
    [innerA.id]: 'inner',
  });
});

test('nested rings alternate outer, inner, outer (island inside a hole)', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(3, 3, 14));
  const island = closed(project, 'water', square(6, 6, 8));
  const relation = createMultipolygon(project, [outer.id, inner.id, island.id]);
  assert.deepEqual(roles(relation), {
    [outer.id]: 'outer',
    [inner.id]: 'inner',
    [island.id]: 'outer',
  });
});

test('a degenerate ring with fewer than three nodes is rejected', () => {
  const project = createProject();
  const line = addFeature(project, 'water', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.throws(() => createMultipolygon(project, [line.id]), /闭合/);
});

test('area tags move to the relation while linear tags stay on the ways', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  outer.tags = { natural: 'water', source: 'survey', name: '西湖' };
  inner.tags = { natural: 'water' };
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.equal(relation.tags.natural, 'water');
  assert.equal(relation.tags.name, '西湖');
  assert.equal(relation.tags.type, 'multipolygon');
  assert.deepEqual(outer.tags, { source: 'survey' });
  assert.equal(inner.tags, undefined);
});

test('updateMultipolygon adds a new inner way and recomputes roles', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const relation = createMultipolygon(project, [outer.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer' });
  const inner = closed(project, 'water', square(5, 5, 10));
  updateMultipolygon(project, relation.id, [inner.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
});

test('a way already claimed by another multipolygon is rejected', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  createMultipolygon(project, [outer.id]);
  const other = closed(project, 'water', square(30, 0, 10));
  assert.throws(() => createMultipolygon(project, [outer.id, other.id]), /已属于多面关系/);
});

test('areaRings and areaContains agree for a hole feature and its relation', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  const relation = createMultipolygon(project, [outer.id, inner.id]);

  const feature = {
    id: 'flat',
    geometry: 'polygon',
    nodes: outer.nodes,
    holes: [inner.nodes],
  };
  const flatRings = areaRings(project, feature);
  const relationRings = areaRings(project, relation);
  assert.deepEqual(flatRings.map((ring) => ring.role), ['outer', 'inner']);
  assert.deepEqual(relationRings.map((ring) => ring.role).sort(), ['inner', 'outer']);

  assert.equal(areaContains(project, feature, { x: 2, y: 2 }), true);
  assert.equal(areaContains(project, relation, { x: 2, y: 2 }), true);
  assert.equal(areaContains(project, feature, { x: 10, y: 10 }), false);
  assert.equal(areaContains(project, relation, { x: 10, y: 10 }), false);
});

test('convertFeatureToMultipolygon reuses the drawn area as the outer way', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  assert.equal(relationTypeOf(relation), 'multipolygon');
  assert.deepEqual(roles(relation), { [lake.id]: 'outer' });
  assert.equal(project.features.includes(lake), true, 'the area keeps its identity');
  assert.equal(convertFeatureToMultipolygon(project, lake.id), relation, 'conversion is idempotent');
});

test('convertFeatureToMultipolygon migrates legacy holes into inner ways', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const hole = drawnArea(project, 'water', square(5, 5, 10));
  lake.holes = [hole.nodes];
  const relation = convertFeatureToMultipolygon(project, lake.id);
  assert.equal(roles(relation)[lake.id], 'outer');
  const innerWays = relation.members.filter((member) => member.role === 'inner').map((m) => m.ref);
  assert.equal(innerWays.length, 1);
  assert.deepEqual(lake.holes, [], 'legacy hole data is cleared after migration');
  const area = relationAreaFeature(project, relation);
  assert.equal(area.holes.length, 1);
  assert.equal(area.nodes.length, 4, 'relation area uses implicit closure');
});

test('appendInnerWay adds a real closed way as an inner ring', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const way = appendInnerWay(project, relation.id, square(5, 5, 10));
  assert.equal(way.category, 'relation_part');
  assert.equal(way.geometry, 'polygon');
  assert.deepEqual(roles(relation), { [lake.id]: 'outer', [way.id]: 'inner' });
  appendInnerWay(project, relation.id, square(2, 2, 4));
  assert.equal(relation.members.filter((member) => member.role === 'inner').length, 2);
});

test('relationAreaFeature validates against the outer that contains the probe', () => {
  const project = createProject();
  const outerA = drawnArea(project, 'water', square(0, 0, 10));
  const outerB = drawnArea(project, 'water', square(20, 0, 10));
  const relation = createMultipolygon(project, [outerA.id, outerB.id]);
  const areaA = relationAreaFeature(project, relation, { x: 2, y: 2 });
  const areaB = relationAreaFeature(project, relation, { x: 22, y: 2 });
  assert.deepEqual(areaA.nodes, outerA.nodes);
  assert.deepEqual(areaB.nodes, outerB.nodes);
  assert.equal(areaB.holes.length, 0);
});
