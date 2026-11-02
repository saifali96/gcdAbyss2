import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLAG, createAsciiObjectMaterial } from '../render/materials.js';
import { markCaster } from '../render/pipeline.js';

// A small traversal course east of the bonfire: a low hurdle, two gaps and three raised
// slabs. It is deliberately built from plain boxes so the physics data (platform boxes + hole
// circles) is the same data the renderer and the grass mask read. The boss arena is untouched;
// every piece sits north of the dragon trigger line (z > 6).
const COURSE = {
  platforms: [
    { x: 4.5, z: 21.0, hx: 1.1, hz: 1.2, top: 0.55, tag: 'hurdle' },
    { x: 8.0, z: 18.5, hx: 1.5, hz: 1.5, top: 1.0, tag: 'platform' },
    { x: 11.2, z: 15.8, hx: 1.5, hz: 1.5, top: 1.7, tag: 'platform' },
    { x: 14.0, z: 18.6, hx: 1.5, hz: 1.5, top: 2.15, tag: 'platform' },
  ],
  holes: [
    { x: 7.0, z: 22.0, r: 1.1 },
    { x: 11.2, z: 19.2, r: 1.1 },
  ],
};

const inBox = (x, z, p, margin = 0) => Math.abs(x - p.x) <= p.hx + margin && Math.abs(z - p.z) <= p.hz + margin;
const inHole = (x, z, h, margin = 0) => Math.hypot(x - h.x, z - h.z) < h.r + margin;

/** Bake the attributes createAsciiObjectMaterial expects (same contract as forest.paint). */
function paintBox(geo) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const n = pos.count;
  const aCol = new Float32Array(n * 3);
  const aFlag = new Float32Array(n).fill(FLAG.STONE);
  const aSway = new Float32Array(n);
  const aAO = new Float32Array(n).fill(0.92);
  for (let i = 0; i < n; i++) {
    const ny = Math.abs(nrm.getY(i));
    const side = ny < 0.5;
    const c = side ? [0.045, 0.05, 0.048] : [0.1, 0.11, 0.1];
    const ao = side ? 0.65 : 0.95;
    aCol[i * 3] = c[0];
    aCol[i * 3 + 1] = c[1];
    aCol[i * 3 + 2] = c[2];
    aAO[i] = ao;
  }
  geo.setAttribute('aCol', new THREE.BufferAttribute(aCol, 3));
  geo.setAttribute('aFlag', new THREE.BufferAttribute(aFlag, 1));
  geo.setAttribute('aSway', new THREE.BufferAttribute(aSway, 1));
  geo.setAttribute('aAO', new THREE.BufferAttribute(aAO, 1));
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
  const mat = createAsciiObjectMaterial(U, { side: THREE.DoubleSide });
  const geos = [];

  for (const p of COURSE.platforms) {
    const geo = new THREE.BoxGeometry(p.hx * 2, p.top, p.hz * 2, 1, 1, 1);
    geo.clearGroups();
    geo.translate(p.x, p.top / 2, p.z);
    paintBox(geo);
    geos.push(geo);
    colliders.addBox(p.x, p.z, p.hx, p.hz, p.top, 0, p.tag);
  }

  if (geos.length) {
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    mesh.name = 'course-platforms';
    group.add(mesh);
    markCaster(group);
  }

  const platforms = COURSE.platforms;
  const holes = COURSE.holes;

  return {
    group,
    platforms,
    holes,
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
  };
}
