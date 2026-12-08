import './style.css'
import { api, isDemo } from './api.js'
import { initCursor } from './cursor.js'

const app = document.getElementById('app')
const cursor = initCursor()
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches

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
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d
    } catch {
      return d
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v))
    } catch {
      /* modo privado sin almacenamiento: seguimos sin recordar */
    }
  },
  del(k) {
    try {
      localStorage.removeItem(k)
    } catch {}
  },
}
// La lista del admin en este navegador: { ownerToken, shareToken }
const myList = () => store.get('wl:list', null)
const claimKeys = () => store.get('wl:claims', {})

const baseUrl = () => location.origin + location.pathname
const shareUrl = (s) => `${baseUrl()}#/l/${s}`
const editUrl = (t) => `${baseUrl()}#/e/${t}`

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const motionMs = (ms) => (reduceMotion.matches ? 0 : ms)

/* ---------- avisos ---------- */

let toastTimer
function toast(msg, { error = false } = {}) {
  const el = document.getElementById('toast')
  el.classList.remove('show')
  void el.offsetWidth // reinicia la animación si ya estaba visible
  el.textContent = msg
  el.classList.toggle('is-error', error)
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), error ? 4000 : 2200)
}

const ERRORS = {
  not_found: 'Este enlace no es válido.',
  already_claimed: 'Alguien acaba de reservarlo.',
  too_many: 'Has llegado al máximo de 100 regalos.',
  invalid: 'Falta el nombre.',
  offline: 'Sin conexión. Comprueba tu red.',
  network: 'No se pudo conectar. Prueba otra vez.',
}
const errMsg = (e) => ERRORS[e?.code] ?? ERRORS.network
const fail = (e) => toast(errMsg(e), { error: true })

addEventListener('offline', () => toast(ERRORS.offline, { error: true }))

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    prompt('Copia el enlace:', text)
  }
}

// Botón en espera: bloquea dobles clics y lo anuncia a lectores de pantalla.
async function busy(btn, fn) {
  if (!btn || btn.getAttribute('aria-busy') === 'true') return
  btn.setAttribute('aria-busy', 'true')
  btn.disabled = true
  try {
    return await fn()
  } finally {
    btn.removeAttribute('aria-busy')
    btn.disabled = false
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
  if (d === 0) return `<span class="days" role="img" aria-label="Hoy es Navidad">Hoy</span>`
  const word = d === 1 ? 'día' : 'días'
  return `<span class="days" role="img" aria-label="${d} ${word} para Navidad" title="Para Navidad"><b>${d}</b> ${word}</span>`
}

/* ---------- páginas ---------- */

function page(inner) {
  app.innerHTML = `<main class="wrap page-in">${inner}</main>${
    isDemo ? '<p class="demo">Modo demo · datos solo en este navegador</p>' : ''
  }`
}

function message(title, text, action = '') {
  page(`<section class="message">
    <h1>${title}</h1>
    ${text ? `<p>${text}</p>` : ''}
    ${action}
  </section>`)
}

function skeleton() {
  page(`<div class="skeleton" aria-busy="true" aria-label="Cargando">
    <span class="sk sk-title"></span>
    <span class="sk sk-line"></span>
    <span class="sk sk-row"></span><span class="sk sk-row"></span><span class="sk sk-row"></span>
  </div>`)
}

/* ---------- lista animada ---------- */

// Pinta la lista entera pero solo anima lo nuevo; las bajas se pliegan antes
// de desaparecer, así nada salta.
function listView(el, renderRow, emptyText) {
  const seen = new Set()
  let first = true
  return {
    render(items) {
      if (!items.length) {
        el.innerHTML = `<li class="empty">${emptyText}</li>`
        first = false
        return
      }
      el.innerHTML = items.map((g, i) => renderRow(g, i)).join('')
      let n = 0
      for (const node of el.children) {
        const id = node.dataset.id
        if (first) {
          node.classList.add('enter')
          node.style.setProperty('--d', `${Math.min(n++, 8) * 28}ms`)
        } else if (!seen.has(id)) {
          node.classList.add('enter')
        }
        seen.add(id)
      }
      first = false
    },
    adopt(oldId, newId) {
      seen.delete(oldId)
      seen.add(newId)
    },
    async remove(id) {
      const node = el.querySelector(`[data-id="${CSS.escape(id)}"]`)
      if (!node || reduceMotion.matches) return
      node.style.height = `${node.offsetHeight}px`
      void node.offsetHeight
      node.classList.add('leave')
      await wait(220)
    },
    focus(selector) {
      el.querySelector(selector)?.focus()
    },
  }
}

function row(g, i, mode) {
  const url = normalizeUrl(g.url)
  const claimed = mode === 'family' && g.claimed
  const mine = claimed && claimKeys()[g.id]

  let action = ''
  if (mode === 'owner') {
    action = `<button class="btn ghost sm" data-edit="${g.id}" ${g.pending ? 'disabled' : ''}>Editar<span class="sr"> ${esc(g.name)}</span></button>`
  } else if (!g.claimed) {
    action = `<button class="btn sm" data-claim="${g.id}">Lo regalo yo<span class="sr">: ${esc(g.name)}</span></button>`
  } else if (mine) {
    action = `<button class="btn ghost sm" data-unclaim="${g.id}">Deshacer<span class="sr"> reserva de ${esc(g.name)}</span></button>`
  }

  const status = claimed
    ? `<p class="item-status"><span class="pip" aria-hidden="true"></span>${mine ? 'Lo regalas tú' : `Reservado por ${esc(g.claimerName)}`}</p>`
    : ''

  return `<li class="item${mode === 'owner' ? ' is-owner' : ''}${claimed ? ' is-claimed' : ''}${g.pending ? ' is-pending' : ''}" data-id="${esc(g.id)}">
    <span class="item-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
    <div class="item-main">
      <p class="item-name">${esc(g.name)}</p>
      ${g.note ? `<p class="item-note">${esc(g.note)}</p>` : ''}
      ${url ? `<p class="item-link"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(url) || 'Enlace')}<span aria-hidden="true">↗</span><span class="sr"> (se abre en otra pestaña)</span></a></p>` : ''}
      ${status}
    </div>
    <span class="item-price">${g.price ? `<span class="sr">Precio: </span>${esc(g.price)}` : ''}</span>
    <div class="item-act">${action}</div>
  </li>`
}

const listHead = (mode) => `<div class="list-head${mode === 'owner' ? ' is-owner' : ''}" aria-hidden="true"><span>#</span><span>Regalo</span><span>Precio</span><span></span></div>`

/* ---------- diálogo ---------- */

function openDialog({ label, html, onSubmit, setup, onClosed }) {
  const dlg = document.createElement('dialog')
  dlg.className = 'dlg'
  dlg.setAttribute('aria-label', label)
  dlg.innerHTML = `<form class="dlg-form" novalidate>${html}</form>`
  document.body.append(dlg)
  const form = dlg.querySelector('form')
  let saving = false

  const close = () => !saving && dlg.close()
  form.querySelector('[data-close]')?.addEventListener('click', close)
  dlg.addEventListener('cancel', (e) => saving && e.preventDefault())
  dlg.addEventListener('click', (e) => e.target === dlg && close())
  setup?.(dlg, close)

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const invalid = form.querySelector(':invalid')
    if (invalid) {
      invalid.focus()
      invalid.setAttribute('aria-invalid', 'true')
      const field = invalid.closest('.field')
      field?.classList.add('shake')
      setTimeout(() => field?.classList.remove('shake'), 300)
      return
    }
    saving = true
    await busy(form.querySelector('[type=submit]'), async () => {
      try {
        await onSubmit(Object.fromEntries(new FormData(form)))
        saving = false
        dlg.close()
      } catch (e) {
        fail(e)
      }
    })
    saving = false
  })

  dlg.addEventListener('close', async () => {
    cursor.detach()
    onClosed?.()
    await wait(motionMs(180))
    dlg.remove()
  })
  dlg.showModal()
  cursor.attach(dlg)
  form.querySelector('input')?.focus()
  return dlg
}

/* ---------- admin ---------- */

async function ownerView(token) {
  skeleton()
  let data
  try {
    data = await api.ownerGet(token)
  } catch (e) {
    if (e.code === 'not_found' && myList()?.ownerToken === token) store.del('wl:list')
    return message('Enlace no válido', errMsg(e))
  }
  store.set('wl:list', { ownerToken: token, shareToken: data.shareToken })

  page(`
    <header class="head">
      <div class="head-row">
        <h1><input class="title" id="title" value="${esc(data.title)}" maxlength="80" aria-label="Nombre de la lista" spellcheck="false" /></h1>
        ${days()}
      </div>
      <button class="btn ghost" id="share">Copiar enlace para la familia</button>
    </header>
    <form class="add" id="add" autocomplete="off">
      <div class="add-field">
        <input name="name" maxlength="2000" placeholder="Añade un regalo o pega un enlace" aria-label="Regalo nuevo: nombre o enlace de la tienda" enterkeyhint="done" autocapitalize="sentences" />
        <kbd aria-hidden="true">↵</kbd>
      </div>
      <button class="btn" type="submit">Añadir</button>
    </form>
    ${listHead('owner')}
    <ol class="list" id="list" aria-label="Regalos"></ol>
    <p class="foot"><button class="link" id="copy-edit">Copiar mi enlace de admin</button></p>
  `)

  const view = listView(document.getElementById('list'), (g, i) => row(g, i, 'owner'), 'Aún no hay regalos.')
  const render = () => {
    view.render(data.gifts)
    document.querySelector('.list-head')?.classList.toggle('hidden', !data.gifts.length)
  }

  document.getElementById('list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]')
    if (b) editGift(data.gifts.find((g) => g.id === b.dataset.edit))
  })

  function editGift(g) {
    if (!g) return
    let deleted = false
    openDialog({
      label: `Editar ${g.name}`,
      html: `<h2>Editar regalo</h2>
        <label class="field"><span>Nombre</span>
          <input name="name" required maxlength="120" value="${esc(g.name)}" /></label>
        <label class="field"><span>Nota <em>opcional</em></span>
          <input name="note" maxlength="300" value="${esc(g.note)}" placeholder="Talla, color, modelo…" /></label>
        <div class="field-row">
          <label class="field grow"><span>Enlace <em>opcional</em></span>
            <input name="url" maxlength="1000" value="${esc(g.url)}" placeholder="tienda.com/…" inputmode="url" autocapitalize="off" spellcheck="false" /></label>
          <label class="field price-field"><span>Precio</span>
            <input name="price" maxlength="30" value="${esc(g.price)}" placeholder="40 €" /></label>
        </div>
        <div class="dlg-actions">
          <button class="btn danger" type="button" data-delete>Borrar</button>
          <span class="spacer"></span>
          <button class="btn ghost" type="button" data-close>Cancelar</button>
          <button class="btn" type="submit">Guardar</button>
        </div>`,
      async onSubmit(f) {
        const saved = await api.ownerSaveGift(token, { ...f, id: g.id, url: normalizeUrl(f.url) || f.url.trim() })
        Object.assign(g, saved)
        render()
        toast('Guardado')
      },
      // Borrar en dos pasos, sin ventanas del sistema.
      setup(dlg, close) {
        const del = dlg.querySelector('[data-delete]')
        let armed = false
        let timer
        del.addEventListener('click', () => {
          if (!armed) {
            armed = true
            del.classList.add('armed')
            del.textContent = '¿Seguro? Pulsa otra vez'
            timer = setTimeout(() => {
              armed = false
              del.classList.remove('armed')
              del.textContent = 'Borrar'
            }, 3000)
            return
          }
          clearTimeout(timer)
          deleted = true
          close()
          removeGift(g)
        })
      },
      onClosed() {
        if (!deleted) view.focus(`[data-edit="${CSS.escape(g.id)}"]`)
      },
    })
  }

  // Borrado optimista: desaparece ya y vuelve si el servidor falla.
  async function removeGift(g) {
    const index = data.gifts.indexOf(g)
    await view.remove(g.id)
    data.gifts = data.gifts.filter((x) => x !== g)
    render()
    document.querySelector('#add input')?.focus()
    try {
      await api.ownerDeleteGift(token, g.id)
      toast('Borrado')
    } catch (e) {
      data.gifts.splice(index, 0, g)
      render()
      fail(e)
    }
  }

  // Añadir optimista: aparece al instante; el foco se queda en el campo.
  // Si lo escrito lleva un enlace, la función wl-link lee nombre y precio de
  // la tienda. Pegar varias líneas añade un regalo por línea.
  const add = document.getElementById('add')
  const input = add.elements.name
  const syncKbd = () => add.classList.toggle('has-text', !!input.value.trim())
  input.addEventListener('input', syncKbd)

  const LINK = /https?:\/\/\S+/i
  let queue = Promise.resolve()

  function addOne(text) {
    const link = text.match(LINK)?.[0]
    const temp = {
      id: `tmp-${crypto.randomUUID()}`,
      name: link ? hostOf(link) || 'Enlace' : text.slice(0, 120),
      note: link ? 'Leyendo la tienda…' : '',
      url: '',
      price: '',
      pending: true,
    }
    data.gifts.push(temp)
    render()
    // En cola: se guardan en orden aunque se peguen muchos a la vez.
    const job = queue.then(async () => {
      try {
        const saved = link
          ? await api.addFromInput(token, text)
          : await api.ownerSaveGift(token, { name: temp.name, note: '', url: '', price: '' })
        view.adopt(temp.id, saved.id)
        Object.assign(temp, saved, { pending: false })
        render()
        return true
      } catch (e) {
        await view.remove(temp.id)
        data.gifts = data.gifts.filter((x) => x !== temp)
        render()
        throw e
      }
    })
    queue = job.catch(() => {})
    return job
  }

  add.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const text = input.value.trim()
    if (!text) {
      add.classList.add('shake')
      setTimeout(() => add.classList.remove('shake'), 300)
      return input.focus()
    }
    input.value = ''
    syncKbd()
    input.focus()
    try {
      await addOne(text)
      if (LINK.test(text)) toast('Añadido')
    } catch (e) {
      if (!input.value) {
        input.value = text
        syncKbd()
      }
      fail(e)
    }
  })

  // Pegar: varias líneas → varios regalos; un enlace en el campo vacío → se
  // añade solo, sin pulsar nada más.
  input.addEventListener('paste', async (e) => {
    const text = e.clipboardData?.getData('text') ?? ''
    const lines = text.split(/\r?\n/).map((l) => l.trim().replace(/^([-*•·]|\d+[.)])\s+/, '')).filter(Boolean)
    const single = lines.length === 1 && !input.value.trim() && LINK.test(lines[0])
    if (lines.length < 2 && !single) return
    e.preventDefault()
    const batch = lines.slice(0, 30)
    const results = await Promise.allSettled(batch.map(addOne))
    const ok = results.filter((r) => r.status === 'fulfilled').length
    const failed = results.find((r) => r.status === 'rejected')
    if (failed) {
      const left = batch.filter((_, i) => results[i].status === 'rejected')
      if (left.length === 1 && !input.value) {
        input.value = left[0]
        syncKbd()
      }
      fail(failed.reason)
      if (ok) toast(`Añadidos ${ok}; ${left.length} no se pudieron añadir`, { error: true })
    } else {
      toast(ok === 1 ? 'Añadido' : `Añadidos ${ok} regalos`)
    }
    if (lines.length > 30) toast('Solo se añaden 30 de golpe', { error: true })
  })

  const title = document.getElementById('title')
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') title.blur()
    if (e.key === 'Escape') {
      title.value = data.title
      title.blur()
    }
  })
  title.addEventListener('change', async () => {
    const previous = data.title
    const next = title.value.trim() || 'Mi lista de Navidad'
    if (next === previous) return (title.value = previous)
    data.title = next
    title.value = next
    try {
      await api.ownerRename(token, next)
      toast('Nombre guardado')
    } catch (e) {
      data.title = previous
      title.value = previous
      fail(e)
    }
  })

  document.getElementById('share').onclick = () => copy(shareUrl(data.shareToken), 'Enlace para la familia copiado')
  document.getElementById('copy-edit').onclick = () => copy(editUrl(token), 'Enlace de admin copiado. No lo compartas.')
  render()
  if (finePointer) input.focus()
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

  skeleton()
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
    ${listHead()}
    <ol class="list" id="list" aria-label="Regalos"></ol>
  `)

  const view = listView(document.getElementById('list'), (g, i) => row(g, i, 'family'), 'Aún no hay regalos.')
  const render = () => {
    view.render(data.gifts)
    document.querySelector('.list-head')?.classList.toggle('hidden', !data.gifts.length)
  }
  const reload = async () => {
    try {
      data = await api.familyGet(share)
    } catch (e) {
      fail(e)
    }
    render()
  }

  document.getElementById('list').addEventListener('click', async (e) => {
    const claimBtn = e.target.closest('[data-claim]')
    if (claimBtn) return claimGift(data.gifts.find((g) => g.id === claimBtn.dataset.claim))

    const undo = e.target.closest('[data-unclaim]')
    if (undo) {
      const id = undo.dataset.unclaim
      await busy(undo, async () => {
        try {
          await api.unclaim(share, id, claimKeys()[id])
          const keys = claimKeys()
          delete keys[id]
          store.set('wl:claims', keys)
          toast('Reserva quitada')
        } catch (err) {
          fail(err)
        }
      })
      await reload()
      view.focus(`[data-claim="${CSS.escape(id)}"]`)
    }
  })

  function claimGift(g) {
    if (!g) return
    let done = false
    openDialog({
      label: `Reservar ${g.name}`,
      html: `<h2>${esc(g.name)}</h2>
        <label class="field"><span>Tu nombre</span>
          <input name="name" required maxlength="40" value="${esc(store.get('wl:name', ''))}" autocomplete="given-name" aria-describedby="claim-hint" /></label>
        <p class="hint" id="claim-hint">Lo verá el resto de la familia, para no repetir.</p>
        <div class="dlg-actions">
          <span class="spacer"></span>
          <button class="btn ghost" type="button" data-close>Cancelar</button>
          <button class="btn" type="submit">Reservar</button>
        </div>`,
      async onSubmit({ name }) {
        try {
          const key = await api.claim(share, g.id, name)
          store.set('wl:name', name.trim())
          store.set('wl:claims', { ...claimKeys(), [g.id]: key })
          toast('Reservado')
        } catch (e) {
          if (e.code !== 'already_claimed') throw e
          fail(e)
        }
        done = true
        await reload()
      },
      onClosed() {
        view.focus(done ? `[data-unclaim="${CSS.escape(g.id)}"]` : `[data-claim="${CSS.escape(g.id)}"]`)
      },
    })
  }

  render()
}

/* ---------- inicio ---------- */

async function home() {
  const own = myList()
  if (own) return location.replace(`#/e/${own.ownerToken}`)
  if (isDemo) {
    const r = await api.createList('Mi lista de Navidad', '')
    store.set('wl:list', r)
    return location.replace(`#/e/${r.ownerToken}`)
  }
  message('Lista privada', 'Abre el enlace que te han enviado.')
}

/* ---------- router ---------- */

function route() {
  const [, kind, token] = (location.hash.slice(1) || '/').split('/')
  document.querySelectorAll('dialog[open]').forEach((d) => d.close())
  window.scrollTo(0, 0)
  if (kind === 'e' && token) ownerView(token)
  else if (kind === 'l' && token) familyView(token)
  else home()
}

addEventListener('hashchange', route)
route()
