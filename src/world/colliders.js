// Static circle + box colliders on the XZ plane (stones, trunks, bonfire, course platforms) +
// circular arena bounds. Boxes and circles may carry a `top`; a body standing above it clears them
// (the jump / platform layer), while bodies below are pushed out.
export class Colliders {
  constructor() {
    this.circles = [];
    this.boxes = [];
  }

  add(x, z, r, tag = 'static', top = Infinity) {
    const c = { x, z, r, tag, top };
    this.circles.push(c);
    return c;
  }

  /** A solid box with a walkable top (course platforms, hurdles). */
  addBox(x, z, hx, hz, top, base = 0, tag = 'static') {
    const b = { x, z, hx, hz, top, base, tag };
    this.boxes.push(b);
    return b;
  }

  /**
   * Push a moving circle (pos.x/pos.z, radius) out of all colliders and keep it within `bound`
   * (radius around the origin). `footY`/`headY` are the body's world-space vertical span: a box
   * whose top is below the feet is walked over, a box entirely above the head is ignored.
   * Mutates pos. Returns true if any correction happened.
   */
  resolve(pos, radius, bound = Infinity, footY = 0, headY = Infinity) {
    let hit = false;
    const STEP = 0.05;
    for (let iter = 0; iter < 2; iter++) {
      for (const c of this.circles) {
        if (footY >= c.top - STEP) continue; // standing on / above it
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const min = radius + c.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min) {
          const d = Math.sqrt(d2) || 1e-4;
          const push = min - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
          hit = true;
        }
      }
      for (const b of this.boxes) {
        if (footY >= b.top - STEP) continue; // on top of the box
        if (headY <= b.base + STEP) continue; // entirely below it
        const cx = Math.max(b.x - b.hx, Math.min(pos.x, b.x + b.hx));
        const cz = Math.max(b.z - b.hz, Math.min(pos.z, b.z + b.hz));
        let dx = pos.x - cx, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
        } else {
          // centre is inside the footprint: push out through the nearest side
          const lx = pos.x - b.x, lz = pos.z - b.z;
          const px = b.hx - Math.abs(lx), pz = b.hz - Math.abs(lz);
          if (px < pz) pos.x = b.x + Math.sign(lx || 1) * (b.hx + radius);
          else pos.z = b.z + Math.sign(lz || 1) * (b.hz + radius);
        }
        hit = true;
      }
    }
    if (bound !== Infinity) {
      const d = Math.hypot(pos.x, pos.z);
      const max = bound - radius;
      if (d > max) {
        pos.x *= max / d;
        pos.z *= max / d;
        hit = true;
      }
    }
    return hit;
  }

  /** True if the segment (ax,az)->(bx,bz) passes through a collider of at least minR. */
  blocked(ax, az, bx, bz, minR = 0.5) {
    const abx = bx - ax, abz = bz - az;
    const len2 = abx * abx + abz * abz || 1e-6;
    for (const c of this.circles) {
      if (c.r < minR) continue;
      const t = Math.max(0, Math.min(1, ((c.x - ax) * abx + (c.z - az) * abz) / len2));
      const px = ax + abx * t - c.x, pz = az + abz * t - c.z;
      if (px * px + pz * pz < c.r * c.r) return true;
    }
    return false;
  }
}
