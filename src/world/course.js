import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config.js';
import { createCarvedGlyphMaterial } from '../render/materials.js';
import { markCaster } from '../render/pipeline.js';

// A small traversal course east of the bonfire: a carved start pad, a low hurdle, two gaps and
// three raised slabs. Physics, rendering and the grass mask all read the same boxes; the boss arena
// is untouched (every piece sits north of the dragon trigger line, z > 6).
const COURSE = {
  platforms: [
    { x: 2.2, z: 22.5, hx: 1.4, hz: 1.2, top: 0.08, tag: 'start', solid: false },
    { x: 4.5, z: 21.0, hx: 1.1, hz: 1.2, top: 0.55, tag: 'hurdle' },
    { x: 7.6, z: 18.5, hx: 1.4, hz: 1.4, top: 1.0, tag: 'platform' },
    { x: 10.6, z: 15.6, hx: 1.35, hz: 1.35, top: 1.7, tag: 'platform' },
    { x: 13.4, z: 18.6, hx: 1.3, hz: 1.3, top: 2.15, tag: 'platform' },
    { x: 16.6, z: 15.4, hx: 1.25, hz: 1.25, top: 2.6, tag: 'platform' },
    { x: 19.2, z: 18.4, hx: 1.2, hz: 1.2, top: 1.95, tag: 'platform' },
    { x: 21.4, z: 14.8, hx: 1.2, hz: 1.2, top: 2.7, tag: 'platform' },
    { x: 23.4, z: 17.4, hx: 1.2, hz: 1.2, top: 3.05, tag: 'summit' },
  ],
  holes: [
    { x: 7.0, z: 22.0, r: 1.1 },
    { x: 11.2, z: 19.2, r: 1.1 },
    { x: 15.0, z: 17.2, r: 1.0 },
    { x: 20.2, z: 16.4, r: 1.0 },
  ],
  checkpoints: [
    { id: 0, x: 2.2, z: 22.5, y: 0.08, label: 'Course start' },
    { id: 1, x: 7.6, z: 18.5, y: 1.0, label: 'Lower slab' },
    { id: 2, x: 10.6, z: 15.6, y: 1.7, label: 'Middle slab' },
    { id: 3, x: 13.4, z: 18.6, y: 2.15, label: 'High slab' },
    { id: 4, x: 16.6, z: 15.4, y: 2.6, label: 'South ledge' },
    { id: 5, x: 19.2, z: 18.4, y: 1.95, label: 'Drop slab' },
    { id: 6, x: 21.4, z: 14.8, y: 2.7, label: 'North ledge' },
    { id: 7, x: 23.4, z: 17.4, y: 3.05, label: 'The summit', finish: true },
  ],
};

const inBox = (x, z, p, margin = 0) => Math.abs(x - p.x) <= p.hx + margin && Math.abs(z - p.z) <= p.hz + margin;
const inHole = (x, z, h, margin = 0) => Math.hypot(x - h.x, z - h.z) < h.r + margin;

/** Bake the attributes createCarvedGlyphMaterial expects. */
function carveBox(geo) {
  const n = geo.attributes.position.count;
  const nrm = geo.attributes.normal;
  const aCol = new Float32Array(n * 3);
  const aAO = new Float32Array(n);
  const aMoss = new Float32Array(n);
  const aInk = new Float32Array(n);
  const aEdge = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const side = Math.abs(nrm.getY(i)) < 0.5;
    const c = side ? [0.07, 0.078, 0.086] : [0.16, 0.17, 0.18];
    aCol[i * 3] = c[0];
    aCol[i * 3 + 1] = c[1];
    aCol[i * 3 + 2] = c[2];
    aAO[i] = side ? 0.68 : 1;
    aMoss[i] = side ? 0.05 : 0;
    aInk[i] = side ? 0.82 : 1;
    aEdge[i] = side ? 0 : 0.35;
  }
  geo.setAttribute('aCol', new THREE.BufferAttribute(aCol, 3));
  geo.setAttribute('aAO', new THREE.BufferAttribute(aAO, 1));
  geo.setAttribute('aMoss', new THREE.BufferAttribute(aMoss, 1));
  geo.setAttribute('aInk', new THREE.BufferAttribute(aInk, 1));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(aEdge, 1));
  return geo;
}

/**
 * Build the course meshes + physics data. Returns:
 *   group, platforms, holes,
 *   groundHeightAt(x, z, fromY), grassMask(x, z)
 */
export function createCourse(U, colliders) {
  const group = new THREE.Group();
  group.name = 'course';
  const mat = createCarvedGlyphMaterial(U, {
    gain: 2.1,
    lumScale: 2.3,
    jitter: 0.5,
    inkFloor: 0.06,
    edge: 0.5,
    topGlyphs: ['.  :', '.:;,', ':;=-', '=;%:', '%=#;', '#%&='],
    viewPitch: CONFIG.camera.pitch,
  });
  const geos = [];

  for (const p of COURSE.platforms) {
    const geo = new THREE.BoxGeometry(p.hx * 2, p.top, p.hz * 2, 1, 1, 1);
    geo.clearGroups();
    geo.translate(p.x, p.top / 2, p.z);
    carveBox(geo);
    geos.push(geo);
    if (p.solid !== false) colliders.addBox(p.x, p.z, p.hx, p.hz, p.top, 0, p.tag);
  }

  if (geos.length) {
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    mesh.name = 'course-platforms';
    group.add(mesh);
    markCaster(group);
  }

  const platforms = COURSE.platforms;
  const holes = COURSE.holes;
  const checkpoints = COURSE.checkpoints;

  return {
    group,
    platforms,
    holes,
    checkpoints,
    material: mat,
    /** Ground / platform top, or null over a hole. `fromY` is the body's current foot height. */
    groundHeightAt(x, z, fromY = Infinity) {
      let best = 0;
      let onPlatform = false;
      for (const p of platforms) {
        if (!inBox(x, z, p)) continue;
        onPlatform = true;
        if (!Number.isFinite(fromY) || fromY >= p.top - 0.16) best = Math.max(best, p.top);
      }
      if (!onPlatform) {
        for (const h of holes) if (inHole(x, z, h)) return null;
      }
      return best;
    },
    /** False where grass must not grow (hole floor / platform footprints). */
    grassMask(x, z) {
      for (const h of holes) if (inHole(x, z, h, 0.3)) return false;
      for (const p of platforms) if (inBox(x, z, p, 0.25)) return false;
      return true;
    },
    /** The checkpoint under a grounded hero, or null. */
    checkpointAt(x, z, y) {
      for (const c of checkpoints) {
        if (Math.abs(y - c.y) > 0.28) continue;
        if (Math.hypot(x - c.x, z - c.z) <= 1.0) return c;
      }
      return null;
    },
  };
}
