import * as THREE from 'three'

const DEG = Math.PI / 180

// Rotation matrix from Euler XYZ degrees (R = Rz·Ry·Rx — matches gdml.py).
export function rotMat(rx, ry, rz) {
  rx *= DEG; ry *= DEG; rz *= DEG
  const cx = Math.cos(rx), sx = Math.sin(rx)
  const cy = Math.cos(ry), sy = Math.sin(ry)
  const cz = Math.cos(rz), sz = Math.sin(rz)
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ]
}
const apply = (M, p, t) => [
  M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2] + t[0],
  M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2] + t[1],
  M[2][0] * p[0] + M[2][1] * p[1] + M[2][2] * p[2] + t[2],
]

const BOX_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
]

// The wireframe edges of one volume as a flat list of point pairs (already placed
// by its global transform). rot is either a 9-element GLOBAL rotation matrix (the
// /det/export_geometry dump — exact, no Euler drift) or [rx,ry,rz] Euler degrees.
export function edgesOf(g) {
  const r = g.rot
  const M = (r && r.length === 9)
    ? [[r[0], r[1], r[2]], [r[3], r[4], r[5]], [r[6], r[7], r[8]]]
    : rotMat(...(r || [0, 0, 0]))
  const T = g.pos
  const out = []
  const seg = (a, b) => out.push(a, b)
  if (g.type === 'box') {
    const [sx, sy, sz] = g.size.map((v) => v / 2)
    const sgn = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
                 [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]
    const cor = sgn.map((s) => apply(M, [s[0] * sx, s[1] * sy, s[2] * sz], T))
    for (const [i, j] of BOX_EDGES) seg(cor[i], cor[j])
  } else if (g.type === 'cylinder') {
    const rr = g.rmax, h = g.height / 2
    const TWO_PI = 2 * Math.PI
    const rmin = g.rmin || 0
    const full = !g.dphi || g.dphi >= TWO_PI - 0.01   // dphi absent (old dumps) = full circle
    if (full && rmin <= 0) {
      const N = 24
      const ring = (z) => Array.from({ length: N + 1 }, (_, k) => {
        const a = (TWO_PI * k) / N
        return apply(M, [rr * Math.cos(a), rr * Math.sin(a), z], T)
      })
      const top = ring(h), bot = ring(-h)
      for (let k = 0; k < N; k++) { seg(top[k], top[k + 1]); seg(bot[k], bot[k + 1]) }
      for (let k = 0; k < N; k += 6) seg(bot[k], top[k])
    } else {
      // annular sector (fan): inner + outer arcs over [phi0, phi0+dphi] with radial caps
      const phi0 = g.phi0 || 0, dphi = full ? TWO_PI : (g.dphi || TWO_PI)
      const N = Math.max(6, Math.ceil((dphi / TWO_PI) * 40))
      const arc = (rad, z) => Array.from({ length: N + 1 }, (_, k) => {
        const a = phi0 + (dphi * k) / N
        return apply(M, [rad * Math.cos(a), rad * Math.sin(a), z], T)
      })
      const oT = arc(rr, h), oB = arc(rr, -h), iT = arc(rmin, h), iB = arc(rmin, -h)
      for (let k = 0; k < N; k++) { seg(oT[k], oT[k + 1]); seg(oB[k], oB[k + 1]) }
      if (rmin > 0) for (let k = 0; k < N; k++) { seg(iT[k], iT[k + 1]); seg(iB[k], iB[k + 1]) }
      for (const k of full ? [] : [0, N]) {   // the two straight radial edges (skip if full ring)
        seg(iT[k], oT[k]); seg(iB[k], oB[k]); seg(oT[k], oB[k]); seg(iT[k], iB[k])
      }
      const step = Math.max(1, Math.floor(N / 4))
      for (let k = 0; k <= N; k += step) seg(oB[k], oT[k])
    }
  } else if (g.type === 'sphere') {
    const rr = g.radius, N = 24
    const circle = (ax) => Array.from({ length: N + 1 }, (_, k) => {
      const a = (2 * Math.PI * k) / N, u = rr * Math.cos(a), v = rr * Math.sin(a)
      const p = ax === 0 ? [0, u, v] : ax === 1 ? [u, 0, v] : [u, v, 0]
      return apply(M, p, T)
    })
    for (const ax of [0, 1, 2]) {
      const cc = circle(ax)
      for (let k = 0; k < N; k++) seg(cc[k], cc[k + 1])
    }
  } else if (g.type === 'mesh') {
    // feature edges of the triangulated solid (outline + boolean-cut edges)
    const bg = new THREE.BufferGeometry()
    bg.setAttribute('position', new THREE.Float32BufferAttribute(g.verts, 3))
    // Low crease threshold: coplanar flat faces still merge (clean outlines for cut
    // wafers), but CURVED surfaces show their tessellation — otherwise a smooth
    // sphere shell (e.g. the Plunger chamber) has no feature edges and is invisible.
    const eg = new THREE.EdgesGeometry(bg, 1)
    const p = eg.attributes.position.array
    for (let i = 0; i < p.length; i += 6) {
      seg(apply(M, [p[i], p[i + 1], p[i + 2]], T), apply(M, [p[i + 3], p[i + 4], p[i + 5]], T))
    }
    bg.dispose(); eg.dispose()
  }
  return out
}

