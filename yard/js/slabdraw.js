// How the blocks of a cave-in are drawn (slabs.js): each one a solid lump of soil with flat broken faces and chipped corners, the old ground
// top on top (the dry colour) and fresh broken soil everywhere else, the soil photo on it as on the ground, moving with the block; and the
// crumbs that break off where a block lands, all in one drawing. Only drawn: the dirt itself is in the ground (slabs.js blockDown, crumbDown)
// once they stop, and they stay drawn on top until the bucket digs by them or the ground rises over them.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { DRY, NOISE, tone } from './groundlook.js?b=27ede1ba89';

const CAPC = 4000;   // (most crumbs drawn at once)

export function slabDraw(scene, G, ready) {
  const U = { pT: { value: null }, on: { value: 0 } };
  ready.then((s) => { if (s && s.on) { U.pT.value = s.till; U.on.value = 1; } });
  { const d = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); d.needsUpdate = true; U.pT.value = d; }
  // the soil photo over each face, in the block's own space so it moves with it, and fine relief: soil broken off a wall is rough all over, not a cut stone
  const soil = (opt, key) => {
    const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1, metalness: 0, envMapIntensity: 1, ...opt });   // (little sky in it: at a grazing angle the sky showed as blue glints, judge 19 Dec)
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U);
      s.vertexShader = 'attribute vec3 aW; varying vec3 vO; varying vec3 vNo;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vO = aW; vNo = normal;');
      s.fragmentShader = 'uniform sampler2D pT; uniform float on; varying vec3 vO; varying vec3 vNo;\n' + NOISE + 'vec4 tri(sampler2D t, vec3 p, vec3 w, float k) { return texture2D(t, p.zy * k) * w.x + texture2D(t, p.xz * k) * w.y + texture2D(t, p.xy * k) * w.z; }\n' +
        s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n { vec3 w3 = pow(abs(normalize(vNo)), vec3(4.0)); w3 /= w3.x + w3.y + w3.z; vec4 ph = tri(pT, vO + 3.7, w3, 0.67); diffuseColor.rgb *= mix(vec3(1.0), ph.rgb * 2.0, on) * (0.5 + 0.7 * vn(vO * 4.5)) * (0.75 + 0.5 * vn(vO * 23.0)) * mix(1.0, 0.75, smoothstep(0.55, 0.75, vn(vO * 9.0 + 4.0))); diffuseColor.r *= 0.93; }')
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = knock(normal, vViewPosition, 0.07 * vn(vO * 7.0) + 0.025 * vn(vO * 21.0) + 0.008 * vn(vO * 70.0));')
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directSpecular *= 0.15; reflectedLight.indirectSpecular *= 0.0;');   // (soil is matte: at a grazing angle the sky showed in it as blue, judge 19 Dec)
    };
    mat.customProgramCacheKey = () => key; return mat;
  };
  const mat = soil({ vertexColors: true }, 'slab2'), dry = DRY.map((c) => new THREE.Color(c)), col = new THREE.Color(), shown = new Map();
  // one block's shape: the hull of its furthest corners in 26 directions, most of them chipped (three points pulled in a little, at random): a few
  // big broken faces with knocked-off corners, not a box and not a rounded stone
  const make = (b, smooth = false) => {
    let s = b.id * 9301 + 49297; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, pts = [];
    for (const p of b.pts) { if (smooth || r() < 0.25) { pts.push(new THREE.Vector3(p[0], p[1], p[2])); continue; } for (let e = 0; e < 3; e++) { const u = 1 - 0.05 - 0.13 * r(); pts.push(new THREE.Vector3(p[0] * u + (r() - 0.5) * 0.05, p[1] * u + (r() - 0.5) * 0.05, p[2] * u + (r() - 0.5) * 0.05)); } }
    const g = new ConvexGeometry(pts), n = g.attributes.normal, P = g.attributes.position, c = new Float32Array(P.count * 3), t = tone(b.kind, b.wet), cut = new THREE.Color(t.r, t.g, t.b), o = b.c || [0, 0, 0], f = 0.95 + 0.15 * r();
    const aW = new Float32Array(P.count * 3); for (let v = 0; v < P.count; v++) { aW[3 * v] = P.getX(v) + o[0]; aW[3 * v + 1] = P.getY(v) + o[1]; aW[3 * v + 2] = P.getZ(v) + o[2]; } g.setAttribute('aW', new THREE.BufferAttribute(aW, 3));
    for (let v = 0; v < P.count; v += 3) { let up = 0, y = 0; for (let e = 0; e < 3; e++) { up += n.getY(v + e) / 3; y += P.getY(v + e) / 3; } const top = up > 0.8 && y > b.top - 0.06; col.copy(cut).lerp(top ? dry[b.topKind ?? b.kind] : cut, 0.35).multiplyScalar(top ? 0.9 : f); col.b *= 0.85; col.g *= 0.95; col.g = Math.min(col.g, col.r * 0.9); col.b = Math.min(col.b, col.g * 0.78);   /* (always a brown, never a grey that reads blue beside the brown, 19 Dec judge) (one shade a block: pieces of one slab side by side show no tiles) */ for (let e = 0; e < 3; e++) c.set([col.r, col.g, col.b], 3 * (v + e)); }   // (as dark as the pit's own walls in the same light, measured on the 19 Dec pictures)
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
  };
  // the crumbs: one shape, turned and stretched differently each time, coloured as the block they broke off
  const cg = (() => { let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, p = []; for (let k = 0; k < 14; k++) { const a = r() * 6.283, z = 2 * r() - 1, q = Math.sqrt(1 - z * z), l = 0.75 + 0.25 * r(); p.push(new THREE.Vector3(q * Math.cos(a) * l, z * l * 0.75, q * Math.sin(a) * l)); } const g = new ConvexGeometry(p); g.setAttribute('aW', g.attributes.position.clone()); return g; })();
  const crumbs = new THREE.InstancedMesh(cg, soil({}, 'crumb2'), CAPC); crumbs.count = 0; crumbs.castShadow = crumbs.receiveShadow = true; crumbs.frustumCulled = false; crumbs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  crumbs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPC * 3), 3); scene.add(crumbs);
  // while a slab comes down whole it is drawn as one piece (the hull of all its blocks, in its first block's frame, moving as that block does): drawn as
  // its pieces from the start, the cracks between them showed on the wall before it moved (judge, 19 Dec: "painted on like tiles")
  const whole = new Map(), slabOf = (sl) => { const b0 = sl.blocks[0], pts = []; for (const b of sl.blocks) for (const p of b.pts) pts.push([p[0] + b.c[0] - b0.c[0], p[1] + b.c[1] - b0.c[1], p[2] + b.c[2] - b0.c[2]]); const top = Math.max(...sl.blocks.map((b) => b.top + b.c[1] - b0.c[1])); return make({ id: b0.id, pts, top, c: b0.c, kind: b0.kind, topKind: b0.topKind, wet: b0.wet }, true); };
  const M = new THREE.Matrix4(), V = new THREE.Vector3(), S = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), tones = new Map();
  return {
    // t: how far the picture is from the step before to this one (0 to 1)
    draw(t = 1) {
      const now = new Set(), hide = new Set();
      for (const sl of G.falling || []) { if (!sl.blocks.every((b) => b.state === 0 && b.age < 60)) continue; let m = whole.get(sl); if (!m) whole.set(sl, m = slabOf(sl)); const b = sl.blocks[0]; m.position.set(b.pp[0] + (b.p[0] - b.pp[0]) * t, b.pp[1] + (b.p[1] - b.pp[1]) * t, b.pp[2] + (b.p[2] - b.pp[2]) * t); qa.set(...b.pq); qb.set(...b.q); m.quaternion.slerpQuaternions(qa, qb, t); m.scale.setScalar(b.sc ?? 1); hide.add(sl); for (const q of sl.blocks) now.add(-q.id); }
      for (const [sl, m] of whole) if (!hide.has(sl)) { scene.remove(m); m.geometry.dispose(); whole.delete(sl); }
      for (const b of G.blocks || []) {
        now.add(b.id); let m = shown.get(b.id); if (!m) shown.set(b.id, m = make(b, true)); if (b.state > 0 && !m.chipped) { scene.remove(m); m.geometry.dispose(); shown.set(b.id, m = make(b)); m.chipped = true; } m.visible = !now.has(-b.id);   // (smooth while it is still part of the slab, chipped once it has broken off)
        m.position.set(b.pp[0] + (b.p[0] - b.pp[0]) * t, b.pp[1] + (b.p[1] - b.pp[1]) * t, b.pp[2] + (b.p[2] - b.pp[2]) * t); qa.set(...b.pq); qb.set(...b.q); m.quaternion.slerpQuaternions(qa, qb, t);
        m.scale.setScalar(b.sc ?? 1);
        if (b.fade) { const u = Math.min(1, (G.k - b.fade) / 24); m.position.y -= 1.2 * b.r * u * u; }   // (the bucket dug there: it sinks into the heap its dirt is in)
      }
      for (const [id, m] of shown) if (!now.has(id)) { scene.remove(m); m.geometry.dispose(); shown.delete(id); }
      let k = 0; const C = crumbs.instanceColor.array;
      for (const c of G.crumbs || []) {
        if (k >= CAPC) break; const pp = c.pp || c.p; V.set(pp[0] + (c.p[0] - pp[0]) * t, pp[1] + (c.p[1] - pp[1]) * t, pp[2] + (c.p[2] - pp[2]) * t); if (c.fade) V.y -= 1.5 * c.r * Math.min(1, (G.k - c.fade) / 20);
        qa.set(...c.pq); qb.set(...c.q); qa.slerp(qb, t); const h = c.id * 0.618 % 1; S.set(c.r * (0.8 + 0.4 * h), c.r * (0.7 + 0.3 * ((h * 7) % 1)), c.r * (0.8 + 0.4 * ((h * 13) % 1))); M.compose(V, qa, S); crumbs.setMatrixAt(k, M);
        const key = c.kind * 10 + Math.round(c.wet * 4); let tn = tones.get(key); if (!tn) tones.set(key, tn = tone(c.kind, c.wet)); const f = 0.9 + 0.25 * ((h * 29) % 1); C[3 * k] = tn.r * f; C[3 * k + 1] = Math.min(tn.g * 0.95, tn.r * 0.9) * f; C[3 * k + 2] = Math.min(tn.b * 0.85, tn.g * 0.7) * f; k++;
      }
      crumbs.count = k; crumbs.instanceMatrix.needsUpdate = true; crumbs.instanceColor.needsUpdate = true;
    },
    count: () => shown.size,
  };
}
