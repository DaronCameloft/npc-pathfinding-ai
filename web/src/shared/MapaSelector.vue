<script setup lang="ts">
/**
 * Selector de mapa para todas las vistas. Con solo los 3 mapas del benchmark es un
 * control segmentado; en cuanto se importa uno (vista Dataset) pasa a ser un menú
 * para que la barra no se desborde.
 */
import { computed } from 'vue'
import { motor } from '../core/motor'
import Segmented from './Segmented.vue'

const MAXIMO_SEGMENTADO = 3

defineProps<{ etiqueta?: string }>()
const modelo = defineModel<string>({ required: true })

const opciones = computed(() =>
  motor.mapas.map((m) => ({ valor: m.nombre, etiqueta: m.nombre, detalle: `${(m.vertices / 1000).toFixed(1)}k` })),
)
const dataset = computed(() => motor.mapas.filter((m) => m.origen !== 'importado'))
const importados = computed(() => motor.mapas.filter((m) => m.origen === 'importado'))
</script>

<template>
  <Segmented v-if="opciones.length <= MAXIMO_SEGMENTADO" v-model="modelo" :opciones="opciones" :etiqueta="etiqueta ?? 'Mapa'" />
  <label v-else class="menu">
    <span class="eyebrow">{{ etiqueta ?? 'Mapa' }}</span>
    <select v-model="modelo" :aria-label="etiqueta ?? 'Mapa'">
      <optgroup label="Benchmark Moving AI">
        <option v-for="m in dataset" :key="m.nombre" :value="m.nombre">{{ m.nombre }} · {{ (m.vertices / 1000).toFixed(1) }}k</option>
      </optgroup>
      <optgroup v-if="importados.length" label="Importados">
        <option v-for="m in importados" :key="m.nombre" :value="m.nombre">{{ m.nombre }} · {{ (m.vertices / 1000).toFixed(1) }}k</option>
      </optgroup>
    </select>
  </label>
</template>

<style scoped>
.menu {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 4px 6px 4px 14px;
  border-radius: 999px;
  background: var(--field);
}
.menu select {
  padding: 6px 30px 6px 12px;
  border: 0;
  border-radius: 999px;
  background: #fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%2347433b' stroke-width='1.8' stroke-linecap='round'%3E%3Cpath d='m3 4.5 3 3 3-3'/%3E%3C/svg%3E") no-repeat right 11px center;
  box-shadow: var(--shadow-card);
  font: inherit;
  font-weight: 500;
  appearance: none;
  cursor: pointer;
}
.menu select:focus-visible { outline: 2px solid var(--violet); outline-offset: 2px; }
</style>
