// The show camera for the main menu and Watch demo: it picks a shot from what the machines are doing (digging, the truck
// loading, the truck on the haul road, the truck tipping in the dump yard) and glides between shots. No snaps: the camera
// and the spot it looks at both ease towards where the shot wants them, and a long glide rises a little so it passes over
// the site instead of through it. The shot always follows live things, so there is no dead moment to sit through.
const ROAD = new Set(['leaving', 'toYard', 'fromYard', 'returning', 'away']);
const YARD = new Set(['backIn', 'parked', 'tipping', 'lowering', 'dumped']);
const LOADING = new Set(['coming', 'backing', 'stopping', 'loading']);

export class DemoCam {
  constructor() {
    this.pos = null; this.look = null; this.t = 0; this.shot = ''; this.shotT = 0;
  }
  // which shot fits this moment; menu: also cut to a wide view of the whole site now and then
  pick(truck, menu) {
    const s = truck ? truck.state : 'waiting';
    if (ROAD.has(s) && truck.visible) return 'truck';
    if (YARD.has(s) && truck.yardMode && truck.visible) return 'yard';
    if (menu && this.t % 90 > 70) return 'site';
    if (LOADING.has(s) && truck.visible) return (this.t % 40) < 24 ? 'load' : 'dig';
    return 'dig';
  }
  // every shot is a spot to look at plus the way the camera stands off from it (sideways angle, distance, height), so the
  // thing being watched is always in the middle of the picture and never too close
  want(shot, ex, bucket, truck) {
    const m = ex.pos, b = bucket.P || m;
    const off = (look, az, dist, up) => [[look[0] + Math.cos(az) * dist, look[1] + up, look[2] + Math.sin(az) * dist], look];
    if (shot === 'truck') {
      const h = truck.hf, back = truck.v < -0.05 ? -1 : 1;   // behind the way it is going, a little to one side
      const az = Math.atan2(Math.sin(h) * back, -Math.cos(h) * back) + 0.45;
      return off([truck.F[0], truck.y + 1.5, truck.F[1]], az, 15, 7);
    }
    if (shot === 'yard') return off([truck.F[0], 1, truck.F[1]], Math.atan2(-15, -14) + 0.2 * Math.sin(this.t * 0.04), 19, 9);
    if (shot === 'site') { const a = 0.9 + this.t * 0.01; return [[4 + Math.cos(a) * 6, 46, 30 + Math.sin(a) * 6], [12, 0, -14]]; }
    if (shot === 'load') {
      const tx = truck ? truck.F[0] : m[0], tz = truck ? truck.F[1] : m[2], sep = Math.hypot(tx - m[0], tz - m[2]);
      return off([(m[0] + tx) / 2, m[1] + 1.6, (m[2] + tz) / 2], -0.46 + 0.25 * Math.sin(this.t * 0.05), 12 + sep * 0.6, 5.5);
    }
    // dig: a slow swing round the open side of the machine, looking between the cab and the bucket
    return off([m[0] * 0.6 + b[0] * 0.4, m[1] + 1.2, m[2] * 0.6 + b[2] * 0.4], 0.8 + 0.45 * Math.sin(this.t * 0.045), 13, 5);
  }
  // move the camera one frame; dt in real seconds (the glide speed does not change with the time-lapse)
  // shift: turn the picture so the subject sits to the right of the menu column (radians; 0 in the demo)
  update(dt, camera, controls, ex, bucket, truck, menu, shift = 0) {
    if (!ex) return;
    this.t += dt;
    const shot = this.pick(truck, menu);
    if (shot !== this.shot) { this.shot = shot; this.shotT = 0; }
    this.shotT += dt;
    const [p, l] = this.want(shot, ex, bucket, truck);
    if (!this.pos) { this.pos = p.slice(); this.look = l.slice(); }   // a fresh scene starts on its shot (it follows a card or the loading screen)
    const far = Math.hypot(p[0] - this.pos[0], p[2] - this.pos[2]);
    p[1] += Math.min(10, far * 0.25);              // a long glide goes up and over
    p[1] = Math.max(p[1], l[1] + 2.5);
    const kp = 1 - Math.exp(-dt * 0.9), kl = 1 - Math.exp(-dt * 1.6);
    for (let i = 0; i < 3; i++) { this.pos[i] += (p[i] - this.pos[i]) * kp; this.look[i] += (l[i] - this.look[i]) * kl; }
    camera.position.fromArray(this.pos); controls.target.fromArray(this.look); camera.lookAt(controls.target);
    if (shift) camera.rotateY(shift);
  }
  reset() { this.pos = null; this.look = null; this.shot = ''; }
}
