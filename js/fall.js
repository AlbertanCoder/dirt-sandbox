// Falling dirt, drawn (drawing only: the clods fly and land as the physics says; the books never see this). PLAN_RUN2
// item 3, the bucket dump (research autopilot/research/item3_dump.md): real dirt leaves a bucket as one opaque body as
// wide as the mouth, broken plates packed edge to edge, that breaks into clumps lower down; clay throws no dust. Ours
// (to green-64) showed one flying clod in seven as a round crumb about half the size of its own dirt and the rest as
// see-through grain cards: well under 5% of the falling dirt drawn solid, a haze (the owner: "when you dump it, it turns to
// dust"). Now every flying clod of dirt shows as broken plates (the bite's slab shapes) holding its own dirt: their
// size comes from the plate shape's own volume (a hull of 13 points fills only about a sixth of the ball round it).
// Pieces of all sizes, as real broken dirt (clay plates 5 to 30 cm): about half the clods are one plate, a fifth two,
// the rest a clump of seven, the biggest in the middle and the rest round it in about the one plate's room. Where the
// stream is thick (leaving the lip) they crowd into one body; lower down, where it has spread, they read as clumps.
// Sand runs as grain, it does not break into plates: over 25 to 60% sand the share of clods drawn as plates fades (as
// the bite's slabs), so a sandy load falls as plates and grain together, never all plates then all grain at half sand
// (checker, round 1). A piece does not vanish where it lands (it popped, 7 cm up): the clods that melt in settle into
// the dirt over SETTLE s, sinking and shrinking away; the ones that stay lying out move the last few cm to where they
// lie as the same pieces (js/main.js).
// makeFall(THREE, { vols, share, small }): vols, the three plate shapes' volumes at scale 1 (two till shapes, one topsoil);
//   share [one plate, two] of the clods under BIG_V (the rest a clump); small { v, share }: its own shares for a clod under v m3
//   .plate(seed, s): is a clod with sand share s drawn as plates (else the old way, grain and a crumb)
//   .put(seed, x, y, z, vol, f, s, spin, Ms, shapes): sets Ms[i] and shapes[i] (0, 1 till, 2 topsoil) for each of the
//   clod's pieces and gives how many (FALL_MAX at most). vol its dirt (m3), f its topsoil share, s its sand share, spin
//   the time (s)
//   .settle(k, out): a landed clod k (0 to 1) of the way settled in: out[0] how far down (in .size(vol)), out[1] its scale
export function hullVolume(geo) {   // a closed hull's volume at scale 1 (m3), from its triangles
  const p = geo.getAttribute('position'), ix = geo.getIndex();
  const n = ix ? ix.count : p.count, at = (i) => (ix ? ix.getX(i) : i);
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    const a = at(i), b = at(i + 1), c = at(i + 2);
    const ax = p.getX(a), ay = p.getY(a), az = p.getZ(a), bx = p.getX(b), by = p.getY(b), bz = p.getZ(b), cx = p.getX(c), cy = p.getY(c), cz = p.getZ(c);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(v);
}
const mix = (a) => { let h = Math.imul(a ^ (a >>> 16), 0x45d9f3b) >>> 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const PLANS = [[1], [0.62, 0.38], [0.38, 0.22, 0.16, 0.11, 0.07, 0.04, 0.02], [0.45, 0.3, 0.25]];
export const FALL_MAX = 7, SETTLE = 0.3, BIG_V = 0.008;
export function makeFall(THREE, opt) {
  const vols = opt.vols, shareAll = opt.share ?? [0.45, 0.2], small = opt.small || null;
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _o = new THREE.Vector3();
  const put = (sd, x, y, z, vol, f, s, spin, Ms, shapes, key = vol) => {   // (key: its whole volume, where vol is a piece shrinking away as it settles in)
    // a big chunk (8 litres or more: 25 cm and up) holds together as it falls: one block, now and then split in two
    // (a clod under 1.2 litres splits three ways, not seven: its smallest piece would be a 3 cm crumb)
    const share = small && key < small.v ? small.share : shareAll;
    const h = mix(sd), u = (h & 1023) / 1023, plan = PLANS[vol >= BIG_V ? (u < 0.75 ? 0 : 1) : u < share[0] ? 0 : u < share[0] + share[1] ? 1 : vol < 0.0012 ? 3 : 2];
    const h1 = (sd & 1023) / 1023, h2 = ((sd >>> 10) & 1023) / 1023, h3 = ((sd >>> 20) & 1023) / 1023, top = f > 0.5;
    const whole = Math.cbrt(Math.max(0, vol) / vols[0]);   // the one plate's size: the clump keeps to about its room
    _qc.setFromEuler(_e.set(h1 * 6.3 + spin * (h2 - 0.5) * 3, h2 * 6.3 + spin * (h3 - 0.5) * 3, h3 * 6.3));
    for (let i = 0; i < plan.length; i++) {
      const g = i ? mix(sd + 977 * i) : sd, a1 = (g & 1023) / 1023, a2 = ((g >>> 10) & 1023) / 1023, a3 = ((g >>> 20) & 1023) / 1023;
      const shape = top ? 2 : (g >>> 30) & 1, b = 0.9 + 0.2 * a1, size = (0.9 + 0.2 * a2) * Math.cbrt(Math.max(0, vol) * plan[i] / vols[shape]);
      // its place in the clump: the biggest in the middle, the rest round it, each its own size off the middle
      if (i === 0 || plan.length === 1) _o.set(0, 0, 0);
      else { const th = 6.283 * a1, ph = Math.acos(2 * a3 - 1), d = 0.55 * whole * (0.6 + 0.4 * a2); _o.set(d * Math.sin(ph) * Math.cos(th), d * Math.cos(ph), d * Math.sin(ph) * Math.sin(th)).applyQuaternion(_qc); }
      _q.setFromEuler(_e.set(a1 * 6.3 + spin * (a2 - 0.5) * 8, a2 * 6.3 + spin * (a3 - 0.5) * 8, a3 * 6.3));
      Ms[i].compose(_p.set(x + _o.x, y + _o.y, z + _o.z), _q, _s.set(size, size * b, size / b));
      shapes[i] = shape;
    }
    return plan.length;
  };
  const plate = (sd, s) => mix(sd ^ 0x2c1b3c6d) / 4294967296 >= smooth(0.25, 0.6, s);
  // settling in: down by under half its size (to about the dirt's top: never far through a thin layer onto steel) as it
  // shrinks to a few cm
  const settle = (k, out) => { const u = smooth(0, 1, k); out[0] = 0.45 * u; out[1] = 1 - 0.85 * u; return out; };
  return { put, plate, settle, size: (vol) => Math.cbrt(Math.max(0, vol) / vols[0]) };
}
