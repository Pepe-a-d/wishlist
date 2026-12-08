// Capa de datos. Con VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY habla con
// Supabase (funciones de supabase/schema.sql). Sin ellas usa un "modo demo" que
// guarda todo en localStorage, con la misma interfaz, para probar en local.

const URL_ = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isDemo = !(URL_ && KEY)

export class ApiError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

const KNOWN = ['not_found', 'already_claimed', 'too_many', 'invalid']

/* ---------- Supabase ---------- */

let clientPromise
function client() {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_, KEY, { auth: { persistSession: false } }),
  )
  return clientPromise
}

const TIMEOUT_MS = 12000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Llamada con tiempo límite. `retries` solo para operaciones que se pueden
// repetir sin efectos dobles (lecturas, borrados, renombrar).
async function rpc(fn, args, { retries = 0 } = {}) {
  const sb = await client()
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
    try {
      if (!navigator.onLine) throw new ApiError('offline')
      const { data, error } = await sb.rpc(fn, args).abortSignal(ctrl.signal)
      if (error) {
        const code = KNOWN.find((k) => error.message?.includes(k))
        throw new ApiError(code ?? 'network')
      }
      return data
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('network')
      const transient = err.code === 'network' || err.code === 'offline'
      if (!transient || attempt >= retries) throw err
      await sleep(500 * 2 ** attempt)
    } finally {
      clearTimeout(timer)
    }
  }
}

// Añadir desde un enlace: la función wl-link lee nombre y precio de la tienda
// y guarda el regalo. No se reintenta (crearía el regalo dos veces).
async function addLink(token, input) {
  if (!navigator.onLine) throw new ApiError('offline')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 25000)
  try {
    const res = await fetch(`${URL_}/functions/v1/wl-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: KEY },
      body: JSON.stringify({ token, input }),
      signal: ctrl.signal,
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.id) throw new ApiError(KNOWN.includes(data?.error) ? data.error : 'network')
    return data
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError('network')
  } finally {
    clearTimeout(timer)
  }
}

const remote = {
  addFromInput: addLink,
  async createList(title, ownerName) {
    const r = await rpc('wl_create_list', { p_title: title, p_owner_name: ownerName })
    return { ownerToken: r.owner_token, shareToken: r.share_token }
  },
  async ownerGet(token) {
    const r = await rpc('wl_owner_get', { p_owner_token: token }, { retries: 2 })
    return { title: r.title, ownerName: r.owner_name, shareToken: r.share_token, gifts: r.gifts }
  },
  ownerSaveGift(token, g) {
    return rpc('wl_owner_save_gift', {
      p_owner_token: token,
      p_id: g.id ?? null,
      p_name: g.name,
      p_note: g.note,
      p_url: g.url,
      p_price: g.price,
    })
  },
  ownerDeleteGift(token, id) {
    return rpc('wl_owner_delete_gift', { p_owner_token: token, p_id: id }, { retries: 1 })
  },
  ownerRename(token, title) {
    return rpc('wl_owner_rename', { p_owner_token: token, p_title: title }, { retries: 1 })
  },
  async familyGet(share) {
    const r = await rpc('wl_family_get', { p_share_token: share }, { retries: 2 })
    return {
      title: r.title,
      ownerName: r.owner_name,
      gifts: r.gifts.map((g) => ({ ...g, claimerName: g.claimer_name })),
    }
  },
  claim(share, id, name) {
    return rpc('wl_family_claim', { p_share_token: share, p_gift_id: id, p_name: name })
  },
  unclaim(share, id, key) {
    return rpc('wl_family_unclaim', { p_share_token: share, p_gift_id: id, p_claim_key: key }, { retries: 1 })
  },
}

/* ---------- Modo demo (localStorage) ---------- */

const DB_KEY = 'wl:demo-db'
const token = (n = 2) => Array.from({ length: n }, () => crypto.randomUUID().replaceAll('-', '')).join('')
const load = () => JSON.parse(localStorage.getItem(DB_KEY) || '{"lists":[],"gifts":[],"claims":[]}')
const save = (db) => localStorage.setItem(DB_KEY, JSON.stringify(db))
const wait = () => new Promise((r) => setTimeout(r, 120)) // simula la red

function ownerList(db, t) {
  const l = db.lists.find((x) => x.owner_token === t)
  if (!l) throw new ApiError('not_found')
  return l
}
function shareList(db, s) {
  const l = db.lists.find((x) => x.share_token === s)
  if (!l) throw new ApiError('not_found')
  return l
}
const pick = ({ id, name, note, url, price }) => ({ id, name, note, url, price })

// Versión demo de wl-link: sin leer la tienda, el nombre sale de la dirección.
function guessFromInput(input) {
  const m = input.match(/https?:\/\/[^\s<>"']+/i)
  if (!m) return { name: input.trim(), url: '' }
  const url = m[0].replace(/[),.;!?]+$/, '')
  let name = input.replace(m[0], ' ').replace(/\s+/g, ' ').trim()
  try {
    const u = new URL(url)
    const slug = u.pathname
      .split('/')
      .filter((p) => /[a-z]{3,}-[a-z]/i.test(p))
      .pop()
    const words = slug?.replace(/\.[a-z]+$/i, '').split(/[-_]+/).filter((w) => !/\d{3,}/.test(w))
    name ||= words?.length ? words.join(' ') : u.hostname.replace(/^www\./, '')
  } catch {
    name ||= url
  }
  return { name: name.charAt(0).toUpperCase() + name.slice(1), url }
}

const local = {
  async addFromInput(t, input) {
    const { name, url } = guessFromInput(input)
    return this.ownerSaveGift(t, { name: name.slice(0, 120), note: '', url, price: '' })
  },
  async createList(title, ownerName) {
    await wait()
    const db = load()
    const l = {
      id: crypto.randomUUID(),
      title: title.trim() || 'Mi lista de Navidad',
      owner_name: ownerName.trim(),
      owner_token: token(2),
      share_token: token(1),
    }
    db.lists.push(l)
    save(db)
    return { ownerToken: l.owner_token, shareToken: l.share_token }
  },
  async ownerGet(t) {
    await wait()
    const db = load()
    const l = ownerList(db, t)
    return {
      title: l.title,
      ownerName: l.owner_name,
      shareToken: l.share_token,
      gifts: db.gifts.filter((g) => g.list_id === l.id).map(pick),
    }
  },
  async ownerSaveGift(t, g) {
    await wait()
    const db = load()
    const l = ownerList(db, t)
    if (!g.name?.trim()) throw new ApiError('invalid')
    const data = { name: g.name.trim(), note: g.note.trim(), url: g.url.trim(), price: g.price.trim() }
    let row
    if (g.id) {
      row = db.gifts.find((x) => x.id === g.id && x.list_id === l.id)
      if (!row) throw new ApiError('not_found')
      Object.assign(row, data)
    } else {
      row = { id: crypto.randomUUID(), list_id: l.id, ...data }
      db.gifts.push(row)
    }
    save(db)
    return pick(row)
  },
  async ownerDeleteGift(t, id) {
    await wait()
    const db = load()
    const l = ownerList(db, t)
    db.gifts = db.gifts.filter((g) => !(g.id === id && g.list_id === l.id))
    db.claims = db.claims.filter((c) => db.gifts.some((g) => g.id === c.gift_id))
    save(db)
  },
  async ownerRename(t, title) {
    await wait()
    const db = load()
    ownerList(db, t).title = title.trim() || 'Mi lista de Navidad'
    save(db)
  },
  async familyGet(s) {
    await wait()
    const db = load()
    const l = shareList(db, s)
    return {
      title: l.title,
      ownerName: l.owner_name,
      gifts: db.gifts
        .filter((g) => g.list_id === l.id)
        .map((g) => {
          const c = db.claims.find((x) => x.gift_id === g.id)
          return { ...pick(g), claimed: !!c, claimerName: c?.claimer_name ?? null }
        }),
    }
  },
  async claim(s, id, name) {
    await wait()
    const db = load()
    const l = shareList(db, s)
    if (!db.gifts.some((g) => g.id === id && g.list_id === l.id)) throw new ApiError('not_found')
    if (db.claims.some((c) => c.gift_id === id)) throw new ApiError('already_claimed')
    const key = token(1)
    db.claims.push({ gift_id: id, claimer_name: name.trim(), claim_key: key })
    save(db)
    return key
  },
  async unclaim(s, id, key) {
    await wait()
    const db = load()
    shareList(db, s)
    db.claims = db.claims.filter((c) => !(c.gift_id === id && c.claim_key === key))
    save(db)
  },
}

export const api = isDemo ? local : remote
