import { defineConfig, loadEnv } from 'vite'

/**
 * The pathfinding engine is reached through a same-origin proxy (/engine) so CORS never blocks it.
 * Dev picks the first engine that answers: ENGINE_URL, VITE_API_URL (.env*), localhost:8000,
 * and finally the deployed API.
 */
const alive = (url: string) => fetch(url.replace(/\/$/, '') + '/health', { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false)

export default defineConfig(async ({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  let target = ''
  if (command === 'serve') {
    for (const url of [process.env.ENGINE_URL, env.VITE_API_URL, 'http://localhost:8000'].filter(Boolean) as string[]) {
      if (await alive(url)) { target = url; break }
    }
    target ||= 'https://npc-nav-api.onrender.com'
    console.info('[lima-nocturna] motor de pathfinding:', target)
  }
  return {
    build: { target: 'es2022' },
    server: target ? { proxy: { '/engine': { target, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/engine/, '') } } } : {},
  }
})
