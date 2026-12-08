// wl-link · añade un regalo a partir de un enlace o un texto compartido.
//
// POST { token, input, reply?: 'text' | 'json', preview?: boolean }
//   token   enlace de admin (owner_token de 64 hex)
//   input   lo que se comparte: un enlace, o texto con un enlace dentro
//   reply   'text' devuelve una frase corta (para el atajo de iPhone)
//   preview no guarda; solo devuelve lo que se leería
//
// Lee el nombre y el precio de la página (JSON-LD de producto, etiquetas
// Open Graph y similares) y guarda con wl_owner_save_gift, que ya comprueba el
// token. Muchas tiendas bloquean a los servidores; entonces el nombre sale del
// texto compartido, de la propia dirección («/zapatillas-running-…») o, como
// último recurso, del nombre de la tienda.
//
// Se despliega con verify_jwt = false: la autenticación es el propio token.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
}

const MESSAGES: Record<string, string> = {
  not_found: 'El enlace de admin no es válido.',
  invalid: 'No hay nada que añadir.',
  too_many: 'La lista ya tiene 100 regalos.',
  network: 'No se pudo guardar. Prueba otra vez.',
}

type Meta = { name: string; price: string; url: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return reply(false, 405, { error: 'invalid' })

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return reply(false, 400, { error: 'invalid' })
  }
  const asText = body.reply === 'text'
  const token = String(body.token ?? '')
  const input = String(body.input ?? '').slice(0, 4000)

  if (!/^[0-9a-f]{64}$/.test(token)) return fail(asText, 401, 'not_found')

  const found = extractUrl(input)
  const leftover = cleanShared(found ? input.replace(found.raw, ' ') : input)
  let meta: Meta = { name: '', price: '', url: found ? tidyUrl(found.url) : '' }
  let slug = ''
  if (found) {
    const trail = { url: found.url }
    try {
      meta = { ...meta, ...(await readMeta(found.url, trail)) }
    } catch {
      // La tienda no deja leer: al menos guardamos la dirección final
      // (los enlaces cortos tipo amzn.eu ya se han resuelto).
      meta.url = tidyUrl(trail.url)
    }
    slug = nameFromUrl(trail.url) || nameFromUrl(found.url)
  }
  // Orden: datos de la página > texto compartido > dirección > tienda
  const name = clip(meta.name || leftover || slug || (meta.url ? hostName(meta.url) : ''), 120)
  if (!name) return fail(asText, 400, 'invalid')

  if (body.preview === true) {
    const ok = await rpc('wl_owner_get', { p_owner_token: token })
    if (!ok.ok) return fail(asText, ok.status, ok.code)
    return reply(asText, 200, { name, price: meta.price, url: meta.url }, `${name}${meta.price ? ` · ${meta.price}` : ''}`)
  }

  const saved = await rpc('wl_owner_save_gift', {
    p_owner_token: token,
    p_id: null,
    p_name: name,
    p_note: '',
    p_url: clip(meta.url, 1000),
    p_price: clip(meta.price, 30),
  })
  if (!saved.ok) return fail(asText, saved.status, saved.code)
  return reply(asText, 200, saved.data, `Añadido: ${name}${meta.price ? ` · ${meta.price}` : ''}`)
})

/* ---------- respuestas ---------- */

function reply(asText: boolean, status: number, data: unknown, text?: string) {
  if (asText) {
    // El atajo enseña el cuerpo tal cual; siempre 200 para que lo muestre.
    return new Response(text ?? '', { status: 200, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
}

function fail(asText: boolean, status: number, code: string) {
  return reply(asText, status, { error: code }, `No se pudo añadir. ${MESSAGES[code] ?? MESSAGES.network}`)
}

async function rpc(fn: string, args: Record<string, unknown>) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8000),
    })
    const data = await res.json().catch(() => null)
    if (res.ok) return { ok: true as const, data }
    const message = String(data?.message ?? '')
    const code = ['not_found', 'too_many', 'invalid'].find((k) => message.includes(k)) ?? 'network'
    return { ok: false as const, code, status: code === 'not_found' ? 401 : code === 'network' ? 502 : 400 }
  } catch {
    return { ok: false as const, code: 'network', status: 502 }
  }
}

/* ---------- enlace ---------- */

function extractUrl(text: string) {
  const m = text.match(/https?:\/\/[^\s<>"']+/i) ?? text.match(/\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s<>"']*/i)
  if (!m) return null
  const raw = m[0].replace(/[),.;!?»]+$/, '')
  try {
    const url = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`)
    return isPublicHttp(url) ? { raw, url } : null
  } catch {
    return null
  }
}

// Solo webs públicas: nada de localhost, IP sueltas ni nombres internos.
function isPublicHttp(u: URL) {
  if (!['http:', 'https:'].includes(u.protocol)) return false
  const h = u.hostname.toLowerCase()
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false
  if (/^\d+(\.\d+){3}$/.test(h) || h.startsWith('[') || h.includes(':')) return false
  return true
}

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref|ref_|_encoding|psc|pd_rd_|pf_rd_|content-id|qid|sr|keywords|crid|sprefix|dib|dib_tag|sp_csd|spm|scm|igsh|si)/i

function tidyUrl(u: URL) {
  const url = new URL(u.href)
  const asin = url.hostname.includes('amazon.') && url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i)
  if (asin) return `https://${url.hostname}/dp/${asin[1].toUpperCase()}`
  for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k)
  url.hash = ''
  return url.href
}

// «/es/p/zapatillas-running-hombre-kalenji/_/R-p-308245» → «Zapatillas running hombre kalenji»
function nameFromUrl(u: URL) {
  const isId = (w: string) => /^[a-z]{0,2}-?\d{5,}$/i.test(w) || (/^[a-z0-9]{10}$/i.test(w) && /\d/.test(w) && /[a-z]/i.test(w) && w === w.toUpperCase())
  let best = ''
  for (let seg of u.pathname.split('/')) {
    try {
      seg = decodeURIComponent(seg)
    } catch {}
    seg = seg.replace(/\.(html?|php|aspx?)$/i, '')
    const words = seg.split(/[-_+]+/).filter(Boolean)
    while (words.length && isId(words[words.length - 1])) words.pop()
    const letters = words.filter((w) => /[a-záéíóúñü]{2,}/i.test(w))
    if (words.length >= 2 && letters.length >= 2 && words.join(' ').length > best.length) best = words.join(' ')
  }
  if (!best) return ''
  return clip(best.charAt(0).toUpperCase() + best.slice(1), 120)
}

const hostName = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/* ---------- leer la página ---------- */

async function fetchHtml(start: URL, trail: { url: URL }) {
  let url = start
  // Redirecciones a mano para comprobar cada salto.
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.7',
      },
    })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel()
      const next = new URL(res.headers.get('location')!, url)
      if (!isPublicHttp(next)) throw new Error('blocked')
      url = next
      trail.url = next
      continue
    }
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) {
      await res.body?.cancel()
      throw new Error(`status ${res.status}`)
    }
    // Como mucho 1,5 MB: los datos de producto van arriba.
    const reader = res.body!.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (size < 1_500_000) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
    await reader.cancel().catch(() => {})
    const html = new TextDecoder().decode(concat(chunks))
    return { html, finalUrl: url }
  }
  throw new Error('too many redirects')
}

function concat(chunks: Uint8Array[]) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let i = 0
  for (const c of chunks) {
    out.set(c, i)
    i += c.length
  }
  return out
}

async function readMeta(url: URL, trail: { url: URL }): Promise<Partial<Meta>> {
  const { html, finalUrl } = await fetchHtml(url, trail)
  const metas = readMetaTags(html)
  const product = readJsonLdProduct(html)
  const site = metas['og:site_name'] ?? ''

  let name =
    product?.name ??
    textOf(html.match(/id=["']productTitle["'][^>]*>([\s\S]*?)<\//i)?.[1]) ??
    metas['og:title'] ??
    metas['twitter:title'] ??
    textOf(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]) ??
    ''
  name = cleanTitle(name, site)
  if (/robot|captcha|access denied|just a moment|attention required/i.test(name)) name = ''

  const amount =
    product?.price ??
    metas['product:price:amount'] ??
    metas['og:price:amount'] ??
    metas['twitter:data1']?.match(/[\d.,]+/)?.[0] ??
    amazonPrice(html) ??
    ''
  const currency = product?.currency ?? metas['product:price:currency'] ?? metas['og:price:currency'] ?? ''

  return {
    name,
    price: formatPrice(amount, currency),
    url: tidyUrl(finalUrl),
  }
}

// Amazon no publica el precio en etiquetas: primero el dato interno, luego el
// bloque del precio principal y, solo si no hay, el primer precio de la página.
function amazonPrice(html: string) {
  const amount = html.match(/"priceAmount"\s*:\s*([\d.]+)/)?.[1]
  if (amount) return amount
  const core = html.search(/id=["'](corePriceDisplay_desktop_feature_div|corePrice_feature_div|apex_desktop)["']/)
  const scope = core >= 0 ? html.slice(core, core + 30000) : html
  return textOf(scope.match(/class=["']a-offscreen["'][^>]*>([^<]+)</i)?.[1])
}

function readMetaTags(html: string) {
  const out: Record<string, string> = {}
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop')
    const content = attr(tag, 'content')
    if (key && content && !(key.toLowerCase() in out)) out[key.toLowerCase()] = decode(content).trim()
  }
  return out
}

function attr(tag: string, name: string) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))
  return m ? (m[2] ?? m[3]) : undefined
}

function readJsonLdProduct(html: string) {
  const blocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  for (const [, raw] of blocks) {
    let data: unknown
    try {
      data = JSON.parse(raw.trim())
    } catch {
      continue
    }
    const product = findProduct(data, 0)
    if (product) {
      const offers = [product.offers].flat().filter(Boolean) as Record<string, unknown>[]
      const offer = offers[0] ?? {}
      const price = offer.price ?? offer.lowPrice ?? (offer.priceSpecification as Record<string, unknown>)?.price
      return {
        name: typeof product.name === 'string' ? decode(product.name) : undefined,
        price: price != null ? String(price) : undefined,
        currency: typeof offer.priceCurrency === 'string' ? offer.priceCurrency : undefined,
      }
    }
  }
  return null
}

function findProduct(node: unknown, depth: number): Record<string, unknown> | null {
  if (!node || typeof node !== 'object' || depth > 6) return null
  if (Array.isArray(node)) {
    for (const n of node) {
      const p = findProduct(n, depth + 1)
      if (p) return p
    }
    return null
  }
  const obj = node as Record<string, unknown>
  const type = [obj['@type']].flat().map(String)
  if (type.some((t) => t === 'Product' || t === 'ProductGroup')) return obj
  for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) {
    const p = findProduct(obj[key], depth + 1)
    if (p) return p
  }
  return null
}

/* ---------- limpieza ---------- */

function decode(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m) =>
      ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ', '&#39;': "'" })[m]!,
    )
}

function textOf(s?: string) {
  if (!s) return undefined
  const t = decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  return t || undefined
}

function cleanTitle(title: string, site: string) {
  let t = decode(title).replace(/\s+/g, ' ').trim()
  t = t.replace(/^amazon\.[a-z.]+\s*:\s*/i, '').replace(/\s*:\s*amazon\.[a-z.]+.*$/i, '')
  if (site) {
    const s = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    t = t.replace(new RegExp(`\\s*[|–—:-]\\s*${s}\\s*$`, 'i'), '').replace(new RegExp(`^${s}\\s*[|–—:-]\\s*`, 'i'), '')
  }
  const parts = t.split(' | ')
  if (parts.length > 1 && parts[0].length >= 4) t = parts[0]
  return clip(t, 120)
}

// Quita frases típicas de «compartir» y deja el resto como nombre.
function cleanShared(text: string) {
  return clip(
    text
      .replace(/\s+/g, ' ')
      .replace(/^(echa un vistazo a( este producto)?|mira (esto|este producto)|check (this|out this)( product)?|look at this)[^:]*:?/i, '')
      .replace(/\b(en|on) amazon(\.[a-z.]+)?\b/i, '')
      .replace(/^[\s"'“”«»:,.–—-]+|[\s"'“”«»:,.–—-]+$/g, ''),
    120,
  )
}

function formatPrice(amount: string, currency: string) {
  const raw = String(amount ?? '').trim()
  if (!raw) return ''
  let s = raw.replace(/[^\d.,]/g, '')
  if (!s) return clip(raw, 30)
  // 1.299,99 · 1,299.99 · 349,00 · 349.00
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.')
  else if (lastComma === -1 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  else s = s.replace(/,/g, '')
  const n = Number(s)
  if (!Number.isFinite(n) || n <= 0) return ''
  const symbol = raw.match(/[€$£]/)?.[0]
  const code = (currency || (symbol === '$' ? 'USD' : symbol === '£' ? 'GBP' : 'EUR')).toUpperCase()
  try {
    return new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: n % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${n} ${code}`
  }
}

function clip(s: string, max: number) {
  s = (s ?? '').trim()
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}
