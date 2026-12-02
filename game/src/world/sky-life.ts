import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedMesh, LineBasicMaterial, LineSegments,
  Mesh, MeshStandardNodeMaterial, Object3D, SphereGeometry, Vector3 } from 'three/webgpu'
import { abs, attribute, float, fract, mix, positionLocal, sin, step, time, uv, vec3, vec4 } from 'three/tsl'
import type { Point } from './geography'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const dummy = new Object3D(), v = new Vector3()

/** Parafoil: an arched wing of `cells` cells, uv.x across the span, uv.y along the chord. */
function wingGeometry(span = 9.5, chord = 2.3, cells = 18) {
  const pos: number[] = [], uvs: number[] = [], idx: number[] = []
  const arch = 1.05
  for (let i = 0; i <= cells; i++) {
    const t = i / cells, a = (t - .5) * arch * 2
    const x = Math.sin(a) * span / (2 * Math.sin(arch)), y = (Math.cos(a) - Math.cos(arch)) * span / (2 * Math.sin(arch)) * .55
    const taper = 1 - .28 * Math.pow(Math.abs(t - .5) * 2, 2)
    for (const s of [-.5, .5]) { pos.push(x, y + (s > 0 ? .12 : 0) * taper, s * chord * taper); uvs.push(t, s + .5) }
    if (i) { const b = (i - 1) * 2; idx.push(b, b + 1, b + 3, b, b + 3, b + 2) }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  g.setIndex(idx); g.computeVertexNormals()
  return g
}

/**
 * Ridge soaring over the Costa Verde (the Miraflores paragliders), gulls circling over the shore and
 * pigeons in the parks that take off when someone walks through them.
 */
export function buildSkyLife(edge: (x: number) => number, parks: Point[][], groundY: (x: number, z: number) => number) {
  const group = new Group()
  // --- Paragliders: ridge lift in the afternoon sea breeze, beating along the cliff.
  const palettes = [['#e8412c', '#f5f1e6'], ['#1f6fd1', '#f3c623'], ['#ff8a1f', '#2a2a2a'], ['#19a974', '#f5f1e6'], ['#b5179e', '#ffd166']]
  const lines = new LineBasicMaterial({ color: '#d9d4c7', transparent: true, opacity: .5 })
  const pilotMat = new MeshStandardNodeMaterial({ roughness: .7 }); pilotMat.colorNode = vec4(.12, .13, .15, 1)
  const pilotGeo = new SphereGeometry(.38, 10, 8).scale(1, 1.4, 1)
  const gliders = palettes.map(([a, b], i) => {
    const m = new MeshStandardNodeMaterial({ side: DoubleSide, roughness: .55 })
    const ca = vec3(...hex(a)), cb = vec3(...hex(b))
    const cell = fract(uv().x.mul(18).mul(.5))
    m.colorNode = vec4(mix(ca, cb, step(.5, cell)).mul(mix(float(.82), float(1), uv().y)), 1)
    const glider = new Group(), wing = new Mesh(wingGeometry(), m)
    wing.position.y = 7.2; wing.castShadow = true
    const pilot = new Mesh(pilotGeo, pilotMat); pilot.castShadow = true
    // Risers from the harness to points under the wing (same arch as wingGeometry).
    const pts: number[] = [], half = 9.5 / (2 * Math.sin(1.05))
    for (const s of [-1, -.55, .55, 1]) { const x = s * 4.1; pts.push(0, .55, 0, x, 7.2 + (Math.cos(Math.asin(x / half)) - Math.cos(1.05)) * half * .55, 0) }
    glider.add(wing, pilot, new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pts, 3)), lines))
    group.add(glider)
    return { glider, center: -180 + i * 95, range: 120 + i * 25, speed: .055 - i * .006, phase: i * 1.7, out: 22 + i * 9, height: 30 + i * 9, last: new Vector3() }
  })

  // --- Gulls: instanced V-wings flapping in the vertex shader.
  const gullCount = 34
  const gullGeo = new BufferGeometry()
  gullGeo.setAttribute('position', new Float32BufferAttribute([0, 0, .25, -.55, .05, -.05, 0, 0, -.2, 0, 0, .25, .55, .05, -.05, 0, 0, -.2], 3))
  gullGeo.computeVertexNormals()
  gullGeo.setAttribute('_phase', new InstancedBufferAttribute(new Float32Array(Array.from({ length: gullCount }, (_, i) => i * 1.37)), 1))
  const gullMat = new MeshStandardNodeMaterial({ side: DoubleSide, roughness: .8 })
  const phase: N = attribute('_phase', 'float'), tip: N = abs(positionLocal.x)
  const flap: N = (sin as N)(time.mul(7).add(phase)).mul(tip).mul(.55)
  gullMat.positionNode = (positionLocal as N).add(vec3(0, flap, 0))
  gullMat.colorNode = vec4(mix(vec3(.92, .92, .9), vec3(.35, .37, .4), step(.42, tip)), 1)
  const gulls = new InstancedMesh(gullGeo, gullMat, gullCount)
  gulls.frustumCulled = false; group.add(gulls)

  // --- Pigeons: on the park paths; they flush and land again a little further away.
  const pigeonGeo = new SphereGeometry(.13, 8, 6).scale(1, .85, 1.6).translate(0, .14, 0)
  const pigeonMat = new MeshStandardNodeMaterial({ roughness: .8 })
  pigeonMat.colorNode = vec4(mix(vec3(.28, .3, .36), vec3(.45, .47, .52), step(.17, positionLocal.y)), 1)
  const pigeonCount = 60
  const pigeons = new InstancedMesh(pigeonGeo, pigeonMat, pigeonCount)
  pigeons.frustumCulled = false; pigeons.castShadow = true; group.add(pigeons)
  const lawns = parks.filter(p => p.length > 3)
  const flock = Array.from({ length: pigeonCount }, () => ({ p: new Vector3(), home: new Vector3(), vel: new Vector3(), yaw: 0, air: 0, peck: Math.random() * 6, active: false }))
  let flockCenter: Point | undefined

  function placeFlock(player: Vector3) {
    // Spread the flock over the nearest lawns, near their edges where people feed them.
    const near = lawns.map(r => ({ r, d: Math.hypot(r[0][0] - player.x, r[0][1] - player.z) })).sort((a, b) => a.d - b.d).slice(0, 4)
    flockCenter = [player.x, player.z]
    flock.forEach((b, i) => {
      const ring = near[i % Math.max(1, near.length)]?.r
      if (!ring) { b.active = false; return }
      const a = ring[Math.floor(Math.random() * ring.length)], c = ring[(Math.floor(Math.random() * ring.length))]
      const t = Math.random(), x = a[0] + (c[0] - a[0]) * t * .4, z = a[1] + (c[1] - a[1]) * t * .4
      b.home.set(x + (Math.random() - .5) * 3, groundY(x, z) + .03, z + (Math.random() - .5) * 3)
      b.p.copy(b.home); b.air = 0; b.active = Math.hypot(x - player.x, z - player.z) < 140
      b.yaw = Math.random() * Math.PI * 2
    })
  }

  let clock = 0
  return {
    group,
    update(dt: number, camera: Vector3, walkers: Vector3[]) {
      clock += dt
      for (const g of gliders) {
        const t = clock * g.speed + g.phase
        const x = g.center + Math.sin(t) * g.range
        const z = edge(x) + g.out + Math.sin(t * 2) * 6, y = g.height + Math.sin(t * 3.1) * 4
        const vx = x - g.last.x, vz = z - g.last.z
        g.last.set(x, y, z)
        g.glider.position.set(x, y, z)
        // Bank into the turns at both ends of each beat.
        if (vx * vx + vz * vz > 1e-8) g.glider.rotation.set(0, Math.atan2(vx, vz), Math.sin(t) * Math.sign(vx) * .38, 'YXZ')
        g.glider.visible = Math.hypot(x - camera.x, z - camera.z) < 900
      }
      // Gulls circle in loose groups over the shore near the camera.
      for (let i = 0; i < gullCount; i++) {
        const group_ = i % 5, a = clock * (.25 + (i % 7) * .03) + i * 2.1
        const cx = camera.x + (group_ - 2) * 70, r = 18 + (i % 4) * 9
        const x = cx + Math.cos(a) * r, z = edge(cx) + 70 + group_ * 25 + Math.sin(a) * r * .6
        dummy.position.set(x, 18 + (i % 6) * 6 + Math.sin(a * 2) * 2, z)
        dummy.rotation.set(0, -a, Math.sin(a) * .3, 'YXZ'); dummy.scale.setScalar(1.6)
        dummy.updateMatrix(); gulls.setMatrixAt(i, dummy.matrix)
      }
      gulls.instanceMatrix.needsUpdate = true
      gulls.visible = Math.abs(camera.z - edge(camera.x)) < 600
      // Pigeons.
      if (!flockCenter || Math.hypot(flockCenter[0] - camera.x, flockCenter[1] - camera.z) > 160) placeFlock(camera)
      for (let i = 0; i < pigeonCount; i++) {
        const b = flock[i]
        if (!b.active) { dummy.scale.setScalar(0); dummy.updateMatrix(); pigeons.setMatrixAt(i, dummy.matrix); continue }
        let scare = 0
        for (const w of walkers) { const d = (w.x - b.p.x) ** 2 + (w.z - b.p.z) ** 2; if (d < 9) { scare = 1; v.set(b.p.x - w.x, 0, b.p.z - w.z) } }
        if (scare && b.air <= 0) { b.air = 2.5 + Math.random() * 2; b.vel.copy(v.normalize().multiplyScalar(5)).setY(4.5); b.home.x += b.vel.x * 2.2; b.home.z += b.vel.z * 2.2 }
        if (b.air > 0) {
          b.air -= dt
          b.p.addScaledVector(b.vel, dt); b.vel.y -= (b.air < 1.2 ? 4 : -.5) * dt
          if (b.air <= 0 || b.p.y < b.home.y) { b.air = 0; b.p.y = b.home.y }
          b.yaw = Math.atan2(b.vel.x, b.vel.z)
        } else {
          // Walk and peck around home.
          b.peck -= dt
          if (b.peck < 0) { b.peck = 1 + Math.random() * 3; b.yaw += (Math.random() - .5) * 2.4 }
          const step_ = b.peck % 1 < .5 ? .25 * dt : 0
          b.p.x += Math.sin(b.yaw) * step_; b.p.z += Math.cos(b.yaw) * step_
          if (b.p.distanceToSquared(b.home) > 16) b.yaw = Math.atan2(b.home.x - b.p.x, b.home.z - b.p.z)
        }
        dummy.position.copy(b.p); dummy.rotation.set(b.air > 0 ? -.3 : Math.max(0, Math.sin(clock * 9 + i)) * .35, b.yaw, 0)
        dummy.scale.set(b.air > 0 ? 1.9 + Math.sin(clock * 40 + i) * .5 : 1, 1, 1)
        dummy.updateMatrix(); pigeons.setMatrixAt(i, dummy.matrix)
      }
      pigeons.instanceMatrix.needsUpdate = true
    },
  }
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16), lin = (x: number) => Math.pow(x / 255, 2.2)
  return [lin(n >> 16 & 255), lin(n >> 8 & 255), lin(n & 255)]
}
