<script setup lang="ts">
/**
 * Dataset abierto: el usuario sube un .map de Moving AI (y, si lo tiene, su
 * .map.scen). El motor lo valida con las mismas reglas que el benchmark, comprueba
 * A* contra el costo de referencia y, desde ese momento, todas las vistas lo ofrecen.
 * La web no calcula nada: solo lee los archivos y dibuja una vista previa.
 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api, ErrorApi } from '../core/api'
import { motor, olvidarMapa, recargarMapas } from '../core/motor'
import type { InformeImportacion } from '../core/types'
import Icon from '../shared/Icon.vue'

const MAXIMO_BYTES = 4_000_000
const COLORES: Record<string, string> = { '.': '#ffffff', G: '#ffffff', T: '#cfd8c4', '@': '#2b2823', O: '#2b2823', S: '#c9c2a8', W: '#9cc3de' }

const router = useRouter()
const textoMapa = ref('')
const textoEscenarios = ref<string | null>(null)
const archivoMapa = ref('')
const archivoEscenarios = ref('')
const nombre = ref('')
const arrastrando = ref(false)
const enviando = ref(false)
const error = ref('')
const informe = shallowRef<InformeImportacion | null>(null)
const eliminando = ref('')
const lienzo = ref<HTMLCanvasElement | null>(null)
const entrada = ref<HTMLInputElement | null>(null)

const dimensiones = computed(() => {
  const m = /^type octile\s+height (\d+)\s+width (\d+)\s+map/m.exec(textoMapa.value)
  return m ? { alto: Number(m[1]), ancho: Number(m[2]) } : null
})
const casosEnScen = computed(() =>
  textoEscenarios.value ? textoEscenarios.value.split(/\r?\n/).filter((l) => l.trim()).length - 1 : 0,
)
const nombreValido = computed(() => /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(nombre.value))
const yaExiste = computed(() => motor.mapas.some((m) => m.nombre === nombre.value))
const listo = computed(() => !!textoMapa.value && nombreValido.value && !yaExiste.value && !enviando.value)
const importados = computed(() => motor.mapas.filter((m) => m.origen === 'importado'))
const fmt = (n: number) => n.toLocaleString('es-PE')

function leer(archivo: File): Promise<string> {
  if (archivo.size > MAXIMO_BYTES) {
    return Promise.reject(new Error(`${archivo.name} pesa ${(archivo.size / 1e6).toFixed(1)} MB; el máximo es 4 MB.`))
  }
  return archivo.text()
}

async function recibir(archivos: FileList | File[] | null | undefined) {
  if (!archivos?.length) return
  error.value = ''
  informe.value = null
  try {
    for (const archivo of Array.from(archivos)) {
      const nombreArchivo = archivo.name.toLowerCase()
      if (nombreArchivo.endsWith('.map.scen') || nombreArchivo.endsWith('.scen')) {
        textoEscenarios.value = await leer(archivo)
        archivoEscenarios.value = archivo.name
      } else if (nombreArchivo.endsWith('.map')) {
        textoMapa.value = await leer(archivo)
        archivoMapa.value = archivo.name
        nombre.value = archivo.name.replace(/\.map$/i, '').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40)
      } else {
        throw new Error(`${archivo.name}: se esperaba un archivo .map o .map.scen`)
      }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'No se pudo leer el archivo.'
  }
}

function soltar(e: DragEvent) {
  arrastrando.value = false
  void recibir(e.dataTransfer?.files)
}

function quitarEscenarios() {
  textoEscenarios.value = null
  archivoEscenarios.value = ''
}

function limpiar() {
  textoMapa.value = ''
  archivoMapa.value = ''
  nombre.value = ''
  quitarEscenarios()
  error.value = ''
}

async function subir() {
  if (!listo.value) return
  enviando.value = true
  error.value = ''
  try {
    informe.value = await api.subirMapa({ nombre: nombre.value, mapa: textoMapa.value, escenarios: textoEscenarios.value })
    await recargarMapas()
  } catch (e) {
    error.value = e instanceof ErrorApi ? e.message : 'Ocurrió un error inesperado.'
  } finally {
    enviando.value = false
  }
}

async function eliminar(clave: string) {
  eliminando.value = clave
  error.value = ''
  try {
    await api.eliminarMapa(clave)
    olvidarMapa(clave)
    if (informe.value?.nombre === clave) informe.value = null
    await recargarMapas()
  } catch (e) {
    error.value = e instanceof ErrorApi ? e.message : 'No se pudo eliminar el mapa.'
  } finally {
    eliminando.value = ''
  }
}

/** Vista previa a escala: una muestra del terreno por píxel. */
async function dibujar() {
  await nextTick()
  const c = lienzo.value
  const d = dimensiones.value
  if (!c || !d) return
  const filas = textoMapa.value.split(/\r?\n/).slice(4, 4 + d.alto)
  const escala = Math.min(1, 260 / Math.max(d.alto, d.ancho))
  const ancho = Math.max(1, Math.round(d.ancho * escala))
  const alto = Math.max(1, Math.round(d.alto * escala))
  c.width = ancho
  c.height = alto
  const ctx = c.getContext('2d')!
  const imagen = ctx.createImageData(ancho, alto)
  for (let y = 0; y < alto; y++) {
    const fila = filas[Math.min(d.alto - 1, Math.floor(y / escala))] ?? ''
    for (let x = 0; x < ancho; x++) {
      const color = COLORES[fila[Math.min(d.ancho - 1, Math.floor(x / escala))]] ?? '#e46b5a'
      const i = (y * ancho + x) * 4
      imagen.data[i] = parseInt(color.slice(1, 3), 16)
      imagen.data[i + 1] = parseInt(color.slice(3, 5), 16)
      imagen.data[i + 2] = parseInt(color.slice(5, 7), 16)
      imagen.data[i + 3] = 255
    }
  }
  ctx.putImageData(imagen, 0, 0)
}
watch(textoMapa, dibujar)
</script>

<template>
  <section class="dataset">
    <header class="rise" style="--i: 0">
      <h1 class="display pagina-titulo">Dataset <em>abierto</em></h1>
      <p class="pagina-sub">
        Sube cualquier mapa en formato Moving AI. Si trae su <span class="mono">.map.scen</span>, el motor comprueba los costos
        óptimos publicados. Si no lo trae, genera consultas y calcula su óptimo con Dijkstra. Después el mapa aparece en
        Explorar, Comparar, Simulación, Patrullaje y Pasillo.
      </p>
    </header>

    <div class="rejilla">
      <article class="card rise" style="--i: 1">
        <h2 class="card-title"><span class="badge-icon"><Icon name="subir" :size="16" /></span> Subir un mapa</h2>

        <button
          type="button"
          class="zona"
          :class="{ arrastrando, cargado: !!textoMapa }"
          @click="entrada?.click()"
          @dragover.prevent="arrastrando = true"
          @dragleave="arrastrando = false"
          @drop.prevent="soltar"
        >
          <canvas v-show="textoMapa && dimensiones" ref="lienzo" class="previa" aria-label="Vista previa del terreno" />
          <template v-if="!textoMapa">
            <Icon name="subir" :size="26" />
            <strong>Arrastra el .map (y su .map.scen) aquí</strong>
            <span class="muted">o haz clic para elegir los archivos · máximo 4 MB</span>
          </template>
        </button>
        <input ref="entrada" type="file" accept=".map,.scen" multiple hidden @change="recibir(($event.target as HTMLInputElement).files)" />

        <dl v-if="textoMapa" class="archivos">
          <div>
            <dt class="eyebrow">Mapa</dt>
            <dd><span class="mono">{{ archivoMapa }}</span> <span v-if="dimensiones" class="muted num">· {{ dimensiones.ancho }} × {{ dimensiones.alto }}</span></dd>
          </div>
          <div>
            <dt class="eyebrow">Escenarios</dt>
            <dd v-if="textoEscenarios">
              <span class="mono">{{ archivoEscenarios }}</span> <span class="muted num">· {{ fmt(casosEnScen) }} casos</span>
              <button type="button" class="enlace" @click="quitarEscenarios">quitar</button>
            </dd>
            <dd v-else class="muted">Sin .scen: el motor generará 20 consultas con su óptimo (Dijkstra)</dd>
          </div>
          <div>
            <dt class="eyebrow"><label for="nombre-mapa">Nombre en el sistema</label></dt>
            <dd>
              <input id="nombre-mapa" v-model.trim="nombre" class="campo mono" maxlength="40" spellcheck="false" />
              <small v-if="!nombreValido" class="aviso">Usa letras, dígitos, - o _ (empieza con letra o dígito).</small>
              <small v-else-if="yaExiste" class="aviso">Ya hay un mapa con ese nombre.</small>
            </dd>
          </div>
        </dl>

        <p v-if="error" class="error" role="alert">{{ error }}</p>

        <div class="acciones">
          <button v-if="textoMapa" type="button" class="btn" :disabled="enviando" @click="limpiar">Limpiar</button>
          <button type="button" class="btn btn-dark" :disabled="!listo" @click="subir">
            <Icon :name="enviando ? 'reiniciar' : 'check'" :size="15" :class="{ gira: enviando }" />
            {{ enviando ? 'Validando en el motor…' : 'Validar y agregar' }}
          </button>
        </div>
      </article>

      <article class="card rise" style="--i: 2">
        <h2 class="card-title"><span class="badge-icon"><Icon name="capas" :size="16" /></span> Mapas del sistema</h2>
        <ul class="lista">
          <li v-for="m in motor.mapas" :key="m.nombre">
            <div>
              <strong class="mono">{{ m.nombre }}</strong>
              <span class="muted num">{{ m.ancho }} × {{ m.alto }} · {{ fmt(m.vertices) }} vértices · {{ fmt(m.escenarios) }} casos</span>
            </div>
            <span v-if="m.origen === 'importado'" class="pill pill-violet">Importado</span>
            <span v-else class="pill">Benchmark</span>
            <button
              v-if="m.origen === 'importado'"
              type="button"
              class="mini"
              :aria-label="`Eliminar ${m.nombre}`"
              :title="`Eliminar ${m.nombre}`"
              :disabled="eliminando === m.nombre"
              @click="eliminar(m.nombre)"
            >
              <Icon name="bloquear" :size="14" />
            </button>
          </li>
        </ul>
        <p class="nota muted">
          El benchmark (Dragon Age: Origins) es de solo lectura. Se admiten hasta 8 mapas importados de hasta 1536 celdas por
          lado; quedan en el servidor hasta que este se reinicia. {{ importados.length ? '' : 'Aún no hay mapas importados.' }}
        </p>
      </article>
    </div>

    <article v-if="informe" class="card informe rise" style="--i: 0">
      <div class="informe-cabecera">
        <h2 class="card-title"><span class="badge-icon"><Icon name="check" :size="16" /></span> {{ informe.nombre }} agregado</h2>
        <div class="acciones">
          <button type="button" class="btn" @click="router.push({ path: '/comparar', query: { mapa: informe.nombre } })">
            <Icon name="comparar" :size="15" /> Comparar algoritmos
          </button>
          <button type="button" class="btn btn-dark" @click="router.push({ path: '/explorar', query: { mapa: informe.nombre } })">
            <Icon name="explorar" :size="15" /> Explorar
          </button>
        </div>
      </div>

      <ul class="cifras num">
        <li><span class="eyebrow">Tamaño</span><strong>{{ informe.ancho }} × {{ informe.alto }}</strong></li>
        <li><span class="eyebrow">Vértices</span><strong>{{ fmt(informe.vertices) }}</strong></li>
        <li><span class="eyebrow">Aristas</span><strong>{{ fmt(informe.aristas) }}</strong></li>
        <li><span class="eyebrow">Regiones (UFDS)</span><strong>{{ fmt(informe.componentes) }}</strong></li>
        <li>
          <span class="eyebrow">Escenarios</span>
          <strong>{{ fmt(informe.escenarios) }}</strong>
          <small class="muted">{{ informe.origen_escenarios === 'publicados' ? 'del .scen' : 'generados (Dijkstra)' }}</small>
        </li>
      </ul>

      <h3 class="sub">
        Comprobación de A* en {{ informe.comprobacion.total }} casos repartidos por el .scen:
        <span class="pill" :class="informe.comprobacion.correctos === informe.comprobacion.total ? 'pill-lime' : 'pill-danger'">
          {{ informe.comprobacion.correctos }}/{{ informe.comprobacion.total }} con el costo óptimo
        </span>
      </h3>
      <table class="tabla num">
        <thead>
          <tr><th>Caso</th><th>Óptimo de referencia</th><th>Costo de A*</th><th>Expandidos</th><th>Tiempo</th><th /></tr>
        </thead>
        <tbody>
          <tr v-for="c in informe.comprobacion.casos" :key="c.indice">
            <td>{{ c.indice }}</td>
            <td>{{ c.optimo.toFixed(4) }}</td>
            <td>{{ c.costo === null ? 'sin ruta' : c.costo.toFixed(4) }}</td>
            <td>{{ fmt(c.nodos_expandidos) }}</td>
            <td>{{ c.tiempo_ms.toFixed(1) }} ms</td>
            <td><Icon :name="c.ok ? 'check' : 'bloquear'" :size="15" :class="c.ok ? 'ok' : 'mal'" /></td>
          </tr>
        </tbody>
      </table>
    </article>
  </section>
</template>

<style scoped>
.dataset { display: flex; flex-direction: column; gap: 16px; }
.rejilla { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 16px; align-items: start; }
@media (max-width: 1000px) { .rejilla { grid-template-columns: 1fr; } }

.zona {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 210px;
  margin-top: 16px;
  padding: 18px;
  border: 1.5px dashed var(--line-strong);
  border-radius: var(--r-md);
  background: var(--panel);
  color: var(--ink-2);
  transition: border-color 0.2s, background 0.2s;
}
.zona:hover, .zona.arrastrando { border-color: var(--ink-3); background: var(--cream-soft); }
.zona.cargado { border-style: solid; background: #fff; }
.previa { max-width: 100%; max-height: 260px; image-rendering: pixelated; border-radius: 6px; box-shadow: var(--shadow-float); }

.archivos { display: grid; gap: 12px; margin-top: 16px; }
.archivos dd { margin-top: 3px; }
.campo {
  display: block;
  width: 100%;
  margin-top: 5px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: var(--field);
}
.campo:focus { outline: none; border-color: var(--violet); background: #fff; }
.aviso { display: block; margin-top: 4px; color: var(--danger); }
.enlace { margin-left: 6px; color: var(--violet); text-decoration: underline; }

.error { margin-top: 14px; padding: 10px 14px; border-radius: var(--r-sm); background: #f8dcd8; color: #8c281c; font-size: 13px; }
.acciones { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.gira { animation: girar 0.9s linear infinite; }
@keyframes girar { to { transform: rotate(360deg); } }

.lista { display: grid; gap: 6px; margin-top: 14px; }
.lista li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--r-sm);
  background: var(--panel);
}
.lista li > div { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.lista li span.muted { font-size: 12px; }
.mini {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--danger);
  background: #fff;
}
.mini:hover { background: #f8dcd8; }
.nota { margin-top: 14px; font-size: 12.5px; }

.informe-cabecera { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.informe-cabecera .acciones { margin-top: 0; }
.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 16px; }
.cifras li { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; border-radius: var(--r-sm); background: var(--panel); }
.cifras strong { font-size: 20px; font-weight: 600; }
.sub { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 20px; font-size: 14px; font-weight: 500; }
.tabla { width: 100%; margin-top: 10px; border-collapse: collapse; font-size: 13px; }
.tabla th { padding: 8px 10px; text-align: left; font-weight: 500; color: var(--ink-3); border-bottom: 1px solid var(--line-strong); }
.tabla td { padding: 7px 10px; border-bottom: 1px solid var(--line); }
.ok { color: var(--ok); }
.mal { color: var(--danger); }
</style>
