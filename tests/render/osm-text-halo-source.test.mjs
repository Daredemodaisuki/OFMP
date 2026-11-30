import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { categories, createProject } from '../../src/editor/model/model.js';
import { resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const sourceDirectory = new URL('../../test-fixtures/osm-carto-source/', import.meta.url);
if (!fs.existsSync(sourceDirectory)) {
  test('OSM source comparison', { skip: 'OSM Carto source fixtures are unavailable' }, () => {});
} else {
  const { sourceHalo } = await import('../../scripts/audit/osm-text-halos.mjs');
  test('every OSM layer and integer zoom resolves the halo specified by the official MSS',()=>{
    const p=createProject(), failures=[];
    for(const c of categories)for(let z=0;z<=24;z++) {
      const expected=sourceHalo(c,z);if(!expected)continue;
      const actual=resolvedTextStyle(p,{category:c.id,geometry:c.geometry,style:{}},z);
      if(expected.haloColor!=null && actual.haloColor!==expected.haloColor)failures.push(`${c.id} z${z}: ${actual.haloColor} -> ${expected.haloColor}`);
      if(Number.isFinite(expected.haloPx)&&actual.haloPx!==expected.haloPx)failures.push(`${c.id} z${z}: radius ${actual.haloPx} -> ${expected.haloPx}`);
    }
    assert.deepEqual(failures,[]);
  });
}
