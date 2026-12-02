import type { RigidBody } from '@dimforge/rapier3d-compat'
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Scene, SphereGeometry, Vector3 } from 'three/webgpu'
import { hideInstance, showInstance, type InstanceHandle } from '../world/geometry'
import type { StreetPhysics } from './street-world'

export type BreakKind = 'bin' | 'lamp' | 'globe'
interface Breakable {
  id: number; kind: BreakKind; x: number; y: number; z: number; yaw: number; height: number; arm: number
  handles: InstanceHandle[]; body?: RigidBody; mesh?: Group; idle: number
}
/** Registry filled while the world is built (streets, parks, street props). */
const registry: Breakable[] = []
const STATIC_BASE = 1_000_000
export function registerBreakable(kind: BreakKind, x: number, y: number, z: number, yaw: number, height: number, handles: InstanceHandle[], arm = 0) {
  registry.push({ id: STATIC_BASE + registry.length, kind, x, y, z, yaw, height, arm, handles, idle: 0 })
}
/** Static collision boxes for every breakable (tagged with an id the debris system can remove). */
export function breakableObstacles() {
  return registry.map(b => ({ id: b.id, x: b.x, z: b.z, yaw: b.yaw, hw: b.kind === 'bin' ? .26 : .13, hh: b.kind === 'bin' ? .5 : 3, hl: b.kind === 'bin' ? .26 : .13 }))
}

const metal = new MeshStandardMaterial({ color: '#5d6266', roughness: .45, metalness: .6 })
const iron = new MeshStandardMaterial({ color: '#141615', roughness: .45, metalness: .6 })
const green = new MeshStandardMaterial({ color: '#3a6a30', roughness: .7 })
const bulb = new MeshStandardMaterial({ color: '#e8e6df', roughness: .3 })
/** Mass (kg) and the impact speed (m/s) a car needs to knock each kind over. */
const SPEC: Record<BreakKind, { mass: number; breakAt: number }> = { bin: { mass: 18, breakAt: 1.2 }, globe: { mass: 60, breakAt: 3.5 }, lamp: { mass: 140, breakAt: 6 } }

/** Loose physical copy of a breakable; its origin is the body's centre of mass. */
function looseMesh(b: Breakable) {
  const g = new Group()
  if (b.kind === 'bin') {
    const body = new Mesh(new BoxGeometry(.45, .9, .45), green), lid = new Mesh(new BoxGeometry(.5, .05, .5), green)
    lid.position.y = .47; g.add(body, lid)
  } else {
    const h = b.height, pole = new Mesh(new CylinderGeometry(b.kind === 'lamp' ? .07 : .06, b.kind === 'lamp' ? .11 : .07, h, 8), b.kind === 'lamp' ? metal : iron)
    g.add(pole)
    if (b.kind === 'lamp') {
      const arm = new Mesh(new BoxGeometry(.07, .07, b.arm), metal); arm.position.set(0, h / 2 - .1, b.arm / 2)
      const head = new Mesh(new BoxGeometry(.34, .12, .72), bulb); head.position.set(0, h / 2 - .18, b.arm)
      g.add(arm, head)
    } else { const ball = new Mesh(new SphereGeometry(.24, 12, 8), bulb); ball.position.y = h / 2 + .2; g.add(ball) }
  }
  g.traverse(o => { o.castShadow = true })
  return g
}

/**
 * Knock-over street furniture: cars, punches and bullets turn the instanced prop into a Rapier
 * dynamic body; it is put back in place once the player is far away.
 */
export class Debris {
  private loose = new Set<Breakable>()
  private grid = new Map<string, Breakable[]>()
  private byId = new Map<number, Breakable>()
  constructor(private scene: Scene, private physics: StreetPhysics) {
    for (const b of registry) {
      const k = Math.floor(b.x / 20) + ',' + Math.floor(b.z / 20)
      let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(b)
      this.byId.set(b.id, b)
    }
  }
  private near(x: number, z: number) {
    const out: Breakable[] = [], cx = Math.floor(x / 20), cz = Math.floor(z / 20)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(this.grid.get((cx + i) + ',' + (cz + j)) ?? []))
    return out
  }
  private activate(b: Breakable, impulse: Vector3, at?: Vector3) {
    if (b.body || this.loose.size > 60) return
    const R = this.physics.R, h = b.kind === 'bin' ? .9 : b.height
    for (const handle of b.handles) hideInstance(handle)
    this.physics.removeStatic(b.id)
    const cy = b.y + h / 2
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(b.x, cy, b.z)
      .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }).setLinearDamping(.2).setAngularDamping(.4).setCcdEnabled(true))
    const hw = b.kind === 'bin' ? .24 : .12
    this.physics.world.createCollider(R.ColliderDesc.cuboid(hw, h / 2, hw).setMass(SPEC[b.kind].mass).setFriction(.7).setRestitution(.15), body)
    const point = at ?? new Vector3(b.x, cy + h * .3, b.z)
    body.applyImpulseAtPoint({ x: impulse.x, y: impulse.y, z: impulse.z }, { x: point.x, y: point.y, z: point.z }, true)
    b.body = body; b.mesh = looseMesh(b); b.idle = 0
    this.scene.add(b.mesh); this.loose.add(b)
  }
  private restore(b: Breakable) {
    if (b.body) this.physics.world.removeRigidBody(b.body)
    b.mesh?.removeFromParent(); b.body = undefined; b.mesh = undefined
    for (const handle of b.handles) showInstance(handle)
    this.physics.restoreStatic(b.id)
    this.loose.delete(b)
  }
  /** Driven car sweep. Returns the mass knocked (the caller slows the car accordingly). */
  car(position: Vector3, yaw: number, halfW: number, halfL: number, velocity: Vector3) {
    const speed = Math.hypot(velocity.x, velocity.z)
    if (speed < 1) return 0
    const c = Math.cos(yaw), s = Math.sin(yaw)
    let mass = 0
    for (const b of this.near(position.x, position.z)) {
      if (b.body) continue
      const dx = b.x - position.x, dz = b.z - position.z
      const lx = dx * c - dz * s, lz = dx * s + dz * c
      if (Math.abs(lx) > halfW + .45 || Math.abs(lz) > halfL + .45) continue
      if (speed < SPEC[b.kind].breakAt) continue
      const m = SPEC[b.kind].mass
      this.activate(b, new Vector3(velocity.x * m * 1.1, m * (b.kind === 'bin' ? 3 : 1), velocity.z * m * 1.1), new Vector3(b.x, b.y + .6, b.z))
      mass += m
    }
    return mass
  }
  /** A punch or bullet hit a collider: knock the prop if it is one of ours. */
  strike(colliderHandle: number, dir: Vector3, force: number) {
    const id = this.physics.staticId(colliderHandle)
    const b = id === undefined ? undefined : this.byId.get(id)
    if (!b) return false
    const m = SPEC[b.kind].mass
    if (b.kind !== 'bin' && force < 40) return false
    this.activate(b, dir.clone().multiplyScalar(force * Math.min(1, m / 20)).setY(force * .2), new Vector3(b.x, b.y + (b.kind === 'bin' ? .5 : b.height * .7), b.z))
    return true
  }
  update(dt: number, player: Vector3) {
    for (const b of this.loose) {
      const t = b.body!.translation(), q = b.body!.rotation()
      b.mesh!.position.set(t.x, t.y, t.z); b.mesh!.quaternion.set(q.x, q.y, q.z, q.w)
      b.idle += dt
      if (b.idle > 20 && Math.hypot(t.x - player.x, t.z - player.z) > 150) this.restore(b)
    }
  }
}
