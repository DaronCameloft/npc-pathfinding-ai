/**
 * Imports Quaternius' Universal Base Characters and Universal Animation Library clips (CC0).
 *
 *   npx tsx tools/import-characters.ts <UBC "Godot - UE" folder> <animation .glb> [<more animation .glb>…]
 *
 * Writes public/models/people/{male,female}.glb (textures resized, WebP) and
 * public/models/people/animations.glb (skeleton + selected clips, no meshes).
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { NodeIO, type Document } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, prune, resample, textureCompress } from '@gltf-transform/functions'
import sharp from 'sharp'

/** Clips the game uses (names from both libraries; missing ones are skipped). */
const CLIPS = [
  // UAL1 locomotion and combat
  'Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Crouch_Idle_Loop', 'Crouch_Fwd_Loop', 'Jump_Start', 'Jump_Loop', 'Jump_Land',
  'Punch_Jab', 'Punch_Cross', 'Pistol_Idle_Loop', 'Pistol_Shoot', 'Pistol_Aim_Neutral', 'Roll', 'Hit_Chest', 'Hit_Head', 'Death01', 'Sitting_Idle_Loop', 'Driving_Loop',
  'Idle_Talking_Loop', 'Walk_Formal_Loop', 'Sitting_Talking_Loop', 'Pistol_Reload', 'Interact',
  // UAL2 ambient and extra combat
  'Idle_TalkingPhone_Loop', 'Idle_FoldArms_Loop', 'Idle_No_Loop', 'Yes', 'Consume', 'Melee_Hook', 'Hit_Knockback', 'Walk_Carry_Loop', 'OverhandThrow',
]

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const out = new URL('../public/models/people/', import.meta.url)

async function body(dir: string, file: string, name: string) {
  const doc = await io.read(join(dir, file))
  await doc.transform(
    dedup(), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
  )
  await io.write(new URL(name + '.glb', out).pathname.replace(/^\/(\w:)/, '$1'), doc)
  return doc
}

async function animations(files: string[]) {
  let base: Document | undefined
  const kept: string[] = []
  for (const file of files) {
    const doc = await io.read(file)
    const root = doc.getRoot()
    for (const anim of root.listAnimations()) if (!CLIPS.includes(anim.getName()) || kept.includes(anim.getName())) {
      for (const s of anim.listSamplers()) s.dispose()
      for (const ch of anim.listChannels()) ch.dispose()
      anim.dispose()
    }
    // Drop meshes, materials and textures: only the skeleton and clips remain.
    for (const node of root.listNodes()) { node.setMesh(null); node.setSkin(null) }
    for (const mesh of root.listMeshes()) mesh.dispose()
    await doc.transform(prune())
    for (const anim of root.listAnimations()) kept.push(anim.getName())
    if (!base) base = doc
    else {
      // Merge clips by retargeting channels onto the base skeleton nodes with the same name.
      const byName = new Map(base.getRoot().listNodes().map(n => [n.getName(), n]))
      for (const anim of root.listAnimations()) {
        const copy = base.createAnimation(anim.getName())
        for (const ch of anim.listChannels()) {
          const target = byName.get(ch.getTargetNode()?.getName() ?? '')
          const s = ch.getSampler()
          if (!target || !s) continue
          const input = base.createAccessor().setType('SCALAR').setArray(s.getInput()!.getArray()!.slice())
          const output = base.createAccessor().setType(s.getOutput()!.getType()).setArray(s.getOutput()!.getArray()!.slice())
          const sampler = base.createAnimationSampler().setInput(input).setOutput(output).setInterpolation(s.getInterpolation())
          copy.addSampler(sampler).addChannel(base.createAnimationChannel().setTargetNode(target).setTargetPath(ch.getTargetPath()!).setSampler(sampler))
        }
      }
    }
  }
  if (!base) throw new Error('Sin animaciones')
  const buffer = base.getRoot().listBuffers()[0] ?? base.createBuffer()
  for (const a of base.getRoot().listAccessors()) a.setBuffer(buffer)
  // Only rotations move limbs; translation matters for root and pelvis, scale never.
  for (const anim of base.getRoot().listAnimations()) for (const ch of anim.listChannels()) {
    const path = ch.getTargetPath(), bone = ch.getTargetNode()?.getName() ?? ''
    if (path === 'scale' || (path === 'translation' && !['root', 'pelvis'].includes(bone))) { ch.getSampler()?.dispose(); ch.dispose() }
  }
  // Drop redundant keyframes (lossless within a small tolerance).
  await base.transform(resample({ tolerance: 1e-4 }), prune())
  await io.write(new URL('animations.glb', out).pathname.replace(/^\/(\w:)/, '$1'), base)
  return kept
}

/** Hairstyles rigged to the head bone (UBC 'Hairstyles/Rigged to Head Bone/glTF'). */
const HAIR = ['Hair_SimpleParted', 'Hair_Buzzed', 'Hair_Long', 'Hair_Buns', 'Hair_Beard', 'Hair_BuzzedFemale']
async function hair(dir: string) {
  for (const name of HAIR) {
    const doc = await io.read(join(dir, name + '.gltf'))
    await doc.transform(dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 80 }))
    await io.write(new URL(name.toLowerCase() + '.glb', out).pathname.replace(/^\/(\w:)/, '$1'), doc)
  }
}

const [dir, ...anims] = process.argv.slice(2)
if (!dir || !anims.length) throw new Error('Uso: npx tsx tools/import-characters.ts <carpeta UBC Godot - UE> <animaciones.glb>…')
await mkdir(out, { recursive: true })
await body(dir, 'Superhero_Male_FullBody.gltf', 'male')
await body(dir, 'Superhero_Female_FullBody.gltf', 'female')
const kept = await animations(anims)
await hair(join(dir, '..', '..', 'Hairstyles', 'Rigged to Head Bone', 'glTF (Godot -Unreal)'))
console.info('personajes: male.glb, female.glb · clips:', kept.join(', '))
