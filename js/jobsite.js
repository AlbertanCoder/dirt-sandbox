// A job on the ground: the surveyor's marks (lath at the house corners with the cut written on, paint along the dig
// line), the cab's GPS grade screen, and the running job (time, fuel, the floor measured against grade). The rules and
// the money are in js/job.js; main.js calls start / stop / tick / draw, menu.js shows the job statement.
import { jobById, layout, layoutLines, lineNear, LineWatch, measureFloor, JobRun, statement, starsFor, Company, pileSpots, pileCheck } from './job.js?b=2164515e5d';

const SAVE_KEY = 'dirtsandbox.v1';   // the same save as the settings (js/menu.js): the company sits beside them
export const localStore = {
  load() { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); return s && s.company; } catch (e) { return null; } },
  save(c) { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') || {}; s.company = c; localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) { /* storage blocked */ } },
};

function signFace(THREE, big, small) {   // a site sign: black on white plywood
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = '#f2eee4'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#222'; g.lineWidth = 6; g.strokeRect(5, 5, 246, 118);
  g.fillStyle = '#111'; g.textAlign = 'center'; g.font = 'bold 52px system-ui, sans-serif'; g.fillText(big, 128, small ? 66 : 84);
  if (small) { g.font = 'bold 24px system-ui, sans-serif'; g.fillText(small, 128, 104); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function lathTag(THREE, lines) {   // the writing on a lath: black marker on a white strip
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#f4efe2'; g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#111'; g.textAlign = 'center'; g.font = 'bold 40px system-ui, sans-serif';
  g.save(); g.translate(32, 128); g.rotate(-Math.PI / 2);   // written along the stake, read with the head tilted
  lines.forEach((t, k) => g.fillText(t, 0, (k - (lines.length - 1) / 2) * 40 + 14));
  g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class JobSite {
  constructor(THREE, scene, grid) {
    Object.assign(this, { THREE, scene, grid, def: null, site: null, run: null, floor: null, floorT: 0, marks: null, dashes: [], lines: null, watch: null, pileGround: null, spots: null, pile0: null, soil: null });
    this.company = new Company(localStore);
    // the GPS screen: a small panel, top right under the buttons (hidden by CSS outside play)
    const el = document.createElement('div'); el.id = 'gps'; el.className = 'panel'; el.style.display = 'none';
    el.innerHTML = '<div class="gpsTop"><span>GPS: teeth to grade</span><b id="gpsNum">-</b></div><canvas id="gpsPic"></canvas>';
    document.body.appendChild(el); this.el = el; this.num = el.querySelector('#gpsNum'); this.cv = el.querySelector('#gpsPic');
  }
  get on() { return !!this.def; }
  // the pile ground beside the pad (js/main.js, Dirt Physics' grid): { area: [x0, z0, x1, z1], tally(x0, z0, x1, z1) ->
  // { loose, topsoil } loose m3, groundAt(x, z) }, and soil = { swell, topsoilDepth }. Without it a job has no piles
  setPiles(P, soil) { this.pileGround = P; this.soil = soil; }
  pileTally() {   // each spot's dirt since the job started
    const P = this.pileGround, out = {};
    for (const k of ['topsoil', 'backfill']) { const t = P.tally(...this.spots[k]), b = this.pile0[k]; out[k] = { loose: Math.max(0, t.loose - b.loose), topsoil: Math.max(0, t.topsoil - b.topsoil) }; }
    return out;
  }
  piles() { return this.spots && this.run ? pileCheck(this.def, this.site, this.soil, this.pileTally()) : null; }

  // start a job: where the floor goes (spot: {cx, cz, heading}), the marks, a fresh clock and fuel count
  start(id, spot, trucks = 1) {
    this.stop();
    const def = jobById(id); if (!def) return false;
    this.def = def; this.site = layout(def, this.grid, spot.cx, spot.cz, spot.heading);
    this.run = new JobRun(def, this.site, trucks); this.floor = measureFloor(this.grid, this.site); this.floorT = 0;
    this.lines = layoutLines(def, this.site); this.watch = new LineWatch(this.grid, this.lines);
    if (this.pileGround && def.piles) {
      this.spots = pileSpots(this.pileGround.area);
      this.pile0 = { topsoil: this.pileGround.tally(...this.spots.topsoil), backfill: this.pileGround.tally(...this.spots.backfill) };
    }
    this.drawMarks(); this.el.style.display = '';
    return true;
  }
  stop() {
    if (this.marks) {   // geometry, materials and the written tags go with the marks (checker 3 Dec: materials leaked per job)
      this.scene.remove(this.marks);
      this.marks.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    }
    this.marks = null; this.dashes = []; this.def = null; this.site = null; this.run = null; this.floor = null; this.lines = null; this.watch = null; this.spots = null; this.pile0 = null; this.pileNow = null;
    this.el.style.display = 'none';
  }
  tick(dt, exEffort, trEffort, truckOn) {
    if (!this.run) return;
    this.run.tick(dt, exEffort, trEffort, truckOn);
    this.floorT += dt;
    if (this.floorT >= 1) { this.floorT = 0; this.floor = measureFloor(this.grid, this.site); this.pileNow = this.piles(); this.wipePaint(); }   // once a game second (about 1 ms)
  }
  // the teeth (world points along the cutting edge) against the buried lines: a strike goes on the job (repair, hours,
  // star) and is returned ({ line, at: [x, y, z] on the pipe }) for main.js to show; null when nothing was struck
  strikeCheck(points) {
    if (!this.watch || !this.run) return null;
    const h = this.watch.check(points); if (h) this.run.strike(h.line);
    return h;
  }
  // tests only: strike line `id` where it passes nearest the floor's middle, as the teeth would
  testStrike(id) {
    const l = this.watch && this.watch.lines.find((k) => k.id === id); if (!l || !this.run) return null;
    const n = lineNear(this.grid, l, this.site.cx, this.site.cz); this.run.strike(l); l.armed = false;
    return { line: l, at: [n.q[0], n.y, n.q[1]] };
  }
  // the job's numbers so far (for the panel): costs as if the job ended now, without the contract
  sofar(loads) {
    // (without the pile charges: before the dig they would charge for every pile not yet made. The pile rows show those)
    const st = statement(this.run, { share: 1, overDig: 0, cells: 1, dirty: 0 }, loads);
    return { floor: this.floor, spent: -st.rows.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0), hours: this.run.t / 3600, piles: this.pileNow || null };
  }
  // the builder checks the floor and pays: statement, stars, the company's books
  finish(loads) {
    this.floor = measureFloor(this.grid, this.site);
    const piles = this.piles(), st = statement(this.run, this.floor, loads, piles), stars = starsFor(this.run, this.floor, piles);
    const book = this.company.settle(this.def.id, st, stars);
    const out = { job: this.def, st, stars, floor: this.floor, piles, book, company: { ...this.company.d } };
    this.stop();
    return out;
  }

  // ------------------------------------------------------------------ the surveyor's marks
  drawMarks() {
    const T = this.THREE, s = this.site, g = new T.Group(); g.name = 'job marks';
    // lath: one for each house corner, set back 5 m out along the diagonal (an offset stake, out of the dig)
    const lath = new T.BoxGeometry(0.045, 1.25, 0.018); lath.translate(0, 0.62, 0);
    const tagGeo = new T.PlaneGeometry(0.044, 0.34); tagGeo.translate(0, 0.86, 0.0095);   // the cut, in big marker: C 2.40
    const tagBack = tagGeo.clone(); tagBack.rotateY(Math.PI);   // written on both faces, so it reads from either side
    const rib = new T.PlaneGeometry(0.035, 0.42); rib.translate(0, -0.21, 0);   // flagging tape tied at the top, hanging in the breeze
    const wood = new T.MeshStandardMaterial({ color: 0xd2b07a, roughness: 0.9 });
    const blue = new T.MeshStandardMaterial({ color: 0x1f6fe0, roughness: 0.6, side: T.DoubleSide });
    const tag = new T.MeshBasicMaterial({ map: lathTag(T, [`C ${this.def.depth.toFixed(2)}`]) });
    const hx = this.def.house[0] / 2, hz = this.def.house[1] / 2, off = 5 / Math.SQRT2;   // 5 m out from the house corner: clear of a sloped wall
    for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const [x, z] = s.at(a * (hx + off), b * (hz + off));
      const st = new T.Group(), m = new T.Mesh(lath, wood), t = new T.Mesh(tagGeo, tag), t2 = new T.Mesh(tagBack, tag);
      const r = new T.Mesh(rib, blue), r2 = new T.Mesh(rib, blue);
      m.castShadow = true;
      r.position.set(0.02, 1.22, 0); r.rotation.set(0.15, 0.4 + a * 0.5, 0.75);   // two tails, blown out to one side
      r2.position.set(0.02, 1.22, 0); r2.rotation.set(-0.1, 0.9 + b * 0.4, 0.55);
      st.add(m, t, t2, r, r2); st.position.set(x, this.origAt(x, z), z);
      st.rotation.y = Math.atan2(s.cx - x, s.cz - z);   // the writing faces the dig
      st.rotation.z = 0.035 * a; g.add(st);
    }
    // paint: a dashed orange line on the ground along the edge of the floor (the dig line); gone where it is dug away
    const dash = new T.PlaneGeometry(0.45, 0.07); dash.rotateX(-Math.PI / 2);
    const paint = new T.MeshBasicMaterial({ color: 0xff4a12, transparent: true, opacity: 0.88, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const L = s.L / 2, W = s.W / 2, edges = [[[-L, -W], [L, -W]], [[L, -W], [L, W]], [[L, W], [-L, W]], [[-L, W], [-L, -W]]];
    for (const [[u0, v0], [u1, v1]] of edges) {
      const len = Math.hypot(u1 - u0, v1 - v0), n = Math.round(len / 0.75);
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n, [x, z] = s.at(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f), y = this.origAt(x, z);
        const d = new T.Mesh(dash, paint); d.position.set(x, y + 0.012, z);
        d.rotation.y = s.heading + Math.atan2(-(v1 - v0), u1 - u0) + (Math.random() - 0.5) * 0.08;
        d.renderOrder = 2; g.add(d); this.dashes.push({ d, x, z, y });
      }
    }
    // the buried lines: paint along each in its colour (a short dash every metre, as the locator sprays them), a lath
    // every 5 m half a metre to its outer side with tape of its colour and what and how deep written on it (GAS 1.0),
    // and the pipe itself under the ground: it shows once it is dug down to
    const G = this.grid, inGrid = (x, z) => x >= G.x0 && z >= G.z0 && x <= G.x0 + (G.nx - 1) * G.dx && z <= G.z0 + (G.nz - 1) * G.dx;
    const [ox, oz] = s.at(0, 0), [vx1, vz1] = s.at(0, 1), vx = vx1 - ox, vz = vz1 - oz;   // across the floor, toward +v
    for (const l of this.lines || []) {
      const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]), ux = (l.b[0] - l.a[0]) / len, uz = (l.b[1] - l.a[1]) / len;
      const col = new T.MeshBasicMaterial({ color: l.color, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      const tape = new T.MeshStandardMaterial({ color: l.color, roughness: 0.6, side: T.DoubleSide });
      const word = new T.MeshBasicMaterial({ map: lathTag(T, [`${l.id.toUpperCase()} ${l.depth.toFixed(1)}`]) });
      let m0 = Infinity, m1 = -Infinity;
      for (let m = 0; m <= len; m += 0.25) if (inGrid(l.a[0] + ux * m, l.a[1] + uz * m)) { m0 = Math.min(m0, m); m1 = Math.max(m1, m); }
      if (!(m1 > m0)) continue;
      for (let m = m0 + 0.5; m < m1; m += 1.0) {
        const x = l.a[0] + ux * m, z = l.a[1] + uz * m, y = this.origAt(x, z), d = new T.Mesh(dash, col);
        d.position.set(x, y + 0.012, z); d.rotation.y = Math.atan2(-uz, ux) + (Math.random() - 0.5) * 0.1; d.renderOrder = 2;
        g.add(d); this.dashes.push({ d, x, z, y });
      }
      for (let m = m0 + 1.5; m < m1; m += 5) {
        const x = l.a[0] + ux * m + vx * l.side * 0.5, z = l.a[1] + uz * m + vz * l.side * 0.5;
        if (!inGrid(x, z)) continue;
        const st = new T.Group(), w = new T.Mesh(lath, wood), t = new T.Mesh(tagGeo, word), t2 = new T.Mesh(tagBack, word), r = new T.Mesh(rib, tape), r2 = new T.Mesh(rib, tape);
        w.castShadow = true; r.position.set(0.02, 1.22, 0); r.rotation.set(0.15, 0.6, 0.75); r2.position.set(0.02, 1.22, 0); r2.rotation.set(-0.1, 1.1, 0.55);
        st.add(w, t, t2, r, r2); st.position.set(x, this.origAt(x, z), z);
        st.rotation.y = Math.atan2(-vx * l.side, -vz * l.side);   // the writing faces the dig
        g.add(st);
      }
      // the pipe follows the ground's own rolls at its depth, as the strike reads it (job.js lineNear), point every 0.5 m
      const path = [];
      for (let m = m0; m <= m1 + 1e-6; m += 0.5) { const x = l.a[0] + ux * m, z = l.a[1] + uz * m; path.push(new T.Vector3(x, this.origAt(x, z) - l.depth - l.r, z)); }
      const pg = new T.TubeGeometry(new T.CatmullRomCurve3(path), path.length * 2, l.r, 10, false);
      const pipe = new T.Mesh(pg, new T.MeshStandardMaterial({ color: l.color, roughness: 0.45 })); pipe.castShadow = true; pipe.name = `pipe ${l.id}`;
      g.add(pipe);
    }
    // the pile spots on the pile ground: a lath with orange tape at each corner and a sign on two posts at the near
    // edge, facing the dig: TOPSOIL (black dirt only), BACKFILL (clay only)
    if (this.spots) {
      const P = this.pileGround, orange = new T.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.6, side: T.DoubleSide });
      const post = new T.BoxGeometry(0.09, 1.7, 0.09); post.translate(0, 0.85, 0);
      const board = new T.PlaneGeometry(1.4, 0.7); board.translate(0, 1.3, 0.05);
      const back = new T.MeshStandardMaterial({ color: 0xb89c72, roughness: 0.9 }), backGeo = new T.PlaneGeometry(1.4, 0.7); backGeo.rotateY(Math.PI); backGeo.translate(0, 1.3, 0.045);
      for (const [k, big, small] of [['topsoil', 'TOPSOIL', 'black dirt only'], ['backfill', 'BACKFILL', 'clay only']]) {
        const [x0, z0, x1, z1] = this.spots[k];
        for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) {
          const st = new T.Group(), w = new T.Mesh(lath, wood), r = new T.Mesh(rib, orange), r2 = new T.Mesh(rib, orange);
          w.castShadow = true; r.position.set(0.02, 1.22, 0); r.rotation.set(0.15, 0.6, 0.75); r2.position.set(0.02, 1.22, 0); r2.rotation.set(-0.1, 1.1, 0.55);
          st.add(w, r, r2); st.position.set(x, P.groundAt(x, z), z); g.add(st);
        }
        const x = (x0 + x1) / 2, z = z0 - 0.4, sg = new T.Group(), face = new T.MeshBasicMaterial({ map: signFace(T, big, small) });
        for (const dx of [-0.55, 0.55]) { const p = new T.Mesh(post, wood); p.position.x = dx; p.castShadow = true; sg.add(p); }
        const f = new T.Mesh(board, face), b = new T.Mesh(backGeo, back); f.castShadow = true; sg.add(f, b);
        sg.position.set(x, P.groundAt(x, z), z); sg.rotation.y = Math.PI; sg.name = `sign ${k}`;   // the face toward -z: the pad
        g.add(sg);
      }
    }
    this.scene.add(g); this.marks = g;
  }
  origAt(x, z) {
    const G = this.grid, cx = Math.max(0, Math.min(G.nx - 1, Math.round((x - G.x0) / G.dx))), cz = Math.max(0, Math.min(G.nz - 1, Math.round((z - G.z0) / G.dx)));
    const inside = x >= G.x0 - G.dx && z >= G.z0 - G.dx && x <= G.x0 + G.nx * G.dx && z <= G.z0 + G.nz * G.dx;
    return inside ? G.orig[cz * G.nx + cx] : 0;
  }
  wipePaint() {   // paint goes with the dirt it was sprayed on (dug away, or buried under a pile)
    for (const p of this.dashes) if (p.d.visible && Math.abs(this.grid.heightAt(p.x, p.z) - p.y) > 0.04) p.d.visible = false;
  }

  // ------------------------------------------------------------------ the GPS screen: the bucket from the side, the
  // grade line, and one big number: how far the teeth are above (+) or below (-) grade. Green on grade, red too deep.
  drawGps(machine, lip) {
    if (!this.site) return;
    const cv = this.cv, dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth || 220, H = cv.clientHeight || 96;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const grade = this.site.grade, d = lip[1] - grade, on = Math.abs(d) <= 0.05, deep = d < -0.05;
    const txt = on ? 'ON GRADE' : `${d > 0 ? '+' : '-'}${Math.abs(d) >= 1 ? Math.abs(d).toFixed(2) + ' m' : Math.round(Math.abs(d) * 100) + ' cm'}`;
    if (this.num.textContent !== txt) this.num.textContent = txt;
    this.num.className = on ? 'on' : deep ? 'deep' : '';
    // side view along the line from the swing centre out through the teeth
    let dx = lip[0] - machine[0], dz = lip[2] - machine[2]; const r = Math.hypot(dx, dz) || 1; dx /= r; dz /= r;
    const span = Math.max(10, r + 1.5), top = Math.max(this.site.top + 1.5, lip[1] + 0.8), bot = grade - 0.8;
    const X = (m) => 6 + (m / span) * (W - 12), Y = (y) => 4 + (top - y) / (top - bot) * (H - 8);
    g.fillStyle = '#5b4632'; g.beginPath(); g.moveTo(X(0), H);
    for (let k = 0; k <= 60; k++) { const m = span * k / 60; g.lineTo(X(m), Y(Math.max(bot, this.grid.heightAt(machine[0] + dx * m, machine[2] + dz * m)))); }
    g.lineTo(X(span), H); g.closePath(); g.fill();
    // the black topsoil still in place (the top 30 cm of the ground as it lay), drawn dark over the brown clay: strip it to
    // its own pile before digging the clay (the job's piles)
    if (this.def && this.def.piles) {
      const td = (this.soil && this.soil.topsoilDepth) || 0.3, n = 60; g.fillStyle = '#1c1510';
      for (let k = 0; k < n; k++) {
        const m = span * (k + 0.5) / n, x = machine[0] + dx * m, z = machine[2] + dz * m, G = this.grid;
        if (x < G.x0 || z < G.z0 || x > G.x0 + (G.nx - 1) * G.dx || z > G.z0 + (G.nz - 1) * G.dx) continue;   // off the pad: no topsoil band (checker)
        const h = G.heightAt(x, z), tb = this.origAt(x, z) - td;
        if (h > tb + 0.01) { const y0 = Y(h), y1 = Y(Math.max(bot, tb)); g.fillRect(X(span * k / n), y0, X(span * (k + 1) / n) - X(span * k / n) + 0.5, y1 - y0); }
      }
    }
    g.strokeStyle = '#7fe07f'; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(0), Y(grade)); g.lineTo(X(span), Y(grade)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#ffcc33'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(0), Y(machine[1] + 3)); g.lineTo(X(r), Y(lip[1])); g.stroke();   // the arm, roughly
    g.fillStyle = on ? '#7fe07f' : deep ? '#ff5a4a' : '#ffffff'; g.beginPath(); g.arc(X(r), Y(lip[1]), 4, 0, 6.283); g.fill();   // the teeth
  }
}
