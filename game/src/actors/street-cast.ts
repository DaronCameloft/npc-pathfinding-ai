import { Group, Object3D, Quaternion, Scene, Vector3 } from 'three/webgpu'
import type { StreetPhysics } from '../physics/street-world'
import { makePerson } from './models'
import { makeAnimatedPerson, type AnimatedPerson } from './people'
import { carInstance } from './traffic'

export type AgentKind = 'pedestrian' | 'police' | 'traffic'
type Hitbox = ReturnType<StreetPhysics['characterHitbox']>
type Agent = {
  root: Group; kind: AgentKind; person?: ReturnType<typeof makePerson> | AnimatedPerson; hitbox: Hitbox; knocked?: number
  fall?: ReturnType<StreetPhysics['fall']>; target: Vector3; heading: number; speed: number
}
const up = new Vector3(0, 1, 0)
const upperPos = new Vector3(), lowerPos = new Vector3(), hip = new Vector3()
const upperQuat = new Quaternion(), lowerQuat = new Quaternion(), relative = new Quaternion()

export class StreetCast {
  private agents = new Map<string, Agent>()
  private byCollider = new Map<number, Agent>()
  constructor(private scene: Scene, private physics: StreetPhysics, private ground: (x: number, z: number) => number = () => 0) {}

  upsert(id: string, x: number, z: number, yaw: number, kind: AgentKind) {
    let agent = this.agents.get(id)
    if (agent && agent.kind !== kind) { this.remove(id); agent = undefined }
    if (!agent) {
      const variant = [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)
      const person = kind === 'pedestrian' ? makeAnimatedPerson(variant) ?? makePerson(variant) : undefined
      const root = person?.root ?? carInstance(kind === 'police' ? 2 : variant % 6, kind === 'police').root
      this.scene.add(root)
      const y = this.ground(x, z)
      root.position.set(x, y, z)
      const hitbox = this.physics.characterHitbox(x, z, y)
      if (!person) {
        hitbox.collider.setShape(new this.physics.R.Cuboid(0.92, 0.71, 2.03))
      }
      agent = { kind, person, root, hitbox, target: new Vector3(x, y, z), heading: yaw, speed: 0 }
      this.agents.set(id, agent)
      this.byCollider.set(hitbox.collider.handle, agent)
    }
    agent.target.set(x, this.ground(x, z) + (kind === 'pedestrian' ? 0 : -.07), z)
    agent.heading = yaw
  }
  strike(handle: number, direction: Vector3) {
    const agent = this.byCollider.get(handle)
    if (!agent?.person || agent.fall || agent.knocked) return
    if ('knock' in agent.person) {
      // Animated characters play their fall and get up after a while.
      agent.person.knock(); agent.knocked = 6; agent.hitbox.collider.setEnabled(false)
      agent.root.position.addScaledVector(direction.clone().setY(0).normalize(), .6)
      return
    }
    const pos = agent.root.position
    agent.fall = this.physics.fall(pos.x, pos.z, direction)
    agent.fall.heading.copy(agent.root.quaternion)
    agent.hitbox.collider.setEnabled(false)
  }
  /** Melee: knocks the nearest standing person within reach in front of `dir` (unit, horizontal). */
  melee(origin: Vector3, dir: Vector3, reach: number) {
    let best: Agent | undefined, bd = reach + .4
    for (const agent of this.agents.values()) {
      if (!agent.person || agent.fall || agent.knocked) continue
      const p = agent.root.position, dx = p.x - origin.x, dz = p.z - origin.z, d = Math.hypot(dx, dz)
      if (d > bd || Math.abs(p.y - origin.y + 1) > 1.3 || (dx * dir.x + dz * dir.z) / (d || 1) < .35) continue
      best = agent; bd = d
    }
    if (!best) return false
    this.strike(best.hitbox.collider.handle, dir)
    return true
  }
  /** Car contact with engine-driven pedestrians: fast cars knock them down. Returns hits. */
  runOver(position: Vector3, yaw: number, halfW: number, halfL: number, speed: number) {
    if (speed < 2.5) return 0
    let hits = 0
    const c = Math.cos(yaw), s = Math.sin(yaw), dir = new Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    for (const agent of this.agents.values()) {
      if (!agent.person || agent.fall || agent.knocked) continue
      const dx = agent.root.position.x - position.x, dz = agent.root.position.z - position.z
      if (dx * dx + dz * dz > 64) continue
      const lx = dx * c - dz * s, lz = dx * s + dz * c
      if (Math.abs(lx) > halfW + .35 || Math.abs(lz) > halfL + .35) continue
      this.strike(agent.hitbox.collider.handle, dir); hits++
    }
    return hits
  }
  update(dt: number, camera: Vector3) {
    for (const agent of this.agents.values()) {
      agent.root.visible = agent.target.distanceToSquared(camera) < (agent.person ? 210 : 410) ** 2
      if (agent.knocked !== undefined && agent.person && 'getUp' in agent.person) {
        agent.knocked -= dt
        agent.person.animate(dt, 0)
        if (agent.knocked > 0) continue
        agent.knocked = undefined; agent.person.getUp(); agent.hitbox.collider.setEnabled(true)
      }
      if (agent.fall && agent.person) {
        const f = agent.fall
        f.age += dt
        if (f.age < 6) {
          // Hip joint connects the two simulated halves. Feet follow the lower body.
          upperPos.copy(f.upper.translation())
          lowerPos.copy(f.lower.translation())
          upperQuat.copy(f.upper.rotation()).multiply(f.heading)
          lowerQuat.copy(f.lower.rotation()).multiply(f.heading)
          agent.root.quaternion.copy(upperQuat)
          agent.root.position.copy(up).multiplyScalar(-1.22).applyQuaternion(upperQuat).add(upperPos)
          relative.copy(upperQuat).invert().multiply(lowerQuat)
          const limbs = agent.root.children[0].children
          hip.copy(up).multiplyScalar(0.34).applyQuaternion(lowerQuat).add(lowerPos)
          agent.root.worldToLocal(hip)
          for (let i = 1; i <= 2; i++) {
            limbs[i].quaternion.copy(relative)
            limbs[i].position.set(i === 1 ? -0.117 : 0.117, 0, 0).applyQuaternion(relative).add(hip)
          }
          continue
        }
        this.physics.world.removeRigidBody(f.upper)
        this.physics.world.removeRigidBody(f.lower)
        agent.fall = undefined
        agent.hitbox.collider.setEnabled(true)
        agent.root.position.copy(agent.target)
        agent.root.children[0].children.forEach((part: Object3D) => { part.rotation.set(0, 0, 0) })
        agent.root.children[0].children[1].position.set(-0.117, 0.917, 0)
        agent.root.children[0].children[2].position.set(0.117, 0.917, 0)
      }
      const distance = agent.root.position.distanceTo(agent.target)
      agent.speed += (Math.min(5, distance / Math.max(0.001, dt)) - agent.speed) * Math.min(1, dt * 11)
      agent.root.position.copy(agent.target)
      agent.root.rotation.set(0, agent.heading, 0)
      if (agent.root.visible) agent.person?.animate(dt, agent.speed)
      agent.hitbox.body.setNextKinematicTranslation({ x: agent.target.x, y: agent.target.y + 0.88, z: agent.target.z })
      agent.hitbox.body.setNextKinematicRotation(agent.root.quaternion)
    }
  }
  remove(id: string) {
    const agent = this.agents.get(id)
    if (!agent) return
    const f = agent.fall
    if (f) { this.physics.world.removeRigidBody(f.upper); this.physics.world.removeRigidBody(f.lower) }
    this.byCollider.delete(agent.hitbox.collider.handle)
    this.physics.world.removeRigidBody(agent.hitbox.body)
    this.scene.remove(agent.root)
    if (agent.person) agent.root.traverse(obj => { if ('geometry' in obj) (obj as import('three/webgpu').Mesh).geometry.dispose() })
    this.agents.delete(id)
  }
  dispose() { for (const id of this.agents.keys()) this.remove(id) }
}
