import './style.css'
import { api, isDemo } from './api.js'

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
// La lista del admin en este navegador: { ownerToken, shareToken }
const myList = () => store.get('wl:list', null)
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
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400)
}

const ERRORS = {
  not_found: 'Este enlace no es válido.',
  already_claimed: 'Alguien acaba de reservarlo.',
  too_many: 'Has llegado al máximo de 100 regalos.',
  invalid: 'Falta el nombre.',
  network: 'Sin conexión. Prueba otra vez.',
}
const errMsg = (e) => ERRORS[e?.code] ?? ERRORS.network

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    prompt('Copia el enlace:', text)
  }
}

function daysToChristmas() {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let xmas = new Date(now.getFullYear(), 11, 25)
  if (today > xmas) xmas = new Date(now.getFullYear() + 1, 11, 25)
  return Math.round((xmas - today) / 864e5)
}

// Único guiño navideño: la cuenta atrás, sin decirlo.
function days() {
  const d = daysToChristmas()
  if (d === 0) return `<span class="days" aria-label="Hoy es Navidad">Hoy</span>`
  return `<span class="days" aria-label="${d} ${d === 1 ? 'día' : 'días'} para Navidad" title="Para Navidad"><b>${d}</b> ${d === 1 ? 'día' : 'días'}</span>`
}

function page(inner) {
  app.innerHTML = `<main class="wrap">${inner}</main>${isDemo ? '<p class="demo">Modo demo · datos solo en este navegador</p>' : ''}`
}

function message(title, text, action = '') {
  page(`<section class="message">
    <h1>${title}</h1>
    ${text ? `<p>${text}</p>` : ''}
    ${action}
  </section>`)
}

const loading = () => page(`<p class="loading" aria-live="polite">Cargando…</p>`)

/* ---------- filas ---------- */

function row(g, i, mode) {
  const url = normalizeUrl(g.url)
  const mine = mode === 'family' && g.claimed && claimKeys()[g.id]
  const claimed = mode === 'family' && g.claimed

  let action = ''
  if (mode === 'owner') {
    action = `<button class="btn ghost" data-edit="${g.id}" aria-label="Editar ${esc(g.name)}">Editar</button>`
  } else if (!g.claimed) {
    action = `<button class="btn" data-claim="${g.id}">Lo regalo yo</button>`
  } else if (mine) {
    action = `<button class="btn ghost" data-unclaim="${g.id}">Deshacer</button>`
  }

  const meta = [
    g.price ? `<span class="price">${esc(g.price)}</span>` : '',
    url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(url) || 'Enlace')}<span aria-hidden="true"> ↗</span></a>` : '',
  ].filter(Boolean)

  return `<li class="item${mode === 'owner' ? ' is-owner' : ''}${claimed ? ' is-claimed' : ''}">
    <span class="item-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
    <div class="item-main">
      <p class="item-name">${esc(g.name)}</p>
      ${g.note ? `<p class="item-note">${esc(g.note)}</p>` : ''}
      ${meta.length ? `<p class="item-meta">${meta.join('')}</p>` : ''}
      ${claimed ? `<p class="item-status">${mine ? 'Lo regalas tú' : `Reservado por ${esc(g.claimerName)}`}</p>` : ''}
    </div>
    ${action ? `<div class="item-act">${action}</div>` : ''}
  </li>`
}

/* ---------- diálogo ---------- */

function openDialog(html, onSubmit, extra) {
  const dlg = document.createElement('dialog')
  dlg.className = 'dlg'
  dlg.innerHTML = `<form class="dlg-form">${html}</form>`
  document.body.append(dlg)
  const form = dlg.querySelector('form')
  form.querySelector('[data-close]')?.addEventListener('click', () => dlg.close())
  extra?.(dlg)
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
}

/* ---------- admin ---------- */

async function ownerView(token) {
  loading()
  let data
  try {
    data = await api.ownerGet(token)
  } catch (e) {
    return message('Enlace no válido', errMsg(e))
  }
  store.set('wl:list', { ownerToken: token, shareToken: data.shareToken })

  page(`
    <header class="head">
      <div class="head-row">
        <h1><input class="title" id="title" value="${esc(data.title)}" maxlength="80" aria-label="Nombre de la lista" /></h1>
        ${days()}
      </div>
      <button class="btn ghost" id="share">Copiar enlace para la familia</button>
    </header>
    <form class="add" id="add">
      <input name="name" required maxlength="120" placeholder="Añadir un regalo" aria-label="Nombre del regalo" autocomplete="off" />
      <button class="btn" type="submit">Añadir</button>
    </form>
    <ol class="list" id="list"></ol>
    <p class="foot"><button class="link" id="copy-edit">Copiar mi enlace de admin</button></p>
  `)

  const list = document.getElementById('list')
  const renderList = () => {
    list.innerHTML = data.gifts.length
      ? data.gifts.map((g, i) => row(g, i, 'owner')).join('')
      : `<li class="empty">Aún no hay regalos.</li>`
    list.querySelectorAll('[data-edit]').forEach((b) => {
      b.onclick = () => editGift(data.gifts.find((g) => g.id === b.dataset.edit))
    })
  }

  function editGift(g) {
    openDialog(
      `<h2>Editar regalo</h2>
      <label class="field"><span>Nombre</span>
        <input name="name" required maxlength="120" value="${esc(g.name)}" /></label>
      <label class="field"><span>Nota</span>
        <input name="note" maxlength="300" value="${esc(g.note)}" placeholder="Talla, color, modelo…" /></label>
      <label class="field"><span>Enlace</span>
        <input name="url" maxlength="1000" value="${esc(g.url)}" placeholder="tienda.com/…" inputmode="url" /></label>
      <label class="field"><span>Precio</span>
        <input name="price" maxlength="30" value="${esc(g.price)}" placeholder="40 €" /></label>
      <div class="dlg-actions">
        <button class="btn danger" type="button" data-delete>Borrar</button>
        <span class="spacer"></span>
        <button class="btn ghost" type="button" data-close>Cancelar</button>
        <button class="btn" type="submit">Guardar</button>
      </div>`,
      async (f) => {
        const saved = await api.ownerSaveGift(token, { ...f, id: g.id, url: normalizeUrl(f.url) || f.url.trim() })
        Object.assign(g, saved)
        renderList()
      },
      (dlg) => {
        dlg.querySelector('[data-delete]').onclick = async () => {
          if (!confirm(`¿Borrar «${g.name}»?`)) return
          try {
            await api.ownerDeleteGift(token, g.id)
            data.gifts = data.gifts.filter((x) => x !== g)
            renderList()
            dlg.close()
            toast('Borrado')
          } catch (e) {
            toast(errMsg(e))
          }
        }
      },
    )
  }

  // Añadir rápido: escribe y Enter; el foco se queda en el campo.
  const add = document.getElementById('add')
  add.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const input = add.elements.name
    const name = input.value.trim()
    if (!name) return
    const btn = add.querySelector('button')
    btn.disabled = true
    try {
      data.gifts.push(await api.ownerSaveGift(token, { name, note: '', url: '', price: '' }))
      input.value = ''
      renderList()
    } catch (e) {
      toast(errMsg(e))
    } finally {
      btn.disabled = false
      input.focus()
    }
  })

  const title = document.getElementById('title')
  title.addEventListener('keydown', (e) => e.key === 'Enter' && title.blur())
  title.addEventListener('change', async () => {
    try {
      await api.ownerRename(token, title.value)
      data.title = title.value.trim() || 'Mi lista de Navidad'
      title.value = data.title
      toast('Guardado')
    } catch (e) {
      toast(errMsg(e))
    }
  })

  document.getElementById('share').onclick = () => copy(shareUrl(data.shareToken), 'Enlace copiado')
  document.getElementById('copy-edit').onclick = () => copy(editUrl(token), 'Enlace de admin copiado. No lo compartas.')
  renderList()
}

/* ---------- familia ---------- */

async function familyView(share, confirmed = false) {
  const own = myList()
  if (own?.shareToken === share && !confirmed) {
    message(
      'Esta es la vista de tu familia',
      'Si entras verás qué regalos están reservados.',
      `<div class="row">
        <a class="btn" href="#/e/${esc(own.ownerToken)}">Volver a mi lista</a>
        <button class="btn ghost" id="peek">Entrar igualmente</button>
      </div>`,
    )
    document.getElementById('peek').onclick = () => familyView(share, true)
    return
  }

  loading()
  let data
  try {
    data = await api.familyGet(share)
  } catch (e) {
    return message('Enlace no válido', errMsg(e))
  }

  page(`
    <header class="head">
      <div class="head-row">
        <h1 class="title">${esc(data.title)}</h1>
        ${days()}
      </div>
      <p class="intro">Reserva lo que vayas a regalar para no repetir. Yo no veré quién reserva qué.</p>
    </header>
    <ol class="list" id="list"></ol>
  `)

  const list = document.getElementById('list')
  const renderList = () => {
    list.innerHTML = data.gifts.length
      ? data.gifts.map((g, i) => row(g, i, 'family')).join('')
      : `<li class="empty">Aún no hay regalos.</li>`

    list.querySelectorAll('[data-claim]').forEach((b) => {
      b.onclick = () => claimGift(data.gifts.find((g) => g.id === b.dataset.claim))
    })
    list.querySelectorAll('[data-unclaim]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.unclaim
        try {
          await api.unclaim(share, id, claimKeys()[id])
          const keys = claimKeys()
          delete keys[id]
          store.set('wl:claims', keys)
        } catch (e) {
          toast(errMsg(e))
        }
        reload()
      }
    })
  }

  const reload = async () => {
    try {
      data = await api.familyGet(share)
    } catch {}
    renderList()
  }

  function claimGift(g) {
    openDialog(
      `<h2>${esc(g.name)}</h2>
      <label class="field"><span>Tu nombre</span>
        <input name="name" required maxlength="40" value="${esc(store.get('wl:name', ''))}" autocomplete="given-name" /></label>
      <p class="hint">Lo verá el resto de la familia, para no repetir.</p>
      <div class="dlg-actions">
        <span class="spacer"></span>
        <button class="btn ghost" type="button" data-close>Cancelar</button>
        <button class="btn" type="submit">Reservar</button>
      </div>`,
      async ({ name }) => {
        try {
          const key = await api.claim(share, g.id, name)
          store.set('wl:name', name.trim())
          store.set('wl:claims', { ...claimKeys(), [g.id]: key })
          toast('Reservado')
        } catch (e) {
          if (e.code !== 'already_claimed') throw e
          toast(errMsg(e))
        }
        await reload()
      },
    )
  }

  renderList()
}

/* ---------- inicio ---------- */

async function home() {
  const own = myList()
  if (own) return (location.hash = `#/e/${own.ownerToken}`)
  if (isDemo) {
    const r = await api.createList('Mi lista de Navidad', '')
    store.set('wl:list', r)
    return (location.hash = `#/e/${r.ownerToken}`)
  }
  message('Lista privada', 'Abre el enlace que te han enviado.')
}

/* ---------- router ---------- */

function route() {
  const [, kind, token] = (location.hash.slice(1) || '/').split('/')
  window.scrollTo(0, 0)
  if (kind === 'e' && token) ownerView(token)
  else if (kind === 'l' && token) familyView(token)
  else home()
}

window.addEventListener('hashchange', route)
route()
