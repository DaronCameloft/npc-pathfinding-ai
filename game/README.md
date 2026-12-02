# Lima Nocturna · Miraflores

Mundo abierto original ambientado en Miraflores (Lima), proyecto personal no comercial. Three.js (WebGPU), Rapier y el motor `npc_nav` del repositorio para las rutas de los NPC y el GPS.

## Desarrollo

```powershell
# 1. Motor (desde engine/)
.\.venv\Scripts\uvicorn npc_nav.api.main:app --port 8000
# 2. Juego (desde game/)
npm install
npx vite --port 5180
```

En desarrollo el juego habla con el motor por el proxy `/engine` de Vite (ver `vite.config.ts`).

## Producción (Vercel + Render)

- Proyecto de Vercel propio con *Root Directory* `game`; `vercel.json` define el build (`npm run build` → `dist`), la caché de assets y las reescrituras.
- Variable de entorno en Vercel: `VITE_API_URL=https://npc-nav-api.onrender.com`.
- En Render, el servicio `npc-nav-api` debe incluir el dominio del juego en `CORS_ORIGINS` (separado por comas del dominio del dashboard).
- Al arrancar, el cliente sube sus rejillas (`public/nav/*.map`) al motor si no las tiene y verifica 10 casos con A*.

## Datos

`npm run osm` (extracto OSM), `npm run city` (manzanas GLB e índice), `npm run navgrid` (rejillas peatonal y vial). Créditos completos en el menú *Créditos* del juego y en `public/models/vehicles/CREDITOS.txt`.
