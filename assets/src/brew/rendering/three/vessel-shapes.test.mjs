import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { dripperFillLevels, radiusAt, visualEquipment } from '../equipment-visuals.ts';
import { createScene } from './scene.ts';
import { createVessel } from './vessels.ts';
import { createCoffee, updateCoffee } from './coffee-visuals.ts';
import { createStream, updateStream } from './pour-stream.ts';
import { filterWall, POUR_ORIGIN, serverFootY, serverShell } from './vessel-shapes.ts';
import { glassMaterial } from './vessel-materials.ts';

const v60 = visualEquipment({ dripper: { model: 'Hario V60' } });

test('a normal V60 bed and two different pool masses leave visible headroom', () => {
  const settings = { coffeeG: 15, retainedFraction: 0.6, bloom: 0.7 };
  const dry = dripperFillLevels(v60, settings);
  const shallow = dripperFillLevels(v60, { ...settings, pooledG: 18 });
  const deep = dripperFillLevels(v60, { ...settings, pooledG: 38 });

  assert.equal(dry.surfaceY, dry.bedY);
  assert.ok(dry.bedY > v60.dripper.floorY);
  assert.ok(shallow.surfaceY > dry.bedY);
  assert.ok(deep.surfaceY > shallow.surfaceY);
  assert.ok(deep.surfaceY < v60.dripper.rimY - 0.25);
});

test('all named vessels build finite meshes under a bounded mobile geometry budget', () => {
  assert.equal(typeof createScene, 'function');

  const paperMap = new THREE.Texture();

  for (const model of [
    'Hario V60',
    'Origami',
    'UD71',
    'Timemore Crystal Eye',
    'CAFEC Deep 27',
    'Generic'
  ]) {
    for (const vessel of ['Glass carafe', 'Glass beaker', 'Ceramic server']) {
      const profile = visualEquipment({ dripper: { model }, server: { model: vessel } });
      const group = createVessel(profile, { paperMap });
      let vertices = 0;

      group.traverse((object) => {
        if (!object.isMesh) return;
        const geometry = object.geometry;
        vertices += geometry.attributes.position.count;

        assert.ok(geometry.attributes.position.array.every(Number.isFinite), model);
        assert.ok(geometry.attributes.normal.array.every(Number.isFinite), model);

        geometry.dispose();
        object.material.dispose();
      });

      assert.ok(vertices > 3_000 && vertices < 18_000, model);
      assert.equal(group.userData.paperMaterial.map, paperMap);
    }
  }

  paperMap.dispose();
});

test('collector glass preserves transmission on desktop and inexpensive blending on mobile', () => {
  const desktop = glassMaterial('clear', true, 0.045, 'collector');
  const mobile = glassMaterial('clear', false, 0.045, 'collector');
  const brewer = glassMaterial('clear', false);

  assert.ok(desktop.transmission > 0.9);
  assert.equal(desktop.transparent, false);
  assert.equal(mobile.transmission, 0);
  assert.equal(mobile.transparent, true);
  assert.notEqual(mobile.customProgramCacheKey(), brewer.customProgramCacheKey());

  for (const material of [desktop, mobile, brewer]) material.dispose();
});

test('the ceramic flange has its own bounded occlusion gradient without changing the body', () => {
  const paperMap = new THREE.Texture();
  const group = createVessel(v60, { paperMap });
  const shaded = group.children.filter(
    (object) => object.isMesh && object.geometry.attributes.color
  );

  assert.equal(shaded.length, 1);
  assert.equal(shaded[0].material.vertexColors, true);
  const colors = shaded[0].geometry.attributes.color.array;
  const min = Math.min(...colors);
  const max = Math.max(...colors);

  assert.ok(min > 0 && max < 1 && max - min > 0.2);
  assert.ok(colors.every(Number.isFinite));
  assert.ok(
    group.children.some(
      (object) => object.isMesh && object.material.clearcoat > 0 && !object.material.vertexColors
    )
  );

  group.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    object.material.dispose();
  });
  paperMap.dispose();
});

test('the contact shadow height can follow each server heel', () => {
  for (const model of ['Glass carafe', 'Glass beaker', 'Ceramic server']) {
    const { server } = visualEquipment({ server: { model } });
    const geometry = serverShell(server);
    geometry.computeBoundingBox();

    assert.ok(Math.abs(geometry.boundingBox.min.y - serverFootY(server)) < 1e-6);
    geometry.dispose();
  }
});

test('the metal spout and jet meet at the same nozzle point and hide between pours', () => {
  const stream = createStream();
  const coffee = createCoffee(v60, new THREE.Texture());
  const liquid = updateCoffee(coffee, { coffeeG: 15, pooledG: 18 });
  updateStream(stream, { t: 17, stream: 0.4 }, liquid, v60.dripper);

  const nozzle = stream.spout.children[0].position;

  assert.deepEqual(nozzle.toArray(), [...POUR_ORIGIN]);
  assert.equal(stream.spout.visible, true);
  assert.equal(stream.stream.visible, true);

  updateStream(stream, { t: 18, stream: 0 }, liquid, v60.dripper);

  assert.equal(stream.spout.visible, false);
  assert.equal(stream.stream.visible, false);
});

test('paper clears the ceramic ribs and rendered coffee remains inside the paper', () => {
  for (const model of ['Hario V60', 'Origami', 'UD71', 'Timemore Crystal Eye', 'CAFEC Deep 27']) {
    const profile = visualEquipment({ dripper: { model } });
    const geometry = filterWall(profile.dripper, profile.pleats);
    const points = geometry.attributes.position;

    for (let i = 0; i < points.count; i++) {
      const radius = Math.hypot(points.getX(i), points.getZ(i));
      const interior = radiusAt(profile.dripper.contour, points.getY(i));

      assert.ok(interior - radius > 0.04, `${model} filter clearance`);
    }

    const fill = dripperFillLevels(profile, { coffeeG: 15, pooledG: 12 });

    assert.ok(fill.inset > (profile.pleats ? 0.094 : 0.045));

    geometry.dispose();
  }
});

test('display capacity is explicit and busy drainage blends into continuous threads', () => {
  const full = dripperFillLevels(v60, { coffeeG: 15, pooledG: 5000 });

  assert.equal(full.displayCapped, true);
  assert.ok(full.surfaceY < v60.dripper.rimY);

  const coffee = createCoffee(v60, new THREE.Texture());
  const normal = updateCoffee(coffee, { coffeeG: 15, pooledG: 12, drainedG: 48 });

  assert.equal(normal.displayCapped, false);

  const fullServer = updateCoffee(coffee, { coffeeG: 15, drainedG: 5000 });

  assert.equal(fullServer.displayCapped, true);

  const stream = createStream();
  updateStream(stream, { t: 1, drain: 1, drainDropProgress: 2 }, normal, v60.dripper);

  assert.equal(stream.drops.visible, true);
  assert.equal(stream.drainThreads.visible, false);

  updateStream(stream, { t: 2, drain: 5, drainDropProgress: 3 }, normal, v60.dripper);

  assert.equal(stream.drops.visible, false);
  assert.equal(stream.drainThreads.visible, true);

  updateStream(stream, { t: 3, drain: 0 }, normal, v60.dripper);

  assert.equal(stream.drainThreads.visible, false);
});
