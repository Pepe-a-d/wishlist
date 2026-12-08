// Cursor propio: un punto exacto y un anillo que lo sigue.
// · Solo con ratón (hover + pointer fine). En táctil no existe.
// · En campos de texto se oculta y vuelve la barra de texto del sistema.
// · Con «reducir movimiento» el anillo no tiene retardo.
// · Los <dialog> modales viven en la capa superior: attach() mete el cursor
//   dentro del diálogo abierto para que siga viéndose encima.

const INTERACTIVE = 'a[href], button, label, summary, select, [role="button"]'
const TEXT = 'input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]'

export function initCursor() {
  const noop = { attach() {}, detach() {} }
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return noop

  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const root = document.documentElement
  const dot = document.createElement('div')
  const ring = document.createElement('div')
  dot.className = 'cursor-dot'
  ring.className = 'cursor-ring'
  for (const el of [dot, ring]) el.setAttribute('aria-hidden', 'true')
  document.body.append(ring, dot)
  root.classList.add('has-cursor')

  let x = -100
  let y = -100
  let rx = x
  let ry = y
  let shown = false
  let last = performance.now()

  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return
      x = e.clientX
      y = e.clientY
      if (!shown) {
        shown = true
        rx = x
        ry = y
        root.classList.add('cursor-on')
      }
      const t = e.target instanceof Element ? e.target : null
      const onText = !!t?.closest(TEXT)
      const onLink = !onText && !!t?.closest(INTERACTIVE) && !t.closest(':disabled')
      root.classList.toggle('cursor-text', onText)
      root.classList.toggle('cursor-hover', onLink)
    },
    { passive: true },
  )
  addEventListener('pointerdown', () => root.classList.add('cursor-down'), { passive: true })
  addEventListener('pointerup', () => root.classList.remove('cursor-down'), { passive: true })
  root.addEventListener('mouseleave', () => {
    shown = false
    root.classList.remove('cursor-on')
  })

  function frame(now) {
    const dt = Math.min(64, now - last)
    last = now
    // Seguimiento independiente de los fps: ~0.35 por fotograma a 60 Hz.
    const k = reduce.matches ? 1 : 1 - Math.pow(1 - 0.35, dt / 16.7)
    rx += (x - rx) * k
    ry += (y - ry) * k
    dot.style.translate = `${x}px ${y}px`
    ring.style.translate = `${rx}px ${ry}px`
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  return {
    attach(container) {
      container.append(ring, dot)
    },
    detach() {
      document.body.append(ring, dot)
    },
  }
}
