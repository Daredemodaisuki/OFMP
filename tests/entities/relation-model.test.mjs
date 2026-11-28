import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, validateProject } = await import('../../src/editor/model/model.js');
const { serializeProject, toLayeredProject } = await import('../../src/editor/model/layered-schema.js');
const {
  featureAsMember,
  isLegacyAdminRelation,
  legacyRelationMembers,
  memberId,
  memberKey,
  normalizeMember,
  relationMembers,
} = await import('../../src/editor/model/relation-model.js');
const { relationTypeOf } = await import('../../src/editor/model/relation-catalog.js');
const { layeredProject } = await import('../../src/editor/entities/index.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function adminFixture() {
  const project = createProject();
  const place = addFeature(project, 'custom_text', points([50, 50]), { name: '青屿市' });
  const boundary = addFeature(project, 'boundary_local', points([0, 0], [100, 0], [100, 100], [0, 100], [0, 0]));
  project.relations.push({
    id: 'legacy-admin',
    type: 'administrative-boundary',
    a: place.id,
    b: boundary.id,
  });
  return { project, place, boundary, relation: project.relations[0] };
}

test('a map selection maps to OSM members but native assemblies do not', () => {
  assert.deepEqual(
    featureAsMember({ id: 'w1', geometry: 'line', nodes: ['a', 'b'] }),
    { type: 'way', ref: 'w1', role: '' },
  );
  assert.deepEqual(
    featureAsMember({ id: 'p1', geometry: 'point', nodes: ['n1'] }),
    { type: 'node', ref: 'n1', role: '' },
  );
  assert.equal(
    featureAsMember({ id: 's1', geometry: 'line', nodes: ['a'], extensions: { smartRoad: { enabled: true } } }),
    null,
  );
  assert.equal(featureAsMember({ id: 'x', geometry: 'line', nodes: [] }), null);
});

test('legacy administrative relation derives label and outer members', () => {
  const { project, place, boundary, relation } = adminFixture();
  assert.equal(isLegacyAdminRelation(relation), true);
  assert.deepEqual(relationMembers(project, relation), [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
});

test('legacy administrative relation persists a derived member mirror', () => {
  const { project, place, boundary } = adminFixture();
  const data = JSON.parse(serializeProject(project));
  const written = data.entities.osm.relations['legacy-admin'];
  assert.deepEqual(written.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(written.tags.type, 'administrative-boundary');

  const restored = validateProject(data);
  const relation = restored.relations.find((item) => item.id === 'legacy-admin');
  assert.equal(relation.a, place.id);
  assert.equal(relation.b, boundary.id);
  assert.deepEqual(relation.members, written.members);
});

test('legacy members follow the current a/b pair instead of a stale mirror', () => {
  const { project, boundary, relation } = adminFixture();
  const other = addFeature(project, 'boundary_local', points([10, 10], [20, 10], [20, 20], [10, 20], [10, 10]));
  relation.members = [{ type: 'way', ref: 'stale-boundary', role: 'outer' }];
  relation.b = other.id;

  const data = JSON.parse(serializeProject(project));
  const written = data.entities.osm.relations['legacy-admin'].members;
  assert.equal(written.some((member) => member.ref === 'stale-boundary'), false);
  assert.deepEqual(written.find((member) => member.type === 'way'), {
    type: 'way', ref: other.id, role: 'outer',
  });
  assert.notEqual(other.id, boundary.id);
});

test('general relations keep explicit members and tags through a file round trip', () => {
  const project = createProject();
  const outer = addFeature(project, 'building', points([0, 0], [10, 0], [10, 10], [0, 10]));
  const inner = addFeature(project, 'building', points([2, 2], [4, 2], [4, 4], [2, 4]));
  project.relations.push({
    id: 'mp-1',
    tags: { type: 'multipolygon', natural: 'water' },
    members: [
      { type: 'way', ref: outer.id, role: 'outer' },
      { type: 'way', ref: inner.id, role: 'inner' },
    ],
  });

  const data = JSON.parse(serializeProject(project));
  assert.deepEqual(data.entities.osm.relations['mp-1'].members, project.relations[0].members);

  const restored = validateProject(data).relations.find((item) => item.id === 'mp-1');
  assert.deepEqual(restored.members, project.relations[0].members);
  assert.deepEqual(restored.tags, { type: 'multipolygon', natural: 'water' });
});

test('the OSM projection exposes the derived legacy members without mutating the project', () => {
  const { project, place, boundary } = adminFixture();
  const before = JSON.stringify(project);
  const relation = layeredProject(project).entities.osm.relations['legacy-admin'];
  assert.equal(relation.legacy, true);
  assert.deepEqual(relation.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(JSON.stringify(project), before);
});

test('members accept bare ids and EntityRefs through one normal form', () => {
  assert.deepEqual(normalizeMember({ ref: 'osm:way:w1' }), { type: 'way', ref: 'w1', role: '' });
  assert.deepEqual(normalizeMember({ type: 'node', ref: 'n1', role: 'label' }), {
    type: 'node', ref: 'n1', role: 'label',
  });
  assert.equal(normalizeMember({ type: 'ofmp', ref: 'x' }), null);
  assert.equal(memberKey({ type: 'way', ref: 'osm:way:w1' }), 'way:w1');
  assert.equal(memberId({ type: 'way', ref: 'osm:way:w1' }), 'w1');
  assert.equal(isLegacyAdminRelation({ id: 'r', type: 'route', tags: { type: 'route' } }), false);
});

test('legacy members tolerate a place without a node array and keep the boundary', () => {
  const project = { features: [{ id: 'place' }, { id: 'boundary', geometry: 'line' }] };
  assert.deepEqual(legacyRelationMembers(project, { a: 'place', b: 'boundary' }), [
    { type: 'way', ref: 'boundary', role: 'outer' },
  ]);
  assert.deepEqual(
    legacyRelationMembers({ features: [{ id: 'place', nodes: [] }] }, { a: 'place' }),
    [],
  );
  assert.deepEqual(
    legacyRelationMembers({ features: [{ id: 'place', nodes: 'not-an-array' }] }, { a: 'place' }),
    [],
  );
});

test('legacy administrative identity wins over a conflicting tags.type', () => {
  const relation = {
    id: 'mixed',
    type: 'administrative-boundary',
    tags: { type: 'multipolygon' },
    a: 'place',
    b: 'boundary',
  };
  assert.equal(isLegacyAdminRelation(relation), true);
  assert.equal(relationTypeOf(relation), 'administrative-boundary');
  assert.equal(isLegacyAdminRelation({ id: 'route', tags: { type: 'route' } }), false);
});

test('saving a flat v5 project upgrades legacy relations to a member mirror', () => {
  const { project } = adminFixture();
  project.schemaVersion = 5;
  project.dataModelVersion = 1;
  const layered = toLayeredProject(project);
  assert.equal(layered.schemaVersion, 6);
  assert.equal(layered.entities.osm.relations['legacy-admin'].members.length, 2);
});

test('opening a flat v5 project yields runtime relations with the member mirror', () => {
  const { project, place, boundary } = adminFixture();
  const flat = JSON.parse(JSON.stringify(project));
  flat.schemaVersion = 5;
  delete flat.dataModelVersion;

  const runtime = validateProject(flat);
  const relation = runtime.relations.find((item) => item.id === 'legacy-admin');
  assert.deepEqual(relation.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(relation.a, place.id);
  assert.equal(relation.b, boundary.id);
});
