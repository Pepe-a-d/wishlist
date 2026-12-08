import { defineConfig } from 'vite'

// base relativa: funciona igual en usuario.github.io/<repo>/ que en local
export default defineConfig({
  base: './',
  server: { port: 5188 },
})
