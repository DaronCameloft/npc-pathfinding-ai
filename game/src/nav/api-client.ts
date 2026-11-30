import type { Cell } from '../world/geography'
import { FOOT, ROAD, type Grid } from './navgrid'
import { RequestQueue, wait } from './request-queue'

// Dev goes through the Vite proxy (vite.config.ts); production talks to the deployed API.
export const base = (import.meta.env.DEV ? '/engine' : import.meta.env.VITE_API_URL || 'https://npc-nav-api.onrender.com').replace(/\/$/, '')
export const queue = new RequestQueue()
export const algorithms: Record<string,string> = { bfs:'BFS', dijkstra:'Dijkstra', voraz:'Voraz', astar:'A*', dstar_lite:'D* Lite' }
export type Stats = { nodos_expandidos: number; tiempo_ms: number }
export type Plan = { algoritmo: string; costo: number|null; ruta: Cell[]; metricas: Stats }
export type Run = Plan & { traza: { tipo:'expandido'|'frontera'; posicion: Cell }[] }
export type Session = { id: string; destino: Cell; posicion: Cell; ruta_restante: Cell[]; nuevas: Plan[]; llegado: boolean }
type Verification = { correctos: number; total: number }
export class EngineError extends Error { constructor(readonly status: number, message: string) { super(message) } }

async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', priority = 2): Promise<T> {
  return queue.run(async () => {
    const response = await fetch(base+path, { method, signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : { headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) }) })
    if (!response.ok) {
      const info = await response.json().catch(() => ({}))
      throw new EngineError(response.status, typeof info.detail === 'string' ? info.detail : 'Motor HTTP ' + response.status)
    }
    return response.status === 204 ? undefined : await response.json()
  }, priority)
}
async function read<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i=0;;i++) {
    try { return await operation() }
    catch (err) {
      if (i+1 === attempts || (err instanceof EngineError && err.status < 500 && err.status !== 429)) throw err
      await wait(550 * 2 ** i)
    }
  }
}

export const api = {
  async wake() { await read(() => request('/health'), 6) },
  route(mapa: string, inicio: Cell, destino: Cell, bloqueadas: Cell[] = [], priority = 2) {
    return read(() => request<Run>('/buscar',{mapa,inicio,destino,bloqueadas,algoritmo:'astar'},'POST',priority))
  },
  compare(mapa: string,inicio: Cell,destino: Cell, bloqueadas: Cell[] = []) {
    return read(() => request<Run[]>('/comparar',{mapa,inicio,destino,bloqueadas,traza:true}))
  },
  open(inicio: Cell, destino: Cell, bloqueadas: Cell[]) {
    return request<Session>('/sesiones',{mapa:ROAD,inicio,destino,bloqueadas,algoritmos:['dstar_lite','astar']})
  },
  advance(id: string,pasos: number) { return request<Session>('/sesiones/'+id+'/avanzar',{pasos}) },
  block(id: string,bloquear: Cell[],liberar: Cell[]) { return request<Session>('/sesiones/'+id+'/obstaculos',{bloquear,liberar}) },
  state(id: string) { return request<Session>('/sesiones/'+id) },
  close(id: string) { return request<void>('/sesiones/'+id,undefined,'DELETE') },
  cats(puntos: Cell[]) {
    return read(() => request<{ arbol:{ruta:Cell[]}[]; costo_arbol:number; componentes:number }>('/patrullaje',{mapa:FOOT,puntos}))
  },
  flow(zona: number[],bloqueadas: Cell[]) {
    return read(() => request<{ flujo_maximo:number; corte:Cell[]; caminos:Cell[][] }>('/pasillo',{mapa:ROAD,zona,direccion:'vertical',bloqueadas}))
  },
  loot(capacidad:number,objetos:{nombre:string;peso:number;valor:number}[]) {
    return read(() => request<{optima:{elegidos:number[];valor:number;peso:number}}>('/botin',{capacidad,objetos}))
  }
}

// Importing a city is expensive. After an ambiguous upload timeout, poll for
// completion rather than queueing duplicate Dijkstra batches on the free host.
export async function register(grid: Grid, status:(s:string)=>void, retry = true): Promise<Verification> {
  try {
    const result = await request<{comprobacion:Verification}>('/mapas',{nombre:grid.name,mapa:grid.text,escenarios:null})
    return result.comprobacion
  } catch (error) {
    if (error instanceof EngineError && error.status !== 409 && error.status < 500) throw error
    if (!(error instanceof EngineError && error.status === 409)) {
      status('El motor prepara los escenarios de '+grid.name.replace('miraflores_','')+'…')
      let found = false
      for (let i=0; i<90; i++) {
        await wait(Math.min(1000+i*500,5000))
        const maps = await request<{nombre:string}[]>('/mapas').catch(() => [])
        if (maps.some(m=>m.nombre === grid.name)) { found=true; break }
      }
      if (!found) throw Error('El motor aún no ha confirmado la importación. Puedes reintentar.')
    }
  }
  const stored = await read(() => request<{filas:string[]}>('/mapas/'+grid.name))
  if (stored.filas.length !== grid.rows.length || stored.filas.some((row,i)=>row!==grid.rows[i])) {
    // The city was rebuilt since the last import: replace the stored grid once and re-import it.
    if (!retry) throw Error('La rejilla del servidor difiere de la ciudad.')
    status('Actualizando el mapa '+grid.name.replace('miraflores_','')+' en el motor…')
    await request<void>('/mapas/'+grid.name, undefined, 'DELETE')
    return register(grid, status, false)
  }
  const cases = await read(() => request<{escenarios:{indice:number;optimo:number}[]}>('/mapas/'+grid.name+'/escenarios?limite=20'))
  const sample = cases.escenarios.filter((_,i)=>i%2===0).slice(0,10)
  let correctos = 0
  for (const {indice,optimo} of sample) {
    const run = await read(() => request<Run>('/buscar',{mapa:grid.name,caso:indice,algoritmo:'astar'}))
    if (run.costo !== null && Math.abs(run.costo-optimo)<1e-5) correctos++
  }
  return {correctos,total:sample.length}
}
