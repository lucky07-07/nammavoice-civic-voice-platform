import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'

/**
 * The page backdrop: Vidhana Soudha, modelled and rendered with three.js.
 *
 * It is the building Bengaluru is pictured by -- granite, neo-Dravidian, the
 * great dome over the central bay -- so it carries the civic weight this app
 * is about without any of it being decoration for its own sake.
 *
 * Three decisions keep it from fighting the interface, which is what the
 * earlier ASCII version got wrong:
 *
 * 1. It has a place of its own. The canvas occupies the lower right of the
 *    viewport, not the full page, so it is never behind a paragraph.
 * 2. It is soft and low in contrast, lit like late afternoon, and masked so
 *    its edges dissolve into the paper rather than ending on a hard line.
 * 3. It does not move. One render at mount, one more if the window is
 *    resized. No loop, no cost once the page has settled.
 */

interface Props {
  /** Data-dense screens get a fainter building. */
  recede?: boolean
}

export default function VidhanaSoudha({ recede = false }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [narrow, setNarrow] = useState(false)

  useEffect(() => {
    const query = window.matchMedia('(max-width: 768px)')
    setNarrow(query.matches)
    const listener = (event: MediaQueryListEvent) => setNarrow(event.matches)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(34, host.clientWidth / host.clientHeight, 1, 1200)

    // --- Stone -----------------------------------------------------------
    // Three tones of the same granite: faces, recesses, and the darker plinth.
    const stone = new THREE.MeshLambertMaterial({ color: 0xe9e3d4 })
    const shade = new THREE.MeshLambertMaterial({ color: 0xd3cab4 })
    const deep = new THREE.MeshLambertMaterial({ color: 0xb9ae95 })

    const building = new THREE.Group()

    const box = (
      width: number,
      height: number,
      depth: number,
      x: number,
      y: number,
      z: number,
      material = stone,
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material)
      mesh.position.set(x, y, z)
      building.add(mesh)
      return mesh
    }

    // --- Plinth and the terrace it stands on ------------------------------
    box(230, 5, 78, 0, 2.5, 0, deep)
    box(216, 4, 70, 0, 6.5, 0, shade)

    // --- The long wings ----------------------------------------------------
    box(216, 26, 62, 0, 21, 0, stone)
    // A storey band, so the mass reads as a building rather than a slab.
    box(218, 2, 64, 0, 31, 0, shade)
    box(200, 18, 58, 0, 42, 0, stone)
    box(202, 2, 60, 0, 51, 0, shade)

    // Pilasters down the wings: the rhythm that makes the facade read.
    const pilaster = new THREE.BoxGeometry(3, 38, 3)
    for (let i = -16; i <= 16; i += 1) {
      if (Math.abs(i) < 5) continue // the centre is the portico
      const column = new THREE.Mesh(pilaster, shade)
      column.position.set(i * 6.2, 28, 31.6)
      building.add(column)
    }

    // End pavilions, slightly proud of the wings.
    for (const side of [-1, 1]) {
      box(34, 34, 66, side * 91, 25, 0, stone)
      box(36, 3, 68, side * 91, 43.5, 0, shade)
      box(26, 10, 56, side * 91, 50, 0, stone)
      // A small dome on each, as the building has at its corners.
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(13, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2),
        stone,
      )
      cap.position.set(side * 91, 55, 0)
      cap.scale.set(1, 0.72, 1)
      building.add(cap)
      const finialSmall = new THREE.Mesh(new THREE.ConeGeometry(1.6, 7, 10), shade)
      finialSmall.position.set(side * 91, 65, 0)
      building.add(finialSmall)
    }

    // --- The central bay ----------------------------------------------------
    box(78, 64, 72, 0, 38, 4, stone)
    box(82, 3, 76, 0, 71, 4, shade)

    // The portico: a screen of columns across the front of the central bay.
    const shaft = new THREE.CylinderGeometry(2.6, 3, 44, 18)
    const capital = new THREE.BoxGeometry(8, 3, 8)
    for (let i = -5; i <= 5; i += 1) {
      const x = i * 7.2
      const column = new THREE.Mesh(shaft, stone)
      column.position.set(x, 30, 38)
      building.add(column)
      const head = new THREE.Mesh(capital, shade)
      head.position.set(x, 53.5, 38)
      building.add(head)
      const foot = new THREE.Mesh(capital, deep)
      foot.position.set(x, 8.5, 38)
      building.add(foot)
    }
    // Entablature over the portico, and the pediment above it.
    box(84, 5, 10, 0, 57, 38, shade)
    box(74, 7, 8, 0, 62, 38, stone)

    // The grand staircase.
    for (let i = 0; i < 7; i += 1) {
      box(96 - i * 4, 1.6, 7 + i * 3, 0, 1 + i * 1.5, 46 + i * 2.4, i % 2 ? shade : deep)
    }

    // --- The dome -----------------------------------------------------------
    // Drum, ringed with columns, as the real one is.
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(26, 27, 16, 36), stone)
    drum.position.set(0, 80, 4)
    building.add(drum)

    const ringShaft = new THREE.CylinderGeometry(1.5, 1.5, 14, 10)
    for (let i = 0; i < 24; i += 1) {
      const angle = (i / 24) * Math.PI * 2
      const column = new THREE.Mesh(ringShaft, shade)
      column.position.set(Math.cos(angle) * 27.5, 80, 4 + Math.sin(angle) * 27.5)
      building.add(column)
    }
    const cornice = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 3, 36), shade)
    cornice.position.set(0, 88.5, 4)
    building.add(cornice)

    // The dome itself, slightly taller than a hemisphere, with ribs.
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(26, 40, 22, 0, Math.PI * 2, 0, Math.PI / 2),
      stone,
    )
    dome.position.set(0, 89, 4)
    dome.scale.set(1, 1.12, 1)
    building.add(dome)

    const rib = new THREE.BoxGeometry(0.9, 0.9, 27)
    for (let i = 0; i < 16; i += 1) {
      const angle = (i / 16) * Math.PI * 2
      const band = new THREE.Mesh(rib, shade)
      band.position.set(Math.cos(angle) * 13, 103, 4 + Math.sin(angle) * 13)
      band.rotation.set(Math.PI / 2.6, angle, 0)
      building.add(band)
    }

    // Lantern and finial on top.
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(6, 7, 9, 20), stone)
    lantern.position.set(0, 120, 4)
    building.add(lantern)
    const cap = new THREE.Mesh(new THREE.SphereGeometry(6.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), shade)
    cap.position.set(0, 124, 4)
    building.add(cap)
    const finial = new THREE.Mesh(new THREE.ConeGeometry(2.4, 12, 12), deep)
    finial.position.set(0, 136, 4)
    building.add(finial)

    scene.add(building)

    // --- Light --------------------------------------------------------------
    // Late afternoon: warm from the left, cool sky fill, nothing harsh. No
    // shadow maps, which is what keeps it soft and cheap.
    scene.add(new THREE.HemisphereLight(0xfdf7e6, 0xb9ac8d, 2.1))
    const sun = new THREE.DirectionalLight(0xfff0d2, 2.0)
    sun.position.set(-160, 120, 180)
    scene.add(sun)
    const rim = new THREE.DirectionalLight(0xdbe2f2, 0.7)
    rim.position.set(170, 60, -120)
    scene.add(rim)

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0x000000, 0) // paper shows through
    host.appendChild(renderer.domElement)

    const draw = () => {
      const width = host.clientWidth
      const height = host.clientHeight
      renderer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()

      // A three-quarter view from the forecourt, looking slightly up so the
      // dome sits high in its frame.
      camera.position.set(-250, 118, 330)
      camera.lookAt(0, 58, 0)
      renderer.render(scene, camera)
    }
    draw()

    let resizeTimer = 0
    const onResize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(draw, 180)
    }
    window.addEventListener('resize', onResize)

    return () => {
      window.clearTimeout(resizeTimer)
      window.removeEventListener('resize', onResize)
      host.removeChild(renderer.domElement)
      renderer.dispose()
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose()
      })
      stone.dispose()
      shade.dispose()
      deep.dispose()
    }
  }, [])

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-canvas">
      {/* Warm forecourt light at the left, jacaranda haze at the right. */}
      <div className="absolute inset-0 bg-[radial-gradient(900px_620px_at_12%_6%,rgba(178,84,58,0.07),transparent_60%),radial-gradient(900px_700px_at_88%_92%,rgba(125,106,168,0.10),transparent_62%)]" />

      <div
        ref={hostRef}
        className={[
          'absolute transition-opacity duration-700',
          // Its own corner of the page: never behind a paragraph.
          narrow ? 'inset-x-0 bottom-0 h-[46%]' : 'bottom-[-4%] right-[-6%] h-[88%] w-[64%]',
          recede ? 'opacity-[0.16]' : narrow ? 'opacity-[0.28]' : 'opacity-[0.5]',
          // Dissolve the edges into the paper instead of ending on a line.
          narrow
            ? '[mask-image:linear-gradient(180deg,transparent_0%,rgba(0,0,0,0.5)_42%,#000_100%)]'
            : '[mask-image:radial-gradient(120%_110%_at_72%_78%,#000_38%,rgba(0,0,0,0.55)_62%,transparent_84%)]',
        ].join(' ')}
        // Pulled towards the page palette, and softened so it reads as a wash
        // behind the interface rather than a photograph competing with it.
        style={{ filter: 'sepia(0.22) saturate(0.82) contrast(0.94)' }}
      />

      {/* A last sheet of paper over the text column. */}
      <div
        className={
          narrow
            ? 'absolute inset-0 bg-[linear-gradient(180deg,rgba(246,242,231,0.9)_0%,rgba(246,242,231,0.6)_50%,rgba(246,242,231,0.2)_100%)]'
            : 'absolute inset-0 bg-[linear-gradient(104deg,rgba(246,242,231,0.82)_0%,rgba(246,242,231,0.45)_40%,rgba(246,242,231,0.08)_72%,rgba(246,242,231,0)_100%)]'
        }
      />
    </div>
  )
}
