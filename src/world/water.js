import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config.js';
import { mulberry32, range } from '../core/rng.js';
import { createCarvedGlyphMaterial } from '../render/materials.js';
import { gi } from '../render/glyphs.js';
import { markCaster } from '../render/pipeline.js';

// Moonlit pond (boss arena): a real planar reflection rendered by three's Reflector, but the
// reflection is resampled into screen-space ASCII water glyphs. The moon is an analytic bright
// disc on the pond surface (the camera never sees the sky), with concentric ripple rings. The
// shore is a ring of carved boulders; the pond floor is shallow, so the hero can wade through it.

const WATER_GAP = 0.03;
const WATER_FLOOR = -0.22; // walkable shallow bottom; the player wades through the pond
const REFLECT_SCALE = 0.5; // half-resolution mirror pass: enough for the glyph grid

const WATER_VERT = /* glsl */ `
  uniform mat4 textureMatrix;
  varying vec4 vReflect;
  varying vec3 vW;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vReflect = textureMatrix * vec4(position, 1.0);
    vW = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D uGlyphAtlas;
  uniform vec2 uResolution;
  uniform vec2 uCell;
  uniform float uTime;
  uniform vec4 uGlyphA;
  uniform vec4 uGlyphB;
  uniform vec4 uGlyphC;
  uniform vec3 uMoonSpot;
  varying vec4 vReflect;
  varying vec3 vW;

  vec2 glyphAtlasUV(float idx, vec2 uv) {
    uv = clamp(uv, 0.03, 0.97);
    float col = mod(idx, 16.0);
    float row = floor(idx / 16.0);
    return vec2((col + uv.x) / 16.0, (7.0 - row + uv.y) / 8.0);
  }
  float glyphGrad(float idx, vec2 uv, vec2 dx, vec2 dy) {
    return textureGrad(uGlyphAtlas, glyphAtlasUV(idx, uv), dx / vec2(16.0, 8.0), dy / vec2(16.0, 8.0)).a;
  }
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

  void main() {
    vec2 px = gl_FragCoord.xy;
    vec2 cell = floor(px / uCell);
    vec2 local = fract(px / uCell);
    vec2 uv = vReflect.xy / max(vReflect.w, 1e-4);
    vec2 p = vW.xz;
    float t = uTime;

    // slow travelling ripples distort the mirror sample
    float w = sin(p.x * 1.3 + p.y * 0.7 + t * 1.15)
            + sin(p.y * 1.9 - p.x * 0.8 - t * 1.45)
            + sin((p.x + p.y) * 3.1 + t * 0.6) * 0.4;
    vec2 distort = vec2(w * 0.0014, cos(w * 1.3 + t) * 0.0011);
    vec3 refl = texture2D(tDiffuse, clamp(uv + distort, 0.002, 0.998)).rgb;
    float l = clamp(luma(refl), 0.0, 1.6);

    // the moon disc and its concentric rings
    float md = length(p - uMoonSpot.xy);
    float moon = 1.0 - smoothstep(uMoonSpot.z * 0.5, uMoonSpot.z, md);
    float rings = 0.5 + 0.5 * sin(md * 4.4 - t * 2.1);
    float bright = max(smoothstep(0.06, 0.62, l), moon);
    float wave = 0.5 + 0.5 * sin(p.x * 1.4 + p.y * 2.2 + t * 1.1 + sin(p.y * 0.9) * 1.6);

    // pick a glyph: quiet vertical strokes in the dark water, denser white glyphs in the moon
    // and bright reflections
    float h = hash12(cell + floor(t * 0.18));
    float wave2 = sin(p.x * 2.0 + p.y * 1.6 + t * 1.2);
    float idx;
    if (abs(wave2) > 0.55) idx = wave2 > 0.0 ? uGlyphB.y : uGlyphB.z;
    else if (wave > 0.55) idx = h < 0.5 ? uGlyphA.y : uGlyphA.z;
    else if (h < 0.3) idx = uGlyphA.x;
    else if (h < 0.55) idx = uGlyphA.w;
    else idx = uGlyphB.x;
    if (moon > 0.05) {
      if (h < 0.3) idx = uGlyphC.x;
      else if (h < 0.58) idx = uGlyphC.y;
      else if (h < 0.82) idx = uGlyphC.z;
      else idx = uGlyphC.w;
    } else if (bright > 0.58) {
      idx = h < 0.5 ? uGlyphB.z : uGlyphB.w;
    }

    float m = glyphGrad(idx, local, dFdx(px / uCell), dFdy(px / uCell));
    float moonMottle = 0.8 + 0.2 * sin(p.x * 4.1 + p.y * 3.7) * sin(p.y * 2.3 - p.x * 1.1);
    vec3 ink = mix(vec3(0.045, 0.10, 0.14), vec3(0.32, 0.48, 0.58), bright);
    ink = mix(ink, vec3(0.9, 1.02, 1.2) * moonMottle, moon);
    vec3 col = vec3(0.0015, 0.0045, 0.009);
    col += ink * m * (0.55 + 0.45 * rings);
    col += refl * 0.075 * (1.0 - moon);
    // faint silver glow around the moon reflection
    col += vec3(0.35, 0.45, 0.6) * moon * 0.018;
    gl_FragColor = vec4(col, 0.0); // FLAG.NONE: the glyphs are already drawn
  }
`;

/** Bake the attributes createCarvedGlyphMaterial expects into a rock geometry. */
function carveRock(geo) {
  const n = geo.attributes.position.count;
  const aCol = new Float32Array(n * 3);
  const aAO = new Float32Array(n);
  const aMoss = new Float32Array(n);
  const aInk = new Float32Array(n);
  const aEdge = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = i % 7 === 0 ? [0.12, 0.14, 0.16] : [0.075, 0.085, 0.095];
    aCol[i * 3] = c[0];
    aCol[i * 3 + 1] = c[1];
    aCol[i * 3 + 2] = c[2];
    aAO[i] = 0.72;
    aMoss[i] = 0.08;
    aInk[i] = 0.95;
    aEdge[i] = 0.18;
  }
  geo.setAttribute('aCol', new THREE.BufferAttribute(aCol, 3));
  geo.setAttribute('aAO', new THREE.BufferAttribute(aAO, 1));
  geo.setAttribute('aMoss', new THREE.BufferAttribute(aMoss, 1));
  geo.setAttribute('aInk', new THREE.BufferAttribute(aInk, 1));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(aEdge, 1));
  return geo;
}

const inPond = (x, z, c, margin = 0) => Math.hypot(x - c.x, z - c.z) < c.r + margin;

/**
 * Build the pond. Returns { group, water, center, radius, contains }.
 * The collider is a circle just inside the water edge; the rocks sit outside it.
 */
export function createPond(U, colliders, { x = 9, z = 19.5, r = 5.2 } = {}) {
  const group = new THREE.Group();
  group.name = 'pond';

  const rw = Math.max(256, Math.round((globalThis.innerWidth || 1024) * REFLECT_SCALE));
  const rh = Math.max(256, Math.round((globalThis.innerHeight || 768) * REFLECT_SCALE));
  const water = new Reflector(new THREE.CircleGeometry(r, 64), {
    shader: { uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(rw, rh) },
      uCell: { value: new THREE.Vector2(7, 12) },
      uGlyphAtlas: { value: null },
      uGlyphA: { value: new THREE.Vector4() },
      uGlyphB: { value: new THREE.Vector4() },
      uGlyphC: { value: new THREE.Vector4() },
      uMoonSpot: { value: new THREE.Vector3(x + 3.2, z - 1.3, 1.7) },
    }, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG },
    clipBias: 0.003,
    textureWidth: rw,
    textureHeight: rh,
    multisample: 0,
    color: 0x0b1a1f,
  });
  water.name = 'pond-water';
  water.position.set(x, WATER_GAP, z);
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = 2;
  water.material.side = THREE.DoubleSide;
  // The Reflector material is cloned; share the live uniforms from the frame.
  water.material.uniforms.uTime = U.uTime;
  water.material.uniforms.uResolution = U.uResolution;
  water.material.uniforms.uGlyphAtlas = U.uGlyphAtlas;
  water.material.uniforms.uGlyphA.value.set(gi('~'), gi('-'), gi('='), gi('/'));
  water.material.uniforms.uGlyphB.value.set(gi('\\'), gi('('), gi(')'), gi('|'));
  water.material.uniforms.uGlyphC.value.set(gi('o'), gi('0'), gi('8'), gi('%'));
  // A mirror camera looks up through the water: open single-sided geometry (grass blades, ground,
  // cloth strips) would be culled. Disable culling only for the reflection pass; the main render
  // keeps its normal winding.
  const reflect = water.onBeforeRender.bind(water);
  water.onBeforeRender = function reflectWater(renderer, scene, camera) {
    const state = renderer.state;
    const cull = state.setCullFace;
    state.setCullFace = () => {};
    try {
      reflect(renderer, scene, camera);
    } finally {
      state.setCullFace = cull;
    }
  };
  group.add(water);

  // Carved boulders around the shore.
  const rng = mulberry32(0x51f15e);
  const rockGeos = [];
  const count = 12;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + range(rng, -0.12, 0.12);
    const d = r + range(rng, 0.35, 0.9);
    const s = range(rng, 0.45, 0.85);
    const rx = x + Math.cos(a) * d;
    const rz = z + Math.sin(a) * d;
    const geo = new THREE.DodecahedronGeometry(s, 0);
    geo.scale(1, range(rng, 0.65, 1.05), range(rng, 0.8, 1.15));
    geo.rotateY(rng() * Math.PI * 2);
    geo.translate(rx, s * 0.45, rz);
    carveRock(geo);
    rockGeos.push(geo);
    colliders.add(rx, rz, s * 0.55, 'rock');
  }
  const rockMat = createCarvedGlyphMaterial(U, {
    gain: 2.9,
    lumScale: 4.0,
    jitter: 0.42,
    topGlyphs: ['.  .', '. ,:', ':;.:', ';%:=', '%#;&', '#%8&'],
    viewPitch: CONFIG.camera.pitch,
  });
  const rocks = new THREE.Mesh(mergeGeometries(rockGeos, false), rockMat);
  rocks.name = 'pond-rocks';
  markCaster(rocks);
  group.add(rocks);

  return {
    group,
    water,
    center: { x, z },
    radius: r,
    contains: (px, pz, margin = 0) => inPond(px, pz, { x, z, r }, margin),
    /** Shallow wading floor; null outside the water. */
    groundHeightAt(px, pz) {
      return inPond(px, pz, { x, z, r }) ? WATER_FLOOR : null;
    },
  };
}
