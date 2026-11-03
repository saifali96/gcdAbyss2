import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config.js';
import { mulberry32, range } from '../core/rng.js';
import { createCarvedGlyphMaterial } from '../render/materials.js';
import { gi } from '../render/glyphs.js';
import { markCaster } from '../render/pipeline.js';
import { MOON_IMAGE } from './moonTexture.js';

// Moonlit pond (boss arena): a real planar reflection rendered by three's Reflector, resampled
// into screen-space ASCII water glyphs. The moon is a procedural crater texture sampled through
// the ripples; the shoreline is an organic polygon with uneven carved boulders; the hero can wade
// in the shallow water and leaves a wake behind them.

const TAU = Math.PI * 2;
const WATER_GAP = 0.03;
const WATER_FLOOR = -0.22; // shallow bottom: the hero wades through the pond
const REFLECT_SCALE = 0.5; // half-resolution mirror pass: enough for the glyph grid

const WATER_VERT = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vW = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D uGlyphAtlas;
  uniform sampler2D uMoonTex;
  uniform vec2 uResolution;
  uniform vec2 uCell;
  uniform vec2 uMoonCell;
  uniform float uTime;
  uniform vec4 uGlyphA;
  uniform vec4 uGlyphB;
  uniform vec4 uGlyphC;
  uniform vec3 uMoonSpot;
  uniform vec3 uRipple;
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
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec2 p = vW.xz;
    float t = uTime;

    // travelling ripples + the hero's wake
    vec2 rp = p - uRipple.xy;
    float rd = length(rp);
    float angle = atan(rp.y, rp.x + 1e-4);
    float wake = sin(rd * 5.6 - t * 4.2 + sin(angle * 3.0) * 0.7) * exp(-rd * 0.42) * uRipple.z;
    float w = sin(p.x * 1.3 + p.y * 0.7 + t * 1.15)
            + sin(p.y * 1.9 - p.x * 0.8 - t * 1.45)
            + sin((p.x + p.y) * 3.1 + t * 0.6) * 0.4
            + sin(rd * 4.8 - t * 3.1) * uRipple.z * 0.28;
    vec2 distort = vec2(w * 0.0012, cos(w * 1.3 + t) * 0.0009);
    distort += normalize(rp + vec2(1e-4)) * wake * 0.0012;
    vec3 refl = texture2D(tDiffuse, clamp(uv + distort, 0.002, 0.998)).rgb;
    float l = clamp(luma(refl), 0.0, 1.6);

    // cratered moon disc
    vec2 muv = (p - uMoonSpot.xy) / max(uMoonSpot.z, 1e-3) * 0.5 + 0.5;
    vec4 moonTex = texture2D(uMoonTex, clamp(muv, 0.002, 0.998));
    float md = length(p - uMoonSpot.xy);
    float moonLum = dot(moonTex.rgb, vec3(0.333));
    float moon = (1.0 - smoothstep(uMoonSpot.z * 0.94, uMoonSpot.z, md))
      * smoothstep(0.015, 0.09, max(max(moonTex.r, moonTex.g), moonTex.b));
    // The moon gets its own smaller grid: high/medium-resolution ASCII with the real crater map.
    if (moon > 0.02) {
      vec2 mcell = floor(px / uMoonCell);
      vec2 mlocal = fract(px / uMoonCell);
      float mh = hash12(mcell + floor(t * 0.12));
      float midx = moonLum < 0.3 ? uGlyphC.x
        : moonLum < 0.52 ? uGlyphC.y
        : moonLum < 0.76 ? uGlyphC.z : uGlyphC.w;
      if (moonLum > 0.55 && mh > 0.82) midx = uGlyphC.x; // a few dark crater cells
      float mm = glyphGrad(midx, mlocal, dFdx(px / uMoonCell), dFdy(px / uMoonCell));
      float mShade = 0.16 + 0.84 * pow(max(moonLum, 0.0), 1.7);
      vec3 mcol = moonTex.rgb * (0.35 + 0.95 * mShade) * mm;
      mcol += moonTex.rgb * moon * 0.06;
      mcol += vec3(0.35, 0.45, 0.6) * moon * 0.01;
      gl_FragColor = vec4(mcol, 0.0);
      return;
    }
    float rings = 0.5 + 0.5 * sin(md * 4.4 - t * 2.1);
    float bright = max(smoothstep(0.08, 0.62, l), moon);
    float wave = 0.5 + 0.5 * sin(p.x * 1.4 + p.y * 2.2 + t * 1.1 + sin(p.y * 0.9) * 1.6);

    // pick a glyph: quiet strokes in dark water, curved rings around the hero, dense glyphs in the
    // moon and bright reflections
    float h = hash12(cell + floor(t * 0.18));
    float wave2 = sin(p.x * 2.0 + p.y * 1.6 + t * 1.2);
    float idx;
    if (abs(wake) > 0.08) idx = wake > 0.0 ? uGlyphB.y : uGlyphB.z;
    else if (abs(wave2) > 0.55) idx = wave2 > 0.0 ? uGlyphB.y : uGlyphB.z;
    else if (wave > 0.55) idx = h < 0.5 ? uGlyphA.y : uGlyphA.z;
    else if (h < 0.3) idx = uGlyphA.x;
    else if (h < 0.55) idx = uGlyphA.w;
    else idx = uGlyphB.x;
    if (moon > 0.05) {
      if (moonLum < 0.34) idx = uGlyphC.x;
      else if (moonLum < 0.55) idx = uGlyphC.y;
      else if (moonLum < 0.76) idx = uGlyphC.z;
      else idx = uGlyphC.w;
    } else if (bright > 0.58) {
      idx = h < 0.5 ? uGlyphB.z : uGlyphB.w;
    }

    float m = glyphGrad(idx, local, dFdx(px / uCell), dFdy(px / uCell));
    float moonShade = 0.08 + 0.92 * pow(max(moonLum, 0.0), 2.0);
    float glyph = m * mix(1.0, mix(0.16, 1.0, moonShade), moon);
    vec3 ink = mix(vec3(0.045, 0.10, 0.14), vec3(0.34, 0.50, 0.60), bright);
    float reflK = smoothstep(0.01, 0.42, l);
    ink = mix(ink, clamp(refl * 2.0, 0.0, 1.3), reflK * 0.9);
    ink = mix(ink, moonTex.rgb * 3.4, moon);
    vec3 col = vec3(0.0015, 0.0045, 0.009);
    col += ink * glyph * (0.55 + 0.45 * rings);
    col += refl * 0.18 * (1.0 - moon);
    col += moonTex.rgb * moon * glyph * 1.2;
    col += moonTex.rgb * moon * 0.18;
    float ringBand = smoothstep(0.72, 0.96, abs(sin(rd * 5.6 - t * 4.2 + sin(angle * 3.0) * 0.7))) * exp(-rd * 0.42) * uRipple.z;
    col += vec3(0.05, 0.12, 0.15) * ringBand * (0.3 + 0.7 * m);
    float ringK = smoothstep(0.03, 0.2, abs(wake));
    col += vec3(0.06, 0.14, 0.17) * ringK * glyph;
    col += vec3(0.04, 0.10, 0.12) * clamp(abs(wake) * 1.8, 0.0, 0.5) * glyph;
    col += vec3(0.35, 0.45, 0.6) * moon * 0.014;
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

/** Ray-cast point-in-polygon in the XZ plane. `poly` is [{x,z}, ...] in world space. */
function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z;
    const xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A lobed, non-circular pond outline in local coordinates (x, z). */
function buildOutline(r) {
  const pts = [];
  const n = 56;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const rr = r * (0.82
      + 0.12 * Math.sin(a * 3 + 0.8)
      + 0.065 * Math.sin(a * 5 - 0.4)
      + 0.04 * Math.sin(a * 8 + 2.1));
    pts.push({ x: Math.cos(a) * rr, z: Math.sin(a) * rr, r: rr, a });
  }
  return pts;
}

/**
 * Build the pond. Returns { group, water, center, radius, outline, contains, groundHeightAt, update }.
 * The water floor is shallow/wadeable; the only solid colliders are the shore rocks.
 */
export function createPond(U, colliders, { x = 9, z = 19.5, r = 5.2, hide = () => [], events = null } = {}) {
  const group = new THREE.Group();
  group.name = 'pond';
  const local = buildOutline(r);
  const outline = local.map((p) => ({ x: x + p.x, z: z + p.z }));
  const maskOutline = local.map((p) => ({ x: x + p.x * 1.08, z: z + p.z * 1.08 }));
  const shape = new THREE.Shape();
  shape.moveTo(local[0].x, -local[0].z);
  for (let i = 1; i < local.length; i++) shape.lineTo(local[i].x, -local[i].z);
  shape.closePath();

  const rw = Math.max(256, Math.round((globalThis.innerWidth || 1024) * REFLECT_SCALE));
  const rh = Math.max(256, Math.round((globalThis.innerHeight || 768) * REFLECT_SCALE));
  const moonTex = new THREE.TextureLoader().load(MOON_IMAGE);
  moonTex.colorSpace = THREE.SRGBColorSpace;
  moonTex.minFilter = THREE.LinearFilter;
  moonTex.magFilter = THREE.LinearFilter;
  moonTex.wrapS = moonTex.wrapT = THREE.ClampToEdgeWrapping;
  const water = new Reflector(new THREE.ShapeGeometry(shape, 32), {
    shader: { uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(rw, rh) },
      uCell: { value: new THREE.Vector2(7, 12) },
      uMoonCell: { value: new THREE.Vector2(4, 7) },
      uGlyphAtlas: { value: null },
      uMoonTex: { value: moonTex },
      uGlyphA: { value: new THREE.Vector4() },
      uGlyphB: { value: new THREE.Vector4() },
      uGlyphC: { value: new THREE.Vector4() },
      uMoonSpot: { value: new THREE.Vector3(x + 3.2, z - 1.3, 1.7) },
      uRipple: { value: new THREE.Vector3(x, z, 0) },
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
  water.material.uniforms.uTime = U.uTime;
  water.material.uniforms.uResolution = U.uResolution;
  water.material.uniforms.uGlyphAtlas = U.uGlyphAtlas;
  water.material.uniforms.uGlyphA.value.set(gi('~'), gi('-'), gi('='), gi('/'));
  water.material.uniforms.uGlyphB.value.set(gi('\\'), gi('('), gi(')'), gi('|'));
  water.material.uniforms.uGlyphC.value.set(gi('.'), gi('o'), gi('0'), gi('8'));
  // Custom mirror pass (we do not use Reflector's oblique clip): the ground is hidden for the
  // pass, the reflection camera looks up from below the water, culling is disabled for the open
  // single-sided grass/cloth, and the scene is rendered at half resolution into tDiffuse.
  const reflectionRT = water.getRenderTarget();
  const reflectionCam = new THREE.PerspectiveCamera();
  water.camera = reflectionCam;
  const rDir = new THREE.Vector3();
  const rTarget = new THREE.Vector3();
  const rUp = new THREE.Vector3();
  const prevClearColor = new THREE.Color();
  // The mirror camera looks at the unlit backsides of the bank; an unlit vertex-colour silhouette
  // keeps the trees/stones/hero readable instead of letting the moon light them from the wrong side.
  const reflectionMat = new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: /* glsl */ `
      attribute vec3 aCol;
      varying vec3 vCol;
      void main() {
        // flat, darker reflection silhouettes: the mirror side is unlit, so actual material colours
        // would blow out into white blocks on the water glyphs.
        vCol = clamp(vec3(0.035, 0.065, 0.08) + aCol * 1.1, vec3(0.03), vec3(0.3));
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() { gl_FragColor = vec4(vCol, 1.0); }
    `,
    side: THREE.DoubleSide,
  });
  water.onBeforeRender = function reflectWater(renderer, scene, camera) {
    const h = WATER_GAP * 2;
    reflectionCam.position.set(camera.position.x, h - camera.position.y, camera.position.z);
    camera.getWorldDirection(rDir);
    rTarget.copy(camera.position).add(rDir);
    rTarget.y = h - rTarget.y;
    rUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    rUp.y = -rUp.y;
    reflectionCam.up.copy(rUp);
    reflectionCam.lookAt(rTarget);
    reflectionCam.projectionMatrix.copy(camera.projectionMatrix);
    reflectionCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    reflectionCam.far = camera.far;
    reflectionCam.updateMatrixWorld();
    reflectionCam.matrixWorldInverse.copy(reflectionCam.matrixWorld).invert();

    const hidden = hide();
    const saved = [];
    for (const o of hidden) {
      if (!o || o.visible === undefined) continue;
      saved.push([o, o.visible]);
      o.visible = false;
    }
    const wasVisible = water.visible;
    water.visible = false;
    const state = renderer.state;
    const cull = state.setCullFace;
    state.setCullFace = () => {};
    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    const prevOverride = scene.overrideMaterial;
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.getClearColor(prevClearColor);
    const prevAlpha = renderer.getClearAlpha();
    try {
      scene.overrideMaterial = reflectionMat;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflectionRT);
      renderer.setClearColor(U.uFogColor.value, 0);
      renderer.clear();
      renderer.autoClear = false;
      renderer.render(scene, reflectionCam);
    } finally {
      scene.overrideMaterial = prevOverride;
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.autoClear = prevAuto;
      renderer.setClearColor(prevClearColor, prevAlpha);
      renderer.setRenderTarget(prevTarget);
      state.setCullFace = cull;
      water.visible = wasVisible;
      for (const [o, v] of saved) o.visible = v;
    }
  };
  group.add(water);

  // Uneven carved boulders around the shoreline; no perfect ring.
  const rng = mulberry32(0x51f15e);
  const rockGeos = [];
  const rockCount = 18;
  for (let i = 0; i < rockCount; i++) {
    const p = local[(i * 3 + 2) % local.length];
    const a = Math.atan2(p.z, p.x) + range(rng, -0.1, 0.1);
    const base = Math.hypot(p.x, p.z);
    const d = base + range(rng, 0.2, 1.35);
    const s = range(rng, 0.28, 0.9);
    const rx = x + Math.cos(a) * d;
    const rz = z + Math.sin(a) * d;
    const geo = new THREE.DodecahedronGeometry(s, 0);
    geo.scale(range(rng, 0.8, 1.25), range(rng, 0.6, 1.1), range(rng, 0.75, 1.3));
    geo.rotateY(rng() * TAU);
    geo.rotateX(range(rng, -0.3, 0.3));
    geo.translate(rx, s * range(rng, 0.35, 0.6), rz);
    carveRock(geo);
    rockGeos.push(geo);
    colliders.add(rx, rz, s * 0.55, 'rock');
  }
  const rockMat = createCarvedGlyphMaterial(U, {
    gain: 2.9,
    lumScale: 4.0,
    jitter: 0.42,
    topGlyphs: ['.  .', '. ,:', ':.;:', ';%:=', '%#;&', '#%8&'],
    viewPitch: CONFIG.camera.pitch,
  });
  const rocks = new THREE.Mesh(mergeGeometries(rockGeos, false), rockMat);
  rocks.name = 'pond-rocks';
  markCaster(rocks);
  group.add(rocks);

  const ripple = water.material.uniforms.uRipple;
  let wake = 0;
  let splash = 0;
  events?.on?.('player:waterstep', () => {
    splash = Math.max(splash, 0.5);
  });
  const pond = {
    group,
    water,
    center: { x, z },
    radius: r * 1.08,
    outline,
    contains: (px, pz, margin = 0) => pointInPoly(px, pz, margin > 0 ? maskOutline : outline),
    /** Shallow wading floor; null outside the water. */
    groundHeightAt(px, pz) {
      return pointInPoly(px, pz, outline) ? WATER_FLOOR : null;
    },
    /** Feed the player's movement into the water wake. Called from World.update. */
    update(dt, player) {
      const p = player?.position;
      if (!p) return;
      const inside = pointInPoly(p.x, p.z, outline);
      const speed = Math.hypot(player.groundVel?.x ?? 0, player.groundVel?.z ?? 0);
      let target = inside
        ? (speed > 0.05 ? 0.08 + Math.min(0.55, speed * 0.16) : 0.02)
        : 0;
      if (inside && !player.grounded) target += 0.2;
      if (inside && player.state === 'land') target += 0.32;
      splash *= Math.exp(-dt * 8);
      target += splash;
      wake += (target - wake) * Math.min(1, dt * 7);
      ripple.value.set(p.x, p.z, wake);
    },
  };
  return pond;
}
