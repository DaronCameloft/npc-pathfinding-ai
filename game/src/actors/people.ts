import { AnimationAction, AnimationClip, AnimationMixer, Color, Group, LoopOnce, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, Skeleton, SkinnedMesh, Texture } from 'three/webgpu'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { abs, float, max, mix, normalMap, normalView, positionGeometry, smoothstep, step, texture, uniform, uv, vec3, vec4 } from 'three/tsl'
import { noise2 } from '../render/noise'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any

/** Quaternius Universal Base Characters (CC0) + Universal Animation Library clips. */
const BODIES = ['male', 'female'] as const
const HAIR = { male: ['hair_simpleparted', 'hair_buzzed', 'hair_beard'], female: ['hair_long', 'hair_buns', 'hair_buzzedfemale'] }
let assets: { bodies: Record<string, GLTF>; hair: Record<string, GLTF>; clips: AnimationClip[] } | undefined

export async function loadPeople() {
  if (assets) return assets
  const loader = new GLTFLoader(), get = (n: string) => loader.loadAsync('/models/people/' + n + '.glb')
  const names = [...HAIR.male, ...HAIR.female]
  const [male, female, anims, ...hair] = await Promise.all([get('male'), get('female'), get('animations'), ...names.map(get)])
  assets = { bodies: { male, female }, hair: Object.fromEntries(names.map((n, i) => [n, hair[i]])), clips: anims.animations }
  return assets
}

/** Outfit colours seen in Miraflores: denim, khaki, black, white tees, sports tops. */
const TOPS = ['#f2f0ea', '#1c1d20', '#2f4a6d', '#8b2b2b', '#5c6b52', '#c9a15c', '#6d5a7b', '#d86f3c', '#3d7f8c']
const BOTTOMS = ['#2c3e5c', '#22252b', '#3b4a63', '#8a7a5c', '#4a4d52', '#6b2f2f']
const SKINS = ['#e9c2a0', '#c99a74', '#a8795a', '#86593d', '#6a4430']
const HAIRS = ['#1a1310', '#2b1d14', '#3d2a1c', '#5a3e28', '#121212']

export interface Look { body: 'male' | 'female'; top: string; bottom: string; skin: string; hair: string; hairStyle: number; sleeves: number; shorts: boolean; skirt: boolean }
export function randomLook(seed: number): Look {
  const r = (k: number) => { const s = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return s - Math.floor(s) }
  const body = r(1) < .5 ? 'male' : 'female'
  return { body, top: TOPS[Math.floor(r(2) * TOPS.length)], bottom: BOTTOMS[Math.floor(r(3) * BOTTOMS.length)], skin: SKINS[Math.floor(r(4) * SKINS.length)],
    hair: HAIRS[Math.floor(r(5) * HAIRS.length)], hairStyle: Math.floor(r(6) * 3), sleeves: r(7) < .55 ? .33 : .62, shorts: r(8) < .18, skirt: body === 'female' && r(9) < .3 }
}

/**
 * Clothes painted over the base body in its bind pose (T-pose, metres, facing +Z):
 * shoes below the ankle, trousers/shorts/skirt up to the waist, shirt over the torso and arms.
 */
function clothed(base: MeshStandardMaterial, look: Look, height: number) {
  const m = new MeshStandardNodeMaterial()
  const p: N = positionGeometry, k = height / 1.81
  const top: N = uniform(new Color(look.top) as N), bottom: N = uniform(new Color(look.bottom) as N), skin: N = uniform(new Color(look.skin) as N)
  const map: Texture | null = base.map
  const skinTex: N = map ? texture(map, uv()).rgb : vec3(.8, .6, .5)
  // Tint the skin texture towards the chosen tone while keeping its shading detail.
  const skinC: N = skinTex.mul(skin).mul(1.6)
  const ax: N = abs(p.x)
  const shoe: N = step(p.y, .12 * k)
  const waist = .99 * k, legEnd = (look.shorts ? .58 : look.skirt ? .62 : .13) * k
  const legs: N = step(legEnd, p.y).mul(step(p.y, waist)).mul(look.skirt ? 1 : step(ax, .3 * k))
  const torso: N = step(waist - .04 * k, p.y).mul(step(p.y, 1.47 * k)).mul(step(ax, .24 * k))
  const arms: N = step(.19 * k, ax).mul(step(ax, look.sleeves * k)).mul(step(1.3 * k, p.y))
  // Round neckline (front deeper than back) and a soft shoulder seam.
  const neck: N = vec3(p.x, p.y.sub(1.5 * k), p.z.sub(.01).mul(1.3)).length()
  const neckline: N = float(1).sub(smoothstep(.075 * k, .088 * k, neck))
  const shirt: N = max(torso, arms).mul(float(1).sub(neckline)).min(1)
  const weave: N = noise2(p.xy.mul(1), 90, 3).mul(.12).add(.94)
  const fold: N = noise2(p.xy.add(p.z), 7, 1).mul(.18).add(.88)
  let c: N = skinC
  c = mix(c, bottom.mul(weave).mul(fold), legs)
  c = mix(c, top.mul(weave).mul(fold), shirt)
  c = mix(c, vec3(.06, .06, .07), shoe)
  m.colorNode = vec4(c, 1)
  const cloth: N = max(max(legs, shirt), shoe)
  m.roughnessNode = mix(float(.55), float(.92), cloth)
  // Muscle relief from the normal map only on bare skin; fabric stays smooth.
  if (base.normalMap) m.normalNode = mix(normalMap(texture(base.normalMap, uv()), vec3(.8, .8, 1).xy) as N, normalView, cloth)
  return m
}

export interface Person { root: Group; mixer: AnimationMixer; play(name: string, fade?: number, once?: boolean): AnimationAction | undefined; height: number }

export function makeHuman(look: Look): Person | undefined {
  if (!assets) return undefined
  const src = assets.bodies[look.body]
  const root = new Group(), model = clone(src.scene) as Object3D
  root.add(model)
  let skeleton: Skeleton | undefined, height = 1.8
  model.traverse(o => {
    if (!(o instanceof Mesh)) return
    // Bind-pose bounds padded for animation: frustum culling stays on without popping.
    if (!o.geometry.userData.padded) { o.geometry.computeBoundingSphere(); o.geometry.boundingSphere!.radius *= 1.35; o.geometry.userData.padded = true }
    o.castShadow = true; o.receiveShadow = true
    const mat = o.material as MeshStandardMaterial
    if (/Superhero/i.test(mat.name)) {
      o.geometry.computeBoundingBox(); height = o.geometry.boundingBox!.max.y
      o.material = clothed(mat, look, height)
    } else if (/Hair/i.test(mat.name)) {
      const hair = mat.clone(); hair.color = new Color(look.hair); o.material = hair
    }
    if (o instanceof SkinnedMesh) skeleton = o.skeleton
  })
  // Hairstyle rigged to the head bone: rebind it to this body's skeleton by bone name.
  const style = HAIR[look.body][look.hairStyle % 3]
  const hairScene = assets.hair[style]?.scene
  if (hairScene && skeleton) {
    const bones = new Map(skeleton.bones.map(b => [b.name, b]))
    hairScene.traverse(o => {
      if (!(o instanceof SkinnedMesh)) return
      const mesh = o.clone() as SkinnedMesh
      const mat = (mesh.material as MeshStandardMaterial).clone(); mat.color = new Color(look.hair); mesh.material = mat
      const mapped = o.skeleton.bones.map(b => bones.get(b.name) ?? b)
      mesh.bind(new Skeleton(mapped, o.skeleton.boneInverses), o.bindMatrix)
      mesh.castShadow = true
      model.add(mesh)
    })
  }
  const mixer = new AnimationMixer(model), actions = new Map<string, AnimationAction>()
  let current: AnimationAction | undefined
  return {
    root, mixer, height,
    play(name, fade = .25, once = false) {
      let action = actions.get(name)
      if (!action) {
        const clip = assets!.clips.find(c => c.name === name)
        if (!clip) return undefined
        action = mixer.clipAction(clip); actions.set(name, action)
      }
      if (action === current && !once) return action
      if (once) { action.reset(); action.setLoop(LoopOnce, 1); action.clampWhenFinished = true }
      action.enabled = true; action.setEffectiveWeight(1)
      if (current && current !== action) action.crossFadeFrom(current, fade, true)
      action.play(); current = action
      return action
    },
  }
}

/** Natural ground speed (m/s) of each locomotion clip, used to sync playback and avoid foot sliding. */
const GAIT = [
  { clip: 'Walk_Loop', speed: 1.35, max: 2.9 },
  { clip: 'Jog_Fwd_Loop', speed: 3.4, max: 5.2 },
  { clip: 'Sprint_Loop', speed: 6, max: Infinity },
] as const
const IDLES = ['Idle_Loop', 'Idle_TalkingPhone_Loop', 'Idle_FoldArms_Loop', 'Idle_Talking_Loop', 'Idle_Loop']
const PUNCHES = ['Punch_Jab', 'Punch_Cross', 'Melee_Hook']

/**
 * Drop-in replacement for actors/models.ts makePerson(): same `root`, `animate()` and `ride()`,
 * driven by the animation library instead of rotating boxes.
 */
export function makeAnimatedPerson(seed: number, look = randomLook(seed), ambient = true) {
  const person = makeHuman(look)
  if (!person) return undefined
  const idle = ambient ? IDLES[seed % IDLES.length] : 'Idle_Loop'
  let state = '', punching = 0, lastPunch = 0, down = false, shadowsOn = true
  let hand: Object3D | undefined
  person.root.traverse(o => { if (o.name === 'hand_r') hand = o })
  person.play(idle, 0)
  person.mixer.update(Math.abs(Math.sin(seed)) * 3)
  function to(name: string, timeScale = 1, fade = .22) {
    const action = person!.play(name, fade)
    if (action) action.timeScale = timeScale
    state = name
  }
  return {
    root: person.root, hand, look,
    /** Same parameters as the procedural avatar plus weapon index and airborne flag. */
    animate(dt: number, speed: number, crouch = false, guard = false, punch = 0, combo = 0, weapon = 0, air = false) {
      if (down) { person.mixer.update(dt); return }
      // A new punch starts when the attack timer jumps back up.
      if (punch > lastPunch + .3 && weapon === 0) { person.play(PUNCHES[combo % 3], .08, true); punching = .45 }
      if (punch > lastPunch + .3 && weapon > 0) { person.play('Pistol_Shoot', .05, true); punching = .3 }
      lastPunch = punch
      if (punching > 0) { punching -= dt; person.mixer.update(dt); return }
      if (air) to('Jump_Loop', 1, .15)
      else if (crouch) to(speed > .3 ? 'Crouch_Fwd_Loop' : 'Crouch_Idle_Loop', Math.max(.6, speed / 1.2))
      else if (speed < .25) to(weapon > 0 && guard ? 'Pistol_Aim_Neutral' : weapon > 0 ? 'Pistol_Idle_Loop' : idle)
      else {
        const gait = GAIT.find(g => speed <= g.max)!
        to(gait.clip, Math.max(.55, Math.min(1.7, speed / gait.speed)))
      }
      person.mixer.update(dt)
      void state
    },
    ride() { to('Driving_Loop', 1, 0); person.mixer.update(.016) },
    roll() { person.play('Roll', .05, true); punching = .7 },
    /** Shadows only close to the camera (skinned shadow passes are expensive). */
    shadows(on: boolean) { if (on !== shadowsOn) { shadowsOn = on; person.root.traverse(o => { if (o instanceof Mesh) o.castShadow = on }) } },
    /** Knocked down (ragdoll replacement): plays the fall and stays on the ground. */
    knock() { down = true; person.play('Death01', .1, true) },
    getUp() { down = false; to('Idle_Loop', 1, .4) },
    get down() { return down },
  }
}
export type AnimatedPerson = NonNullable<ReturnType<typeof makeAnimatedPerson>>
