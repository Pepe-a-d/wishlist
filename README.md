# Wish-list de Navidad

Mi lista de regalos para compartir con la familia. Una sola lista: yo la edito
con mi enlace de admin; la familia la ve con su enlace y marca «Lo regalo yo»
para no repetir. Yo no veo quién regala qué.

- **Vite**, JavaScript sin framework.
- **Supabase** como backend (gratis). Sin cuentas de usuario: la lista tiene un
  enlace de admin secreto (`#/e/<owner_token>`) y otro para la familia
  (`#/l/<share_token>`). Desde la web no se pueden crear listas nuevas.
- Sin Supabase configurado funciona en **modo demo** (todo en el navegador).

## Probar en local

```bash
npm install
npm run dev
```

Abre http://localhost:5188. Sin `.env` está en modo demo y crea una lista de
prueba en el navegador. Con `.env` usa la lista real de Supabase: no la ensucies
con pruebas.

- **Admin:** escribe un regalo y pulsa Enter; «Editar» para nota, enlace,
  precio o borrar. Pegar un enlace de una tienda lo añade solo, con nombre y
  precio; pegar varias líneas añade un regalo por línea.
- **Familia:** «Copiar enlace para la familia» y ábrelo en una ventana privada.

## Conectar Supabase

1. Crea una cuenta en https://supabase.com y un proyecto nuevo (plan Free).
2. En el proyecto: **SQL Editor → New query**, pega todo
   `supabase/schema.sql` y pulsa **Run**.
3. En **Project Settings → API Keys** copia la *Project URL* y la
   *publishable key* (`sb_publishable_…`; si tu proyecto es antiguo, la `anon`).
4. Copia `.env.example` a `.env` y pega los dos valores.
5. Crea la lista en el SQL Editor con
   `select wl_create_list('Mi lista de Navidad', '');` y abre
   `<web>/#/e/<owner_token>`.

La publishable key es pública por diseño. La seguridad está en el SQL: las
tablas no se pueden leer directamente y todo pasa por funciones que comprueban
el enlace. No uses nunca la `secret`/`service_role` key aquí.

## Añadir desde un enlace (función `wl-link`)

`supabase/functions/wl-link` lee el nombre y el precio de la página de la
tienda (JSON-LD, Open Graph, Amazon) y guarda el regalo. Si la tienda bloquea a
los servidores, el nombre sale del texto compartido o de la propia dirección.
Se despliega con `verify_jwt = false`: la autenticación es el token de admin.

```bash
supabase functions deploy wl-link --no-verify-jwt
```

## Atajo de iPhone

`python3 scripts/atajo.py <owner_token>` crea y firma
`atajo/Añadir a la lista.shortcut`. Pásalo al iPhone por AirDrop y ábrelo.
Luego, en cualquier tienda: **Compartir → Añadir a la lista**. Abierto desde la
pantalla de inicio usa lo que haya en el portapapeles.

El archivo lleva dentro el token de admin: `atajo/` no se sube a git y no se
comparte.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub y sube este proyecto a la rama `main`.
2. En el repo: **Settings → Pages → Source: GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: crea
   `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`.
4. Cada push a `main` publica la web (`.github/workflows/deploy.yml`). La URL
   sale en la pestaña **Actions** y en **Settings → Pages**.

## Ojo

- Quien tenga el enlace de admin puede cambiar la lista. Si lo pierdes, se
  recupera en Supabase: `select owner_token from lists;`.
- Si abres tú el enlace de la familia, verás las reservas.
- Supabase pausa los proyectos gratis tras 7 días sin uso; se reactivan desde
  el panel.
