import { CONFIG } from '../core/config.js';
import { MAX_PUSH } from '../render/shaderLib.js';
import { Colliders } from './colliders.js';
import { createGround } from './ground.js';
import { createForest } from './forest.js';
import { createCourse } from './course.js';
import { createPond } from './water.js';
import { createGrass, meadowDensity, meadowHeight } from './grass.js';
import { Scorch } from './scorch.js';
import { Atmosphere } from './atmosphere.js';

// Owns the static environment and the shared environment-interaction APIs:
//   world.resolve(pos, radius, bound)       height-aware circle/box collision + arena bound
//   world.groundHeightAt(x, z, fromY)       ground/platform top, null over a hole
//   world.setPusher(slot, x, y, z, radius)  grass trample (slot 0 = player, 1..9 = dragon)
//   world.gust(x, z, strength, radius)      radial wind impulse (wing beats, landings)
//   world.scorch.burnCircle(x, z, r, burn, heat)
//   world.debug.setVisible(bool)            Lab only: hide / restore the environment (see below)
export const PUSHER_SLOTS = MAX_PUSH;

export class World {
  constructor(game) {
    this.game = game;
    const U = game.U;
    const platform = game.mode === 'platform';
    this.platform = platform;
    this.colliders = new Colliders();

    // Default: the boss arena (forest, stones, bonfire, nest) with no course.
    // `?platform`: a standalone traversal world — ground, grass and the course, no dragon props.
    if (!platform) {
      this.forest = createForest(U, this.colliders);
      game.scene.add(this.forest.group);
      // moonlit pond east of the bonfire, with carved boulders around the bank
      this.pond = createPond(U, this.colliders, {
        x: 9, z: 19.5, r: 5.2,
        hide: () => [this.ground, this.grass?.mesh], // these would occlude the mirror camera
        events: game.events,
      });
      game.scene.add(this.pond.group);
    } else {
      this.pond = null;
    }
    this.course = platform ? createCourse(U, this.colliders) : null;
    if (this.course) game.scene.add(this.course.group);
    this.ground = createGround(U, this.course?.holes ?? []);
    game.scene.add(this.ground);
    this.scorch = new Scorch(U, game);

    const extent = 150;
    const baseDensity = platform
      ? meadowDensity(this.colliders, [], [], extent, [])
      : meadowDensity(this.colliders, this.forest.treeSpots, this.forest.bare, extent, this.forest.slabs);
    const density = (x, z) => {
      if (this.pond?.contains(x, z, 0.35)) return 0;
      if (this.course && !this.course.grassMask(x, z)) return 0;
      return baseDensity(x, z);
    };
    const q = CONFIG.quality[CONFIG.quality.length - 1];
    this.grass = createGrass(U, { count: q.grass, extent, density, height: meadowHeight });
    game.scene.add(this.grass.mesh);
    this.atmosphere = platform ? null : new Atmosphere(game, this.forest);
    this.bonfire = this.forest?.bonfire ?? null;
    this.nest = this.forest?.nest ?? null;
    this._gust = { x: 0, z: 0, strength: 0, radius: 1 };
    this._hidden = null; // saved `visible` flags while world.debug.setVisible(false) holds

    // Lab hooks (ARCHITECTURE.md → game context → `world`): the model viewer's "dark" mode renders actors alone.
    //   setVisible(false) hides ground, grass, the forest group (trees, stones, flagstones, nest
    //   bones, bonfire), the pond and the platform course, and stops the atmosphere (bonfire flames,
    //   fireflies, mist, leaves). Particles
    //   already in flight in the shared pools are dropped (mist lives ~10 s; actors re-emit theirs).
    //   setVisible(true) restores the exact previous `visible` flags. Lights, scorch and colliders
    //   are untouched.
    const world = this;
    this.debug = {
      setVisible: (on) => this._setVisible(on),
      get visible() {
        return world._hidden === null;
      },
    };
  }

  _setVisible(on) {
    const parts = [this.ground, this.grass?.mesh, this.forest?.group, this.course?.group, this.pond?.group].filter(Boolean);
    if (!on && this._hidden === null) {
      this._hidden = parts.map((o) => [o, o.visible]);
      for (const o of parts) o.visible = false;
      this.game.fx?.alpha?.clear?.();
      this.game.fx?.add?.clear?.();
    } else if (on && this._hidden !== null) {
      for (const [o, v] of this._hidden) o.visible = v;
      this._hidden = null;
    }
    return this._hidden === null;
  }

  resolve(pos, radius, bound = Infinity) {
    const foot = Number.isFinite(pos?.y) ? pos.y : 0;
    return this.colliders.resolve(pos, radius, bound, foot, foot + 1.85);
  }

  /** Ground / platform top under a point, or null over a hole (the player falls). */
  groundHeightAt(x, z, fromY = Infinity) {
    const pond = this.pond?.groundHeightAt?.(x, z);
    if (Number.isFinite(pond) && pond < 0) return pond;
    return this.course ? this.course.groundHeightAt(x, z, fromY) : 0;
  }

  /** Course checkpoint under a grounded hero, or null. */
  checkpointAt(x, z, y) {
    return this.course?.checkpointAt?.(x, z, y) ?? null;
  }

  setPusher(slot, x, y, z, radius) {
    const p = this.game.U.uPushers.value[slot];
    if (p) p.set(x, y, z, radius);
  }

  clearPushers(from = 0, to = PUSHER_SLOTS) {
    for (let i = from; i < to; i++) this.game.U.uPushers.value[i].set(0, 0, 0, 0);
  }

  gust(x, z, strength = 1, radius = 12) {
    // keep the strongest recent gust
    if (strength >= this._gust.strength * 0.6) Object.assign(this._gust, { x, z, strength, radius });
  }

  setGrassQuality(count) {
    this.grass.setCount(count);
  }

  update(dt) {
    const g = this._gust;
    g.strength *= Math.exp(-dt * 2.2);
    if (g.strength < 0.01) g.strength = 0;
    this.game.U.uGust.value.set(g.x, g.z, g.strength, g.radius);
    this.scorch.update(dt);
    this.pond?.update(dt, this.game.player);
    if (this._hidden === null) this.atmosphere?.update(dt);
  }
}
