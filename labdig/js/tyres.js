// The rock truck's tyres carrying their load (machine models v6 and later: each tyre's rubber is its own mesh, named
// TR_Tyre_<wheel>_mesh, turning with its wheel). The page lowers the truck onto its tyres by how far they give (RIDE,
// below); here the rubber that would then be under the ground is pressed flat on it, and the sidewalls beside the
// contact patch bulge out by about half of what the tyre gives, as a real one does. It is done in the tyre's vertex
// shader, in the world, because the wheel spins: a shape change made in the mesh would go round with it.
// An older model (no tyre meshes): makeTyres returns null and nothing changes.
//
// RIDE: how far a tyre gives under its share of the truck (m), empty and with the full payload on. Estimates for a
// 750/65R25 earthmover tyre from the machines session's physics data (not the truck maker's figures): front axle 49 mm
// empty and 60 mm loaded, each of the four tyres of the rear bogie 20 mm empty and 70 mm loaded.
// spring: how far the frame also settles on its suspension with the full payload on (the wheels stay where they are).
// The lead's own estimate (rubber springs, little travel), so that the box comes down about 8 cm from empty to full.
export const RIDE = { front: [0.049, 0.060], bogie: [0.020, 0.070], bulgePerGive: 0.5, spring: { front: 0.015, bogie: 0.030 } };
const BAND = 0.42;       // m above the flat over which the sidewall bulges: most about half way up, none at the tread or the rim
const MOST = 0.15;       // m: the most a tyre is ever drawn pressed flat (a heap of dirt at the wheel does not slice it in half)
const HALF = 0.30;       // m from the tyre's middle to where the sidewall is fully out (section 0.75 m wide)

export function makeTyres(THREE, root) {
  const tyres = [];
  root.traverse((o) => {
    if (!o.isMesh || !/^TR_Tyre_.*_mesh$/.test(o.name)) return;
    const u = { ground: { value: -1e6 }, bulge: { value: 0 } }, mat = o.material.clone();
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTyreGround = u.ground; sh.uniforms.uTyreBulge = u.bulge;
      sh.vertexShader = 'uniform float uTyreGround;\nuniform float uTyreBulge;\n' + sh.vertexShader.replace('#include <project_vertex>', `
        vec4 mvPosition = vec4( transformed, 1.0 );
        vec4 tyreW = modelMatrix * mvPosition;
        float tyreUp = clamp( ( tyreW.y - uTyreGround ) / ${BAND.toFixed(2)}, 0.0, 1.0 );
        tyreW.xyz += normalize( modelMatrix[2].xyz ) * clamp( position.z / ${HALF.toFixed(2)}, -1.0, 1.0 ) * uTyreBulge * sin( 3.14159265 * tyreUp );
        tyreW.y = max( tyreW.y, uTyreGround - 0.012 );
        mvPosition = viewMatrix * tyreW;
        gl_Position = projectionMatrix * mvPosition;`);
    };
    mat.customProgramCacheKey = () => 'truck-tyre';
    o.material = mat;
    tyres.push({ mesh: o, u, r: 0.805, give: 0, front: /front/i.test(o.name) });
  });
  if (!tyres.length) return null;
  for (const t of tyres) { t.mesh.geometry.computeBoundingBox(); const b = t.mesh.geometry.boundingBox; t.r = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) / 2; }
  const P = new THREE.Vector3();
  return {
    count: tyres.length, tyres,
    // ground(x, z) -> height; load: 0 empty .. 1 full payload. Call after the truck's nodes are placed for this frame.
    // The page has lowered the truck by what its tyres give under the load (RIDE), so on level ground each tyre stands
    // that far into the ground, and that much of it is pressed flat. The pad is not dead flat and the truck does not rock
    // on it: a wheel on a high spot is pressed more (never more than MOST), one over a low spot less, down to a round
    // tyre that just clears the ground. The sidewalls bulge by half of what is pressed.
    update(ground, load) {
      for (const t of tyres) {
        t.mesh.getWorldPosition(P);
        const R = t.front ? RIDE.front : RIDE.bogie, g = ground(P.x, P.z), low = P.y - t.r;
        t.y = P.y; t.g = g; t.give = R[0] + (R[1] - R[0]) * load;             // give: what its load makes it give
        t.pressed = Math.max(0, Math.min(MOST, g - low));                      // pressed: what is drawn flat on this ground
        t.u.ground.value = low + t.pressed; t.u.bulge.value = RIDE.bulgePerGive * t.pressed;
      }
    },
  };
}
