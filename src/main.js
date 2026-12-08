import './style.css'
import { api, isDemo } from './api.js'
import { startSnow } from './snow.js'

const app = document.getElementById('app')

/* ---------- utilidades ---------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function normalizeUrl(u) {
  u = (u || '').trim()
  if (!u) return ''
  if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u
  try {
    const x = new URL(u)
    return ['http:', 'https:'].includes(x.protocol) ? x.href : ''
  } catch {
    return ''
  }
}
const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

const store = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d
    } catch {
      return d
    }
  },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
}
// listas propias: [{ title, ownerToken, shareToken }]
const myLists = () => store.get('wl:mine', [])
function rememberList(entry) {
  const all = myLists().filter((l) => l.ownerToken !== entry.ownerToken)
  store.set('wl:mine', [entry, ...all])
}
const claimKeys = () => store.get('wl:claims', {})

const baseUrl = () => location.href.split('#')[0]
const shareUrl = (s) => `${baseUrl()}#/l/${s}`
const editUrl = (t) => `${baseUrl()}#/e/${t}`

let toastTimer
function toast(msg) {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600)
}

const ERRORS = {
  not_found: 'Esta lista no existe o el enlace está incompleto.',
  already_claimed: 'Vaya, alguien acaba de reservarlo.',
  too_many: 'Has llegado al máximo de 100 deseos.',
  invalid: 'Falta el nombre.',
  network: 'No hay conexión con el servidor. Prueba otra vez.',
}
const errMsg = (e) => ERRORS[e?.code] ?? ERRORS.network

async function copy(text, done = 'Enlace copiado') {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    prompt('Copia el enlace:', text)
  }
}

/* ---------- piezas comunes ---------- */

function daysToChristmas() {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let xmas = new Date(now.getFullYear(), 11, 25)
  if (today > xmas) xmas = new Date(now.getFullYear() + 1, 11, 25)
  return Math.round((xmas - today) / 864e5)
}
const xmasYear = () => {
  const n = new Date()
  return n.getMonth() === 11 && n.getDate() > 25 ? n.getFullYear() + 1 : n.getFullYear()
}

function countdown() {
  const d = daysToChristmas()
  if (d === 0) return `<div class="count"><span class="count-num">★</span><span class="count-txt">¡Feliz<br>Navidad!</span></div>`
  return `<div class="count" title="Días hasta el 25 de diciembre">
    <span class="count-num">${d}</span>
    <span class="count-txt">${d === 1 ? 'día' : 'días'} para<br>Navidad</span>
  </div>`
}

function topbar() {
  return `<header class="topbar">
    <a class="brand" href="#/"><span class="brand-star" aria-hidden="true"></span>wish·list</a>
    ${countdown()}
  </header>`
}

// Guirnalda: una curva fina con luces que parpadean a destiempo.
function garland(lights = 11) {
  const w = 680
  const sag = 26
  const dots = []
  for (let i = 0; i < lights; i++) {
    const t = (i + 0.5) / lights
    const x = t * w
    const y = 6 + 4 * sag * t * (1 - t)
    const red = i % 3 === 1
    dots.push(
      `<circle class="${red ? 'bulb red' : 'bulb'}" cx="${x.toFixed(1)}" cy="${(y + 5).toFixed(1)}" r="${red ? 5 : 4}" style="animation-delay:${((i * 0.73) % 3).toFixed(2)}s"/>`,
    )
  }
  return `<svg class="garland" viewBox="0 0 ${w} ${sag + 20}" aria-hidden="true">
    <path d="M0 6 Q ${w / 2} ${6 + 2 * sag} ${w} 6" fill="none" />
    ${dots.join('')}
  </svg>`
}

const demoBanner = () =>
  isDemo
    ? `<p class="demo">Modo demo: los datos se guardan solo en este navegador. Conecta Supabase para compartir de verdad.</p>`
    : ''

const footer = () => `<footer class="foot">${demoBanner()}<span>Hecho a mano para Navidad ${xmasYear()}</span></footer>`

function loading() {
  app.innerHTML = `${topbar()}<main class="wrap"><p class="loading">Cargando<span>.</span><span>.</span><span>.</span></p></main>`
}

function fatal(e) {
  app.innerHTML = `${topbar()}<main class="wrap empty-page">
    <p class="eyebrow">Algo no cuadra</p>
    <h1 class="title">${esc(errMsg(e))}</h1>
    <a class="btn" href="#/">Volver al inicio</a>
  </main>${footer()}`
}

/* ---------- tarjeta de regalo ---------- */

function giftCard(g, i, mode) {
  const url = normalizeUrl(g.url)
  const no = String(i + 1).padStart(2, '0')
  const keys = claimKeys()
  const mine = mode === 'family' && g.claimed && keys[g.id]

  let actions = ''
  if (mode === 'owner') {
    actions = `<div class="tag-actions">
      <button class="link" data-edit="${g.id}">Editar</button>
      <button class="link danger" data-del="${g.id}">Borrar</button>
    </div>`
  } else if (!g.claimed) {
    actions = `<div class="tag-actions"><button class="btn small" data-claim="${g.id}">Lo regalo yo</button></div>`
  } else if (mine) {
    actions = `<div class="tag-actions"><button class="link" data-unclaim="${g.id}">Ya no lo regalo</button></div>`
  }

  const stamp =
    mode === 'family' && g.claimed
      ? `<span class="stamp">${mine ? 'Lo regalas tú' : `Reservado · ${esc(g.claimerName)}`}</span>`
      : ''

  return `<li class="tag ${mode === 'family' && g.claimed ? 'is-claimed' : ''}" style="--i:${i}">
    <span class="tag-hole" aria-hidden="true"></span>
    <div class="tag-body">
      <span class="tag-no">Nº ${no}</span>
      <h3 class="tag-name">${esc(g.name)}</h3>
      ${g.note ? `<p class="tag-note">${esc(g.note)}</p>` : ''}
      <div class="tag-meta">
        ${g.price ? `<span class="price">${esc(g.price)}</span>` : ''}
        ${url ? `<a class="shop" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(url) || 'Ver en tienda')} ↗</a>` : ''}
      </div>
    </div>
    ${actions}
    ${stamp}
  </li>`
}

/* ---------- diálogos ---------- */

function openDialog(html, onSubmit) {
  const dlg = document.createElement('dialog')
  dlg.className = 'dlg'
  dlg.innerHTML = `<form method="dialog" class="dlg-form">${html}</form>`
  document.body.append(dlg)
  const form = dlg.querySelector('form')
  form.querySelector('[data-close]')?.addEventListener('click', () => dlg.close())
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const btn = form.querySelector('[type=submit]')
    btn.disabled = true
    try {
      await onSubmit(Object.fromEntries(new FormData(form)))
      dlg.close()
    } catch (e) {
      toast(errMsg(e))
    } finally {
      btn.disabled = false
    }
  })
  dlg.addEventListener('close', () => dlg.remove())
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close())
  dlg.showModal()
  form.querySelector('input')?.focus()
}

function giftDialog(gift, onSave) {
  const g = gift ?? { name: '', note: '', url: '', price: '' }
  openDialog(
    `<p class="eyebrow">${gift ? 'Editar deseo' : 'Nuevo deseo'}</p>
    <label class="field"><span>Qué quieres</span>
      <input name="name" required maxlength="120" value="${esc(g.name)}" placeholder="Una cámara de carrete" /></label>
    <label class="field"><span>Una nota <em>opcional</em></span>
      <input name="note" maxlength="300" value="${esc(g.note)}" placeholder="Talla M, color verde, cualquier modelo…" /></label>
    <div class="field-row">
      <label class="field grow"><span>Enlace <em>opcional</em></span>
        <input name="url" maxlength="1000" value="${esc(g.url)}" placeholder="tienda.com/…" inputmode="url" /></label>
      <label class="field price-field"><span>Precio <em>aprox.</em></span>
        <input name="price" maxlength="30" value="${esc(g.price)}" placeholder="≈ 40 €" /></label>
    </div>
    <div class="dlg-actions">
      <button class="link" type="button" data-close>Cancelar</button>
      <button class="btn" type="submit">${gift ? 'Guardar' : 'Añadir a la lista'}</button>
    </div>`,
    (data) => onSave({ ...data, url: normalizeUrl(data.url) || data.url.trim() }),
  )
}

/* ---------- inicio ---------- */

function homeView() {
  const mine = myLists()
  app.innerHTML = `${topbar()}
  <main class="wrap">
    <section class="hero">
      <p class="eyebrow">Lista de deseos · Navidad ${xmasYear()}</p>
      <h1 class="title">Pide lo que <em>de verdad</em> quieres.</h1>
      <p class="lede">Haz tu lista, comparte un enlace con tu familia y deja que se repartan los regalos sin que tú veas nada.</p>
    </section>
    ${garland()}
    <form class="create" id="create">
      <label class="field"><span>¿Cómo te llamas?</span>
        <input name="owner" required maxlength="40" placeholder="Tu nombre" autocomplete="given-name" /></label>
      <button class="btn" type="submit">Crear mi lista</button>
    </form>
    ${
      mine.length
        ? `<section class="mine"><p class="eyebrow">Tus listas en este navegador</p>
        <ul>${mine.map((l) => `<li><a href="#/e/${esc(l.ownerToken)}">${esc(l.title)}</a><span>→</span></li>`).join('')}</ul></section>`
        : ''
    }
    <ol class="steps">
      <li><span>1</span>Escribe tus deseos, con enlace y precio si quieres.</li>
      <li><span>2</span>Manda el enlace de familia por WhatsApp.</li>
      <li><span>3</span>Ellos marcan lo que regalan. Tú no lo ves.</li>
    </ol>
  </main>${footer()}`

  document.getElementById('create').addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const btn = ev.target.querySelector('button')
    btn.disabled = true
    const owner = new FormData(ev.target).get('owner').trim()
    const title = `La lista de ${owner}`
    try {
      const r = await api.createList(title, owner)
      rememberList({ title, ...r })
      location.hash = `#/e/${r.ownerToken}`
    } catch (e) {
      toast(errMsg(e))
      btn.disabled = false
    }
  })
}

/* ---------- vista del dueño ---------- */

async function ownerView(token) {
  loading()
  let data
  try {
    data = await api.ownerGet(token)
  } catch (e) {
    return fatal(e)
  }
  rememberList({ title: data.title, ownerToken: token, shareToken: data.shareToken })

  const render = () => {
    const n = data.gifts.length
    app.innerHTML = `${topbar()}
    <main class="wrap">
      <section class="hero">
        <p class="eyebrow">Tu lista · ${n} ${n === 1 ? 'deseo' : 'deseos'}</p>
        <input class="title title-input" id="title" value="${esc(data.title)}" maxlength="80" aria-label="Título de la lista" />
      </section>
      <section class="share">
        <div class="share-text">
          <p class="share-label">Enlace para tu familia</p>
          <p class="share-hint">Pueden ver la lista y reservar regalos. Tú no verás quién reserva qué.</p>
        </div>
        <button class="btn" id="copy-share">Copiar enlace</button>
      </section>
      ${garland()}
      <ol class="tags">
        ${data.gifts.map((g, i) => giftCard(g, i, 'owner')).join('')}
        <li class="tag tag-add"><button id="add"><span class="plus">+</span>${n ? 'Añadir otro deseo' : 'Añade tu primer deseo'}</button></li>
      </ol>
      <p class="fine">Esta página es tu enlace de edición: quien lo tenga puede cambiar la lista. Queda guardado en este navegador.
        <button class="link" id="copy-edit">Copiar mi enlace de edición</button></p>
    </main>${footer()}`

    const title = document.getElementById('title')
    title.addEventListener('keydown', (e) => e.key === 'Enter' && title.blur())
    title.addEventListener('change', async () => {
      try {
        await api.ownerRename(token, title.value)
        data.title = title.value.trim() || 'Mi lista de Navidad'
        rememberList({ title: data.title, ownerToken: token, shareToken: data.shareToken })
        toast('Título guardado')
      } catch (e) {
        toast(errMsg(e))
      }
    })
    document.getElementById('copy-share').onclick = () => copy(shareUrl(data.shareToken))
    document.getElementById('copy-edit').onclick = () => copy(editUrl(token), 'Enlace de edición copiado')
    document.getElementById('add').onclick = () =>
      giftDialog(null, async (g) => {
        data.gifts.push(await api.ownerSaveGift(token, g))
        render()
        toast('Deseo añadido')
      })
    app.querySelectorAll('[data-edit]').forEach((b) => {
      b.onclick = () => {
        const g = data.gifts.find((x) => x.id === b.dataset.edit)
        giftDialog(g, async (changes) => {
          const saved = await api.ownerSaveGift(token, { ...changes, id: g.id })
          Object.assign(g, saved)
          render()
        })
      }
    })
    app.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const g = data.gifts.find((x) => x.id === b.dataset.del)
        if (!confirm(`¿Borrar «${g.name}» de la lista?`)) return
        try {
          await api.ownerDeleteGift(token, g.id)
          data.gifts = data.gifts.filter((x) => x !== g)
          render()
        } catch (e) {
          toast(errMsg(e))
        }
      }
    })
  }
  render()
}

/* ---------- vista de la familia ---------- */

async function familyView(share, confirmed = false) {
  const own = myLists().find((l) => l.shareToken === share)
  if (own && !confirmed) {
    app.innerHTML = `${topbar()}<main class="wrap empty-page">
      <p class="eyebrow">Cuidado, spoilers</p>
      <h1 class="title">Este es el enlace de <em>tu familia</em>.</h1>
      <p class="lede">Si entras verás qué regalos ya están reservados y por quién.</p>
      <div class="row">
        <a class="btn" href="#/e/${esc(own.ownerToken)}">Ir a mi lista</a>
        <button class="link" id="peek">Entrar igualmente</button>
      </div>
    </main>${footer()}`
    document.getElementById('peek').onclick = () => familyView(share, true)
    return
  }

  loading()
  let data
  try {
    data = await api.familyGet(share)
  } catch (e) {
    return fatal(e)
  }

  const reload = async () => {
    try {
      data = await api.familyGet(share)
    } catch {}
    render()
  }

  const render = () => {
    const free = data.gifts.filter((g) => !g.claimed).length
    const who = data.ownerName || 'esta persona'
    app.innerHTML = `${topbar()}
    <main class="wrap">
      <section class="hero">
        <p class="eyebrow">Lista de deseos · Navidad ${xmasYear()}</p>
        <h1 class="title">${esc(data.title)}</h1>
        <p class="lede">${
          data.gifts.length
            ? `Reserva lo que vayas a regalar para no repetir. ${esc(who)} no verá quién regala qué. <strong>${free} de ${data.gifts.length}</strong> siguen libres.`
            : `${esc(who)} todavía no ha añadido ningún deseo. Vuelve en unos días.`
        }</p>
      </section>
      ${garland()}
      <ol class="tags">${data.gifts.map((g, i) => giftCard(g, i, 'family')).join('')}</ol>
    </main>${footer()}`

    app.querySelectorAll('[data-claim]').forEach((b) => {
      b.onclick = () => {
        const g = data.gifts.find((x) => x.id === b.dataset.claim)
        openDialog(
          `<p class="eyebrow">Reservar regalo</p>
          <h2 class="dlg-title">${esc(g.name)}</h2>
          <label class="field"><span>Tu nombre, para que el resto de la familia lo sepa</span>
            <input name="name" required maxlength="40" value="${esc(store.get('wl:name', ''))}" placeholder="Tu nombre" /></label>
          <div class="dlg-actions">
            <button class="link" type="button" data-close>Cancelar</button>
            <button class="btn" type="submit">Lo regalo yo</button>
          </div>`,
          async ({ name }) => {
            try {
              const key = await api.claim(share, g.id, name)
              store.set('wl:name', name.trim())
              store.set('wl:claims', { ...claimKeys(), [g.id]: key })
              toast('¡Reservado! Nadie más lo regalará')
            } catch (e) {
              if (e.code !== 'already_claimed') throw e
              toast(errMsg(e))
            }
            await reload()
          },
        )
      }
    })
    app.querySelectorAll('[data-unclaim]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.unclaim
        try {
          await api.unclaim(share, id, claimKeys()[id])
          const keys = claimKeys()
          delete keys[id]
          store.set('wl:claims', keys)
          toast('Reserva quitada')
        } catch (e) {
          toast(errMsg(e))
        }
        reload()
      }
    })
  }
  render()
}

/* ---------- router ---------- */

function route() {
  const [, kind, token] = (location.hash.slice(1) || '/').split('/')
  window.scrollTo(0, 0)
  if (kind === 'e' && token) ownerView(token)
  else if (kind === 'l' && token) familyView(token)
  else homeView()
}

window.addEventListener('hashchange', route)
route()
startSnow(document.getElementById('snow'))
