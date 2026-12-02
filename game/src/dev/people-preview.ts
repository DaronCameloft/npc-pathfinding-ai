// Dev-only page: imported characters playing library clips side by side.
import { AnimationMixer, Timer, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, WebGPURenderer, AgXToneMapping } from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { loadPeople, makeHuman, randomLook } from '../actors/people'

const canvas = document.getElementById('c') as HTMLCanvasElement
const renderer = new WebGPURenderer({ canvas, antialias: true }); await renderer.init()
renderer.setSize(innerWidth, innerHeight, false); renderer.toneMapping = AgXToneMapping; renderer.shadowMap.enabled = true
const scene = new Scene(), camera = new PerspectiveCamera(35, innerWidth / innerHeight, .1, 100)
camera.position.set(0, 1.5, 6.5); camera.lookAt(0, 1, 0)
const sun = new DirectionalLight('#fff', 3); sun.position.set(3, 6, 5); sun.castShadow = true
scene.add(sun, new HemisphereLight('#cfd8dc', '#776655', .8))
const ground = new Mesh(new PlaneGeometry(30, 30), new MeshStandardMaterial({ color: '#6b6e70' })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground)
new HDRLoader().load('/textures/coastal-sky.hdr', hdr => { scene.environment = new PMREMGenerator(renderer).fromEquirectangular(hdr).texture; scene.environmentIntensity = .5 })
await loadPeople()
const clips = ['Idle_TalkingPhone_Loop', 'Idle_FoldArms_Loop', 'Idle_No_Loop', 'Yes', 'Consume', 'Walk_Carry_Loop', 'Idle_FoldArms_Loop', 'Idle_TalkingPhone_Loop']
const mixers: AnimationMixer[] = []
camera.position.set(0, 1.6, 9); camera.lookAt(0, 1, 0)
clips.forEach((name, i) => {
  const p = makeHuman(randomLook(i * 7 + 3))!
  p.root.position.x = (i - 3.5) * 1.15; scene.add(p.root); p.play(name); p.mixer.update(.5 + i * .37); mixers.push(p.mixer)
})
const clock = new Timer()
renderer.setAnimationLoop(() => { clock.update(); const dt = clock.getDelta(); for (const m of mixers) m.update(dt); renderer.render(scene, camera) })
