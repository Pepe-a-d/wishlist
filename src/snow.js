// Nieve muy discreta: pocos copos pequeños, lentos, en el color de la tinta.
export function startSnow(canvas) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ctx = canvas.getContext('2d')
  let w, h, dpr
  const flakes = []

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2)
    w = canvas.width = innerWidth * dpr
    h = canvas.height = innerHeight * dpr
    const target = Math.round(Math.min(70, (innerWidth * innerHeight) / 22000))
    while (flakes.length < target) flakes.push(make(true))
    flakes.length = target
  }

  function make(anywhere) {
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -10,
      r: (0.8 + Math.random() * 1.6) * dpr,
      vy: (0.15 + Math.random() * 0.35) * dpr,
      phase: Math.random() * Math.PI * 2,
      a: 0.08 + Math.random() * 0.14,
    }
  }

  let last = performance.now()
  function frame(now) {
    const dt = Math.min(3, (now - last) / 16.7)
    last = now
    ctx.clearRect(0, 0, w, h)
    for (const f of flakes) {
      f.y += f.vy * dt
      f.phase += 0.01 * dt
      f.x += Math.sin(f.phase) * 0.25 * dpr * dt
      if (f.y > h + 10) Object.assign(f, make(false))
      ctx.globalAlpha = f.a
      ctx.beginPath()
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
      ctx.fillStyle = '#1F3A2E'
      ctx.fill()
    }
    requestAnimationFrame(frame)
  }

  addEventListener('resize', resize)
  resize()
  requestAnimationFrame(frame)
}
