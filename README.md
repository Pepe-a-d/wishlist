# Wish-list de Navidad

Web para hacer tu lista de regalos y compartirla con la familia. Tú añades los
deseos; tu familia los ve con un enlace y marca «Lo regalo yo» para no repetir.
Tú no ves quién regala qué.

- **Vite**, JavaScript sin framework.
- **Supabase** como backend (gratis). Sin cuentas de usuario: cada lista tiene un
  enlace de edición secreto y otro enlace para la familia.
- Sin Supabase configurado funciona en **modo demo** (todo en el navegador).

## Probar en local

```bash
npm install
npm run dev
```

Abre http://localhost:5188. Sin `.env` está en modo demo.

- **Dueño:** crea una lista, añade, edita y borra deseos.
- **Familia:** pulsa «Copiar enlace» y ábrelo. Como el navegador sabe que la
  lista es tuya, avisa de spoilers; pulsa «Entrar igualmente». Para verlo como
  lo vería tu familia, abre el enlace en una ventana privada.

## Conectar Supabase

1. Crea una cuenta en https://supabase.com y un proyecto nuevo (plan Free).
2. En el proyecto: **SQL Editor → New query**, pega todo
   `supabase/schema.sql` y pulsa **Run**.
3. En **Project Settings → API Keys** copia la *Project URL* y la
   *publishable key* (`sb_publishable_…`; si tu proyecto es antiguo, la `anon`).
4. Copia `.env.example` a `.env` y pega los dos valores. Reinicia `npm run dev`:
   el aviso de modo demo desaparece.

La publishable key es pública por diseño. La seguridad está en el SQL: las
tablas no se pueden leer directamente y todo pasa por funciones que comprueban
el enlace. No uses nunca la `secret`/`service_role` key aquí.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub y sube este proyecto a la rama `main`.
2. En el repo: **Settings → Pages → Source: GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: crea
   `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`.
4. Cada push a `main` publica la web (`.github/workflows/deploy.yml`). La URL
   sale en la pestaña **Actions** y en **Settings → Pages**.

## Ojo

- Quien tenga tu enlace de edición puede cambiar la lista. Guárdalo: si lo
  pierdes, no hay forma de recuperarla (queda guardado en el navegador donde la
  creaste).
- Si abres tú el enlace de la familia, verás las reservas.
- Supabase pausa los proyectos gratis tras 7 días sin uso; se reactivan desde
  el panel.
