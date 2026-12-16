// What the dirt's push does to the arm (PLAN_SOIL2 step 4). The push on the bucket ([x, y, z N, turn about the pin N m],
// js/soil2.js) as a turning force at each of the arm's three pins; a ram slows as its load comes up and stands still at
// its most (the relief valve). Only a push AGAINST the way a joint is asked to go slows it.
// MAX: turning force each joint can give (N m): the bucket 125 kN at its teeth (the published breakout), the arm 100 kN
// at the teeth, the boom down about what lifts the machine's front (js/footing.js plantCheck does the lifting).
export const ARMMAX = { bucket: 125e3 * 1.53, stick: 100e3 * 4.4, boomUp: 620e3, boomDown: 430e3 };
export function armFeel(ex, max = ARMMAX) {
  const S = { boom: [0, 0], stick: [0, 0], bucket: [0, 0] }, out = { boom: [1, 1], stick: [1, 1], bucket: [1, 1] };
  return {
    load: S,
    // the share of its speed each joint keeps: [the + way, the - way]
    slow(F) {
      const { P, S: A } = ex.pinsHouse(), b = ex.rig.boom, fx = F[0], fy = F[1], t = F[3], yaw = (ex.heading + ex.q.swing) * Math.PI / 180, f = fx * Math.cos(yaw) - F[2] * Math.sin(yaw);
      const tS = t + (P[0] - A[0]) * fy - (P[1] - A[1]) * f, tB = t + (P[0] - b[0]) * fy - (P[1] - b[1]) * f;
      // (boom + turns the arm up, stick + and bucket + turn theirs down: excavator.js bucketPose)
      const T = { boom: [-tB / max.boomUp, tB / max.boomDown], stick: [tS / max.stick, -tS / max.stick], bucket: [t / max.bucket, -t / max.bucket] };
      for (const j in S) for (let d = 0; d < 2; d++) { const to = Math.max(0, T[j][d]); S[j][d] += (to - S[j][d]) * (to > S[j][d] ? 0.5 : 0.15); const q = Math.min(1, S[j][d]); out[j][d] = 1 - q * q; }
      return out;
    },
  };
}
