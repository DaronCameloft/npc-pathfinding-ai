import { AudioListener, Object3D, PerspectiveCamera, PositionalAudio } from 'three/webgpu'
import type { Telemetry } from '../physics/drive'

const stations = ['Apagada', 'Frecuencia Caliza', 'Pulso del Sur', 'Horizonte de Sal'] as const
const melodies = [
  [0, 3, 5, 7, 10, 7, 3, 5, 0, 3, 7, 12, 10, 5, 3, 2],
  [0, 7, 12, 5, 3, 10, 7, 2, 0, 3, 10, 7, 2, 5, 7, 3],
  [0, 4, 7, 9, 4, 2, 7, 4, 0, 7, 9, 12, 7, 4, 2, 4],
]

export class StreetAudio {
  private listener?: AudioListener
  private motor?: PositionalAudio
  private oscillator?: OscillatorNode
  private air?: AudioBufferSourceNode
  private airGain?: GainNode
  private noise?: AudioBuffer
  private station = 0
  private beat = 0
  private nextBeat = 0
  private paused = false
  private vehicle?: Object3D
  private engineNodes: AudioNode[] = []
  private engine?: { saw: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; tyreGain: GainNode }
  constructor(private camera: PerspectiveCamera) {}

  get radio() { return stations[this.station] }

  unlock() {
    if (!this.listener) {
      this.listener = new AudioListener()
      this.camera.add(this.listener)
      const ctx = this.listener.context
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const samples = this.noise.getChannelData(0)
      let seed = 23
      for (let i = 0; i < samples.length; i++) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
        samples[i] = seed / 2147483648 - 1
      }
      this.air = ctx.createBufferSource()
      this.air.buffer = this.noise
      this.air.loop = true
      const lowPass = ctx.createBiquadFilter()
      lowPass.frequency.value = 510
      this.airGain = ctx.createGain()
      this.airGain.gain.value = 0.022
      this.air.connect(lowPass).connect(this.airGain).connect(this.listener.getInput())
      this.air.start()
    }
    if (this.listener.context.state === 'suspended') void this.listener.context.resume().catch(() => undefined)
  }

  /**
   * Engine: a sawtooth at the firing frequency plus a square sub-octave, through a low-pass that opens
   * with the revs. Tyres: band-passed noise whose gain follows the lateral slip.
   */
  setVehicle(vehicle?: Object3D) {
    if (this.motor) {
      for (const node of this.engineNodes) { if (node instanceof OscillatorNode || node instanceof AudioBufferSourceNode) node.stop(); node.disconnect() }
      this.engineNodes = []
      this.motor.disconnect()
      this.motor.removeFromParent()
      this.motor = undefined
      this.oscillator = undefined
    }
    this.vehicle = vehicle
    if (!vehicle || !this.listener || !this.noise) return
    const ctx = this.listener.context
    const audio = new PositionalAudio(this.listener)
    const saw = ctx.createOscillator(), sub = ctx.createOscillator()
    saw.type = 'sawtooth'; sub.type = 'square'
    saw.frequency.value = 34; sub.frequency.value = 17
    const subGain = ctx.createGain(); subGain.gain.value = .55
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 380; filter.Q.value = 2.4
    const mix = ctx.createGain(); mix.gain.value = .5
    saw.connect(filter); sub.connect(subGain).connect(filter); filter.connect(mix)
    const tyres = ctx.createBufferSource(); tyres.buffer = this.noise; tyres.loop = true
    const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 1150; band.Q.value = 3.5
    const tyreGain = ctx.createGain(); tyreGain.gain.value = 0
    tyres.connect(band).connect(tyreGain).connect(mix)
    audio.setNodeSource(mix as unknown as AudioBufferSourceNode)
    audio.setRefDistance(4)
    audio.setVolume(0.2)
    vehicle.add(audio)
    saw.start(); sub.start(); tyres.start()
    this.oscillator = saw
    this.engineNodes = [saw, sub, subGain, filter, mix, tyres, band, tyreGain]
    this.engine = { saw, sub, filter, tyreGain }
    this.motor = audio
  }

  cycleRadio() {
    if (this.vehicle) {
      this.station = (this.station + 1) % stations.length
      this.beat = 0
      this.nextBeat = 0
    }
    return this.radio
  }

  pause(paused: boolean) {
    this.paused = paused
    this.listener?.setMasterVolume(paused ? 0 : 0.7)
  }

  update(speed: number, car?: Telemetry) {
    if (!this.listener || this.paused) return
    const ctx = this.listener.context
    if (this.engine) {
      const revs = car?.revs ?? Math.min(1, speed / 30), now = ctx.currentTime
      const f = 26 + revs * 118
      this.engine.saw.frequency.setTargetAtTime(f, now, .06)
      this.engine.sub.frequency.setTargetAtTime(f / 2, now, .06)
      this.engine.filter.frequency.setTargetAtTime(240 + revs * 1500, now, .08)
      const screech = car?.skidding ? Math.min(.55, .12 + (car.slip - 1.5) * .06) : 0
      this.engine.tyreGain.gain.setTargetAtTime(Math.max(0, screech), now, .05)
    }
    if (!this.vehicle || !this.station || ctx.currentTime < this.nextBeat) return
    const i = this.station - 1
    const pitch = melodies[i][this.beat % 16]
    const step = [0.265, 0.211, 0.32][i]
    this.tone([196, 164.81, 220][i] * 2 ** (pitch / 12), step * 1.36, 0.052, i === 0 ? 'triangle' : 'sine')
    if (this.beat % 4 === 0) this.tone([98, 82.4, 110][i], step * 2.1, 0.07, 'triangle')
    this.nextBeat = ctx.currentTime + step
    this.beat++
  }

  private tone(frequency: number, length: number, amount: number, type: OscillatorType) {
    if (!this.listener) return
    const ctx = this.listener.context
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(amount, ctx.currentTime + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + length)
    osc.connect(gain).connect(this.listener.getInput())
    osc.start()
    osc.stop(ctx.currentTime + length + 0.01)
    osc.onended = () => { osc.disconnect(); gain.disconnect() }
  }

  impact(at: Object3D, shot: boolean) {
    if (!this.listener || !this.noise) return
    const ctx = this.listener.context
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(shot ? 0.38 : 0.13, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (shot ? 0.18 : 0.075))
    const sound = new PositionalAudio(this.listener)
    source.connect(gain)
    sound.setNodeSource(gain)
    sound.setRefDistance(3)
    at.add(sound)
    source.start()
    source.stop(ctx.currentTime + 0.2)
    source.onended = () => { sound.disconnect(); sound.removeFromParent(); gain.disconnect(); source.disconnect() }
  }
  dispose() {
    this.setVehicle()
    this.air?.stop()
    this.air?.disconnect()
    this.airGain?.disconnect()
    this.listener?.removeFromParent()
  }
}
