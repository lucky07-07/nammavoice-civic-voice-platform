import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { AsciiEffect } from 'three/examples/jsm/effects/AsciiEffect.js'

/**
 * The page backdrop: the Glass House at Lalbagh, built as a small three.js
 * scene and rendered entirely through AsciiEffect, so every mark on the page
 * is a character in a table.
 *
 * The Glass House is the right subject for this app. It is the piece of
 * Bengaluru everyone recognises, it is a public garden rather than a seat of
 * government, and its structure -- a long barrel vault of iron ribs with a
 * crossing transept -- is almost drawn already: repeated arcs that an ASCII
 * grid renders as line work rather than mush.
 *
 * It is lit flat and bright, like a morning in the park, and drawn in a single
 * leaf green on the page's own paper, so it reads as an ink sketch behind the
 * text rather than a photograph competing with it.
 *
 * It is a still life, not an animation: one render at mount, and another only
 * if the window is resized. Nothing moves, nothing polls, and the page costs
 * nothing to keep open -- which is also why the grid can be fine enough to
 * read as a drawing rather than a texture.
 */

const CHARS = ' .:-=+*#%@'

interface Props {
  /**
   * Data-dense screens get a much fainter drawing. The art is there to give
   * the page a place, not to sit underneath a list someone has to read.
   */
  recede?: boolean
}

export default function AsciiBackdrop({ recede = false }: Props) {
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
    const camera = new THREE.PerspectiveCamera(46, host.clientWidth / host.clientHeight, 0.1, 400)
    // A three-quarter view from the lawn, looking along the length of the vault.
    camera.position.set(-15, 8.0, 21)
    camera.lookAt(-4.5, 4.5, -12)

    // Wireframe, not solid: the ASCII grid can resolve an edge into a line of
    // characters, but a filled surface only ever becomes a field of noise.
    // Drawing the structure as edges is what makes this read as a sketch.
    // Light tints, not the palette's ink values: AsciiEffect picks a denser
    // glyph for a brighter pixel, so a dark colour would simply disappear.
    const iron = new THREE.MeshBasicMaterial({ color: 0xa9d79a, wireframe: true }) // leaf
    const faint = new THREE.MeshBasicMaterial({ color: 0x7fa875, wireframe: true }) // leaf, further off
    const warm = new THREE.MeshBasicMaterial({ color: 0xf2ab8e, wireframe: true }) // gulmohar clay
    const bloom = new THREE.MeshBasicMaterial({ color: 0xc5b6ea, wireframe: true }) // jacaranda
    const group = new THREE.Group()

    // --- The barrel vault: repeated iron ribs ---------------------------
    const RIBS = 16
    const PITCH = 2.3
    const RADIUS = 6
    const rib = new THREE.TorusGeometry(RADIUS, 0.08, 3, 30, Math.PI)
    for (let i = 0; i < RIBS; i += 1) {
      const arch = new THREE.Mesh(rib, iron)
      arch.position.set(0, 0.6, -i * PITCH)
      group.add(arch)
    }

    // Longitudinal purlins tying the ribs together, which is what gives the
    // vault its lattice when the grid resolves it.
    const span = RIBS * PITCH
    const purlin = new THREE.CylinderGeometry(0.05, 0.05, span, 3)
    for (let a = 1; a <= 7; a += 1) {
      const angle = (a / 8) * Math.PI
      const bar = new THREE.Mesh(purlin, iron)
      bar.rotation.x = Math.PI / 2
      bar.position.set(Math.cos(angle) * RADIUS, 0.6 + Math.sin(angle) * RADIUS, -span / 2 + PITCH)
      group.add(bar)
    }

    // Glazing suggested by a few hoops rather than a surface.
    for (let i = 1; i < RIBS; i += 3) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(RADIUS - 0.25, 0.03, 3, 18, Math.PI), faint)
      hoop.position.set(0, 0.6, -i * PITCH - PITCH / 2)
      group.add(hoop)
    }

    // --- The crossing transept ------------------------------------------
    const CROSS_RADIUS = 7.6
    const crossRib = new THREE.TorusGeometry(CROSS_RADIUS, 0.09, 3, 30, Math.PI)
    for (let i = -2; i <= 2; i += 1) {
      const arch = new THREE.Mesh(crossRib, iron)
      arch.rotation.y = Math.PI / 2
      arch.position.set(i * 1.9, 0.6, -span * 0.42)
      group.add(arch)
    }

    // --- The entrance bay at the near end ---------------------------------
    const mullion = new THREE.CylinderGeometry(0.06, 0.06, 9, 3)
    for (let i = -4; i <= 4; i += 1) {
      const post = new THREE.Mesh(mullion, warm)
      post.position.set(i * 1.25, 4.4, PITCH * 0.6)
      group.add(post)
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.22, 0.22), warm)
    lintel.position.set(0, 8.9, PITCH * 0.6)
    group.add(lintel)
    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.4, 8), warm)
    finial.position.set(0, 7.4, -span * 0.42 - CROSS_RADIUS * 0)
    finial.position.y = CROSS_RADIUS + 1.4
    group.add(finial)

    // --- Plinth and the lawn it stands on ----------------------------------
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.8, span + 3, 1, 1, 6), faint)
    plinth.position.set(0, 0.15, -span / 2 + PITCH)
    group.add(plinth)

    // --- Palms, because it is a garden ------------------------------------
    const trunk = new THREE.CylinderGeometry(0.16, 0.26, 7.5, 3)
    const frond = new THREE.ConeGeometry(0.4, 3.2, 3)
    for (const [x, z, lean] of [
      [-10.5, 4, -0.08],
      [-12.5, -9, 0.06],
      [10.5, -2, 0.05],
    ] as const) {
      const stem = new THREE.Mesh(trunk, faint)
      stem.position.set(x, 3.75, z)
      stem.rotation.z = lean
      group.add(stem)
      for (let f = 0; f < 7; f += 1) {
        const leaf = new THREE.Mesh(frond, bloom)
        const angle = (f / 7) * Math.PI * 2
        leaf.position.set(x + Math.cos(angle) * 1.3, 8.2, z + Math.sin(angle) * 1.3)
        leaf.rotation.set(Math.cos(angle) * 0.9, -angle, Math.sin(angle) * 0.9 + 0.5)
        group.add(leaf)
      }
    }

    scene.add(group)

    // --- Renderer and the ASCII pass ----------------------------------------
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' })
    renderer.setPixelRatio(1) // the ASCII pass downsamples anyway
    // A dark clear colour means empty sky resolves to blank paper, and only
    // the lit structure earns a mark.
    renderer.setClearColor(0x000000)

    const effect = new AsciiEffect(renderer, CHARS, {
      // AsciiEffect maps dark pixels to the densest glyph, so without this an
      // empty black sky fills the whole grid with '@'. Inverted, the black
      // clear colour becomes blank paper and only the lit wireframe is drawn.
      invert: true,
      // Each character takes the colour of what it stands for.
      color: true,
      // The drawing is rendered once, so it can afford a far finer grid than
      // anything animated could: the whole cost is paid at mount.
      resolution: window.innerWidth < 768 ? 0.18 : 0.26,
    })
    effect.domElement.style.color = '#44683d' // fallback if colour is ever off
    effect.domElement.style.backgroundColor = 'transparent'
    effect.domElement.style.pointerEvents = 'none'

    const resize = () => {
      const width = host.clientWidth
      const height = host.clientHeight
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      effect.setSize(width, height)
    }

    host.appendChild(effect.domElement)

    // The drawing is a still: rendered once here, and again only when the
    // window changes size and the old one no longer fits. Nothing animates,
    // so there is no frame loop, no visibility handling, and no cost at all
    // once the page has settled.
    const draw = () => {
      resize()
      effect.render(scene, camera)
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
      host.removeChild(effect.domElement)
      renderer.dispose()
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose()
      })
      iron.dispose()
      faint.dispose()
      warm.dispose()
      bloom.dispose()
    }
  }, [])

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-canvas">
      <div
        ref={hostRef}
        className={[
          'absolute inset-0 transition-opacity duration-700',
          // On a phone the drawing sits behind the column of text rather than
          // beside it, so it drops right back and fades from the top, where
          // the reading happens, instead of from the left.
          recede ? 'opacity-[0.22]' : narrow ? 'opacity-[0.3]' : 'opacity-[0.9]',
          narrow
            ? '[mask-image:linear-gradient(180deg,transparent_0%,rgba(0,0,0,0.22)_40%,rgba(0,0,0,0.8)_80%,#000_100%)]'
            : '[mask-image:linear-gradient(104deg,transparent_0%,rgba(0,0,0,0.18)_30%,rgba(0,0,0,0.75)_52%,#000_72%)]',
          '[&>div]:absolute [&>div]:inset-0 [&_table]:absolute [&_table]:left-0 [&_table]:top-0 [&_table]:border-0 [&_td]:p-0',
        ].join(' ')}
      />

      {/* Warm light from the left, a wash of jacaranda at the right edge, and
          paper poured over the column where the text sits. */}
      <div className="absolute inset-0 bg-[radial-gradient(820px_560px_at_88%_8%,rgba(178,84,58,0.10),transparent_62%),radial-gradient(760px_600px_at_72%_94%,rgba(125,106,168,0.13),transparent_60%)]" />
      <div
        className={
          narrow
            ? 'absolute inset-0 bg-[linear-gradient(180deg,rgba(246,242,231,0.93)_0%,rgba(246,242,231,0.72)_45%,rgba(246,242,231,0.3)_100%)]'
            : 'absolute inset-0 bg-[linear-gradient(104deg,rgba(246,242,231,0.86)_0%,rgba(246,242,231,0.55)_38%,rgba(246,242,231,0.12)_66%,rgba(246,242,231,0)_100%)]'
        }
      />
    </div>
  )
}
