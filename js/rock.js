// The excavator rocking on its tracks (the owner, 2 Dec: "like the real one"). The footing (js/footing.js settle) finds the
// pose the ground gives; on top of it the whole machine sways on the give of its tracks and the ground, a spring and a
// damper in pitch and in roll, pushed by what really pushes a 20 t machine about:
//   - its own parts speeding up and slowing down: the house, boom, arm and bucket swinging round and stopping, the boom and
//     arm starting and stopping, the whole machine pulling away and braking, and the ground's own bumps (the settled pose
//     tipping over a crest): each part's mass times its acceleration, at its height and reach;
//   - the digging force at the teeth (the bucket's soil force, against the way the teeth move).
// Not the steady lean of a heavy reach: on firm ground a real machine sits all but level until the weight nears a track
// edge, and then it lifts off that edge (tipping and the bucket pushing the machine: next, not here).
// The rock is taken off at the start of each step (unrock) so the footing, the grip and the ruts all work on the pose the
// ground gives, and put back after them (rock) so the bucket digs, and the machine is drawn, where the rocking puts it.
// How big: the ground's give under the track shoes (a spring per square metre of shoe), and the machine's real turning
// weight, worked out from its parts where they are now (a long reach turns slower). Checked 2 Dec: softer springs and a
// lighter machine than these shook a full bucket hard enough to spill a third of it on the way to the truck.
import { MASS, TRACK } from './footing.js?b=cd9c807009';

const D2R = Math.PI / 180;
// ks: the ground's give under the shoes, N per m of sink per m2 of shoe (worked dirt, soft: loose sand 5 to 16 million,
// firm clay 30 million and up); zeta: how soon it settles (0.3: a bounce, then still); own: the parts' turning weight
// about their own middles (kg m2; pitch, roll: undercarriage 4.4 by 1 by 3 m, upper 4.5 by 2.2 by 2.9 m, boom and arm as
// bars); max: the most it rocks before the springs bottom out (deg); smooth: how long the parts' accelerations are
// smoothed (s); ease: held short by the truck's steel, how fast the rock may go back to where the steel lets it be (deg/s),
// never more than slack (deg) past it: 1 cm at the bucket at full reach, inside the steel's 1.5 cm skin
export const ROCK = { ks: 5e6, zeta: 0.3, ownP: 40e3, ownR: 18e3, max: 2.5, smooth: 0.03, ease: 1, slack: 0.06 };
// the shoes on the ground: two runs of TRACK.shoeW by (x1 - x0), at +-halfGauge. Their spread in pitch and in roll (m4):
// the ground's give times this is the spring (N m per radian)
const LC = TRACK.x1 - TRACK.x0, SP = 2 * TRACK.shoeW * LC * LC * LC / 12,
  SR = 2 * (LC * TRACK.shoeW ** 3 / 12 + LC * TRACK.shoeW * TRACK.halfGauge * TRACK.halfGauge);
const NP = 5, M = new Float64Array(NP), B = new Float64Array(3 * NP), Wd = new Float64Array(3 * NP);

// the parts' centres of mass in the body frame (as footing.js centreOfMass): undercarriage, upper structure, boom, arm,
// bucket with its load
function parts(ex, loadKg) {
  const r = ex.rig, q = ex.q, hy = r.house[1];
  const cb = Math.cos(q.boom * D2R), sb = Math.sin(q.boom * D2R);
  const Sx = r.boom[0] + r.stick[0] * cb - r.stick[1] * sb, Sy = r.boom[1] + r.stick[0] * sb + r.stick[1] * cb;
  const a2 = (q.boom - q.stick) * D2R, c2 = Math.cos(a2), s2 = Math.sin(a2);
  const Px = Sx + r.bucket[0] * c2 - r.bucket[1] * s2, Py = Sy + r.bucket[0] * s2 + r.bucket[1] * c2;
  const ab = (q.boom - q.stick - q.bucket) * D2R, bx = Px + 0.6 * Math.cos(ab), by = Py + 0.6 * Math.sin(ab);
  const sw = q.swing * D2R, cs = Math.cos(sw), ss = Math.sin(sw), hz = r.boom[2];
  const put = (i, m, x, y, z) => { M[i] = m; B[3 * i] = x * cs + z * ss; B[3 * i + 1] = hy + y; B[3 * i + 2] = -x * ss + z * cs; };
  M[0] = MASS.under; B[0] = 0; B[1] = MASS.underY; B[2] = 0;
  put(1, MASS.upper, MASS.upperX, MASS.upperY, 0);
  put(2, MASS.boom, (r.boom[0] + Sx) / 2, (r.boom[1] + Sy) / 2, hz);
  put(3, MASS.arm, (Sx + Px) / 2, (Sy + Py) / 2, hz);
  put(4, MASS.bucket + Math.max(0, loadKg || 0), bx, by, hz);
}

// the turn of the machine's pose (heading, pitch, roll: the same as footing.js bodyToWorld), both ways
function toWorld(c, x, y, z, out, o) {
  const y1 = y * c.cr - z * c.sr, z1 = y * c.sr + z * c.cr, x2 = x * c.cp - y1 * c.sp, y2 = x * c.sp + y1 * c.cp;
  out[o] = x2 * c.ch + z1 * c.sh; out[o + 1] = y2; out[o + 2] = -x2 * c.sh + z1 * c.ch;
}
function toBody(c, X, Y, Z, out) {
  const x2 = X * c.ch - Z * c.sh, z1 = X * c.sh + Z * c.ch, x = x2 * c.cp + Y * c.sp, y1 = -x2 * c.sp + Y * c.cp;
  out[0] = x; out[1] = y1 * c.cr + z1 * c.sr; out[2] = -y1 * c.sr + z1 * c.cr;
}

// take the rock off (the first thing in a step)
export function unrock(ex) {
  const r = ex.rock;
  if (!r || !r.on) return;
  ex.pitch -= r.p; ex.roll -= r.r; ex.pos[1] -= r.dy || 0; r.on = false;
}
// start still (start over, a reset): take it off and forget it
export function clearRock(ex) { unrock(ex); ex.rock = null; }

// work out the rock and put it on (after the footing). dig: { F: [x, y, z] N, at: [x, y, z] } in the world, or null.
// room(dp, dr): how much of a rock of dp, dr (deg) the machine has room for, 0 to 1 (steel against steel: the truck); a
// rock held short is held there, its speed into the steel stopped
export function rock(ex, dt, loadKg = 0, dig = null, room = null) {
  const R = ex.rock || (ex.rock = { p: 0, r: 0, vp: 0, vr: 0, on: false, n: 0, P: new Float64Array(3 * NP), V: new Float64Array(3 * NP), A: new Float64Array(3 * NP), x: NaN, z: NaN, tp: 0, tr: 0 });
  const c = { cp: Math.cos((ex.pitch || 0) * D2R), sp: Math.sin((ex.pitch || 0) * D2R), cr: Math.cos((ex.roll || 0) * D2R), sr: Math.sin((ex.roll || 0) * D2R),
    ch: Math.cos(ex.heading * D2R), sh: Math.sin(ex.heading * D2R) };
  parts(ex, loadKg);
  for (let i = 0; i < NP; i++) {
    toWorld(c, B[3 * i], B[3 * i + 1], B[3 * i + 2], Wd, 3 * i);
    Wd[3 * i] += ex.pos[0]; Wd[3 * i + 1] += ex.pos[1]; Wd[3 * i + 2] += ex.pos[2];
  }
  // a jump (start over, a reset, the first step): start still
  const jump = !(dt > 0) || R.n === 0 || !(Math.abs(ex.pos[0] - R.x) < 1 && Math.abs(ex.pos[2] - R.z) < 1);
  R.x = ex.pos[0]; R.z = ex.pos[2];
  if (jump) {
    R.P.set(Wd); R.V.fill(0); R.A.fill(0); R.n = 1; R.p = 0; R.r = 0; R.vp = 0; R.vr = 0; R.tp = 0; R.tr = 0;
  } else {
    // each part's acceleration in the world (velocity from the last step, then its change; both smoothed over 30 ms:
    // the settling pose moves in small steps)
    const k = 1 - Math.exp(-dt / ROCK.smooth);
    let tx = 0, ty = 0, tz = 0;
    for (let i = 0; i < NP; i++) for (let j = 0; j < 3; j++) {
      const n = 3 * i + j, v = (Wd[n] - R.P[n]) / dt, v0 = R.V[n];
      R.V[n] += (v - v0) * k; R.A[n] += ((R.V[n] - v0) / dt - R.A[n]) * k; R.P[n] = Wd[n];
    }
    // the turning push about the middle of the tracks at the ground: each part pushes back by m x a, the dirt at the teeth.
    // Not while the footing has it falling or tipping over a crest as fast as it can (f.free): gravity turns it then, the
    // tracks are not pressed; the landing is (the stop shows as a sharp slowing once it is down)
    const free = ex.foot && (ex.foot.free || ex.foot.plant);   // falling, tipping over a crest, or held up on its bucket: not the ground's give
    for (let i = 0; i < NP && !free; i++) {
      const dx = Wd[3 * i] - ex.pos[0], dy = Wd[3 * i + 1] - ex.pos[1], dz = Wd[3 * i + 2] - ex.pos[2];
      const fx = -M[i] * R.A[3 * i], fy = -M[i] * R.A[3 * i + 1], fz = -M[i] * R.A[3 * i + 2];
      tx += dy * fz - dz * fy; ty += dz * fx - dx * fz; tz += dx * fy - dy * fx;
    }
    // the turning weight about the middle of the tracks at the ground, from where the parts are now (body frame)
    let Ip = ROCK.ownP, Ir = ROCK.ownR;
    for (let i = 0; i < NP; i++) {
      const x = B[3 * i], y = B[3 * i + 1], z = B[3 * i + 2];
      Ip += M[i] * (x * x + y * y); Ir += M[i] * (y * y + z * z);
    }
    R.Ip = Ip; R.Ir = Ir;
    // not while the bucket is planted either: settle already rests the machine on it, the push is in that pose (rocked on
    // top of it, the machine floated off its tracks or tipped past the hold: checker, 2 Dec)
    if (dig && dig.F && !(ex.foot && ex.foot.plant)) {
      const dx = dig.at[0] - ex.pos[0], dy = dig.at[1] - ex.pos[1], dz = dig.at[2] - ex.pos[2], [fx, fy, fz] = dig.F;
      tx += dy * fz - dz * fy; ty += dz * fx - dx * fz; tz += dx * fy - dy * fx;
    }
    const tb = [0, 0, 0]; toBody(c, tx, ty, tz, tb);
    R.tp = tb[2]; R.tr = tb[0];   // pitch about body z (+ nose up), roll about body x (+ right side down)
    // spring (the ground's give under the shoes) and damper, semi-implicit (stable at any step this game uses: it rocks at
    // about 2 Hz in pitch, 2.5 in roll)
    const wp = Math.sqrt(ROCK.ks * SP / Ip), wr = Math.sqrt(ROCK.ks * SR / Ir), mx = ROCK.max * D2R;
    R.fp = wp / (2 * Math.PI); R.fr = wr / (2 * Math.PI);
    const p0 = R.p, r0 = R.r;   // the last step's rock (deg)
    let p = R.p * D2R, r = R.r * D2R;
    R.vp += (R.tp / Ip - wp * wp * p - 2 * ROCK.zeta * wp * R.vp) * dt;
    R.vr += (R.tr / Ir - wr * wr * r - 2 * ROCK.zeta * wr * R.vr) * dt;
    p += R.vp * dt; r += R.vr * dt;
    // the springs bottom out: held at the limit, no speed into it
    if (p > mx) { p = mx; if (R.vp > 0) R.vp = 0; } else if (p < -mx) { p = -mx; if (R.vp < 0) R.vp = 0; }
    if (r > mx) { r = mx; if (R.vr > 0) R.vr = 0; } else if (r < -mx) { r = -mx; if (R.vr < 0) R.vr = 0; }
    R.p = p / D2R; R.r = r / D2R;
    // steel against steel: only as much rock as there is room for (the bucket resting on or swinging at the truck)
    const f = room && (R.p !== 0 || R.r !== 0) ? room(R.p, R.r) : 1;
    R.held = f < 1;
    // eased there, never snapped: no more than ROCK.ease deg/s off the last step's rock. The boom and arm come down onto
    // the truck in the pose without the rock (steel.limit), so with the bucket sliding along the rim the whole rock was
    // cut to nothing in one step, up to 0.07 deg (1.2 cm at the bucket), about 9 times a second: a stutter (1 Dec, b39).
    // Eased, the bucket sits up to ROCK.slack past it (into the 1.5 cm skin, never the steel) for a few steps; a bigger
    // cut (the bucket brought down hard on the truck while rocking toward it) still snaps to within the slack (checker 3 Dec)
    if (f < 1) {
      const e = ROCK.ease * dt, k = ROCK.slack, tp = R.p * f, tr = R.r * f, cl = (v, a) => Math.max(-a, Math.min(a, v));
      R.p = tp + cl(p0 + cl(tp - p0, e) - tp, k); R.r = tr + cl(r0 + cl(tr - r0, e) - tr, k); R.vp = 0; R.vr = 0;
    }
  }
  // it rocks about the end (or edge) of the tracks that stays on the ground, not their middle: tilted about the middle
  // the low end dug about 2.4 cm into the ground at 0.8 deg (checker, 2 Dec); a real one lifts its light end. So the
  // machine rises by what its lowest shoe corner would have sunk (small angles: pitch about the cross axis, the track
  // ends at x0 and x1; roll about the long axis, the shoes' outer edges)
  const sp = Math.sin(R.p * D2R), sr = Math.abs(Math.sin(R.r * D2R)), E = TRACK.halfGauge + TRACK.shoeW / 2;
  R.dy = Math.max(0, E * sr - Math.min(TRACK.x0 * sp, TRACK.x1 * sp));
  ex.pitch = (ex.pitch || 0) + R.p; ex.roll = (ex.roll || 0) + R.r; ex.pos[1] += R.dy; R.on = true;
  return R;
}
