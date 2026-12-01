import { AdditiveBlending, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, RingGeometry } from 'three/webgpu'
import { float, sin, smoothstep, time, uv, vec3, vec4 } from 'three/tsl'

/** GPS destination: a soft column of light visible over the rooftops and a pulsing ring on the ground. */
export function makeBeacon() {
  const group = new Group()
  const column = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false })
  const v = uv().y
  const fade = smoothstep(0, .05, v).mul(float(1).sub(v).pow(1.6))
  column.colorNode = vec4(vec3(1, .62, .2).mul(fade).mul(sin(time.mul(2.4)).mul(.12).add(.5)), 1)
  const beam = new Mesh(new CylinderGeometry(1.1, 1.6, 140, 20, 1, true).translate(0, 70, 0), column)
  const ringMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false })
  ringMat.colorNode = vec4(vec3(1, .65, .25).mul(sin(time.mul(3)).mul(.3).add(.8)), 1)
  const ring = new Mesh(new RingGeometry(2.6, 3.1, 40).rotateX(-Math.PI / 2), ringMat)
  ring.position.y = .2
  for (const m of [beam, ring]) { m.renderOrder = 3; m.frustumCulled = false; group.add(m) }
  group.visible = false
  return {
    group,
    place(p?: [number, number], y = 0) {
      group.visible = Boolean(p)
      if (p) group.position.set(p[0], y, p[1])
    },
    update(camera: { x: number; z: number }) {
      if (!group.visible) return
      // The beam thins out when you get close so it does not wall off the view.
      const d = Math.hypot(camera.x - group.position.x, camera.z - group.position.z)
      beam.scale.set(Math.min(1.4, Math.max(.5, d / 120)), 1, Math.min(1.4, Math.max(.5, d / 120)))
    },
  }
}
