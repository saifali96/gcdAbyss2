// Central tuning knobs. Gameplay numbers for the player/dragon live in their own modules.
export const CONFIG = {
  seed: 1337,

  world: {
    arenaRadius: 30, // the clearing
    playerBound: 31, // player can't leave this circle
    dragonBound: 26, // dragon center stays inside this circle
    worldExtent: 160, // square size covered by grass/scorch/shadows
    bonfire: { x: 0, z: 25.5 },
    playerSpawn: { x: 0.6, z: 23.8 },
    platformSpawn: { x: 2.2, z: 22.5 }, // ?platform: the course start pad
    killY: -8, // fall below this → return to the last safe ground
    dragonSleep: { x: 3, z: -10, yaw: 2.4 }, // curled up beside the bone pile, head toward the SW
    bossTriggerZ: 6, // crossing north of this line (or getting within wakeRadius) wakes the dragon
    wakeRadius: 13,
  },

  camera: {
    fov: 32,
    pitch: (58 * Math.PI) / 180,
    distance: 36,
    minDistance: 24,
    maxDistance: 54,
    followLambda: 5.5,
    near: 1,
    far: 220,
    // Phones (touch controls on and the short screen side ≤ mobileMaxSide CSS px): a much closer
    // camera so the hero reads and the wyrm fills the view. Pinch zooms between min and max.
    // Lock-on, boss framing and the title / intro shots may add at most mobileMaxExtraZoom on top.
    mobileDistance: 20,
    mobileMinDistance: 14,
    mobileMaxDistance: 34,
    mobileMaxExtraZoom: 3,
    mobileMaxSide: 600,
    // ?platform profile: closer and a little flatter than the boss camera, so gaps and landings
    // read better from the iso view. main.js copies these into the camera config before boot.
    platform: {
      pitch: (54 * Math.PI) / 180,
      distance: 28,
      minDistance: 20,
      maxDistance: 42,
    },
  },

  // Touch controls (src/ui/touch.js). Sizes in CSS px.
  touch: {
    stickRadius: 52, // knob travel
    deadZone: 0.16, // fraction of stickRadius ignored
    runAt: 0.62, // deflection that reaches full run speed (analog below)
    sprintAt: 0.94, // stick pushed to the rim = sprint (Shift)
    autoAimRange: 32, // m: in a fight, attacks / facing auto-aim at the dragon within this range
    aimDistance: 6, // m ahead of the hero along the stick when there is nothing to auto-aim at
  },

  render: {
    maxPixelRatio: 2,
    shadowSize: 2048,
    shadowExtent: 80, // half-size in meters of the moon's orthographic shadow frustum
    exposure: 1.55,
    bloomStrength: 0.85,
    bloomThreshold: 0.55,
    // Frame cap (F4 cycles these; ?fps=NN overrides, 0 = uncapped / display refresh).
    // The game is a fixed-camera action game: 60 is smooth, 30 saves battery on a laptop.
    defaultFpsCap: 60,
    defaultFpsCapTouch: 30,
    fpsCaps: [60, 30, 120, 0],
  },

  // Quality presets (cycle with F2). grass = blade instances drawn.
  quality: [
    { name: 'LOW', grass: 90000, dpr: 1 },
    { name: 'MEDIUM', grass: 170000, dpr: 1.25 },
    { name: 'HIGH', grass: 260000, dpr: 2 },
  ],
  defaultQuality: 2,
  defaultQualityTouch: 0, // touch devices start on LOW (phones with DPR 3 + 260k blades crawl)
};
