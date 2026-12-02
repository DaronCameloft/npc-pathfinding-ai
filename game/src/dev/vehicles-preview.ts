// Dev-only page: imported cars in a row, all facing +Z (the game's forward axis).
import { ACESFilmicToneMapping, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, WebGPURenderer } from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { IMPORTED, importedCar, loadVehicles, PAINTS } from '../actors/vehicles'

const canvas = document.getElementById('c') as HTMLCanvasElement
const renderer = new WebGPURenderer({ canvas, antialias: true })
await renderer.init()
renderer.setSize(innerWidth, innerHeight, false); renderer.toneMapping = ACESFilmicToneMapping; renderer.shadowMap.enabled = true
const scene = new Scene(), camera = new PerspectiveCamera(40, innerWidth / innerHeight, .1, 200)
const view = new URLSearchParams(location.search).get('vista') ?? 'frente'
if (view === 'lado') { camera.position.set(8, 2.2, 0); camera.lookAt(8, .9, 0) ; camera.position.set(8, 2.5, 17) }
else camera.position.set(-4, 4, 14)
camera.lookAt(8, .8, 0)
const sun = new DirectionalLight('#fff', 3); sun.position.set(5, 10, 8); sun.castShadow = true
sun.shadow.camera.left = -15; sun.shadow.camera.right = 25; sun.shadow.camera.top = 15; sun.shadow.camera.bottom = -15
scene.add(sun, new HemisphereLight('#cfd8dc', '#776655', .8))
const ground = new Mesh(new PlaneGeometry(80, 80), new MeshStandardMaterial({ color: '#6b6e70', roughness: .9 }))
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground)
new HDRLoader().load('/textures/coastal-sky.hdr', hdr => { const p = new PMREMGenerator(renderer); scene.environment = p.fromEquirectangular(hdr).texture; scene.environmentIntensity = .6 })
await loadVehicles()
IMPORTED.forEach((id, i) => {
  const car = importedCar(id, PAINTS[i * 2 % PAINTS.length])!
  car.root.position.set(i * 4, 0, 0); scene.add(car.root)
})
renderer.setAnimationLoop(() => renderer.render(scene, camera))
