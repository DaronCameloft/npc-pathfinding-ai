"""Caso de uso: incorporar un mapa nuevo al sistema, con o sin su .map.scen.

Es la respuesta a «¿el sistema soporta que se modifique el dataset?». Un mapa
importado pasa por la misma validación que el benchmark y, desde ese momento,
todos los casos de uso (buscar, comparar, simular, patrullaje, pasillo) lo
aceptan por su nombre, sin cambiar ningún algoritmo.

Pasos:
    1. interpretar el texto del .map (y del .scen si viene) con el repositorio; el .scen
       nombra el mapa por su archivo original, así que sus casos pasan a llevar el
       nombre elegido en el sistema (deben hablar de un solo mapa)
    2. rechazar mapas demasiado grandes para el servidor
    3. si no hay .scen, generar consultas con su costo óptimo calculado por Dijkstra
    4. validar el par con las mismas reglas que `npc-nav validar`
    5. ejecutar A* en una muestra y compararlo con el costo de referencia
    6. guardar el par en la carpeta de importados del repositorio
"""

from dataclasses import replace
from random import Random

from ..algorithms.ufds import regiones_conectadas
from ..domain.escenario import Escenario
from ..domain.sesion import SesionNavegacion
from .analisis import construir_grafo
from .busqueda import ejecutar_busqueda
from .validacion import validar_par

MAXIMO_LADO = 1536
MAXIMO_CELDAS = 1_200_000
MAXIMO_IMPORTADOS = 8
TOLERANCIA = 1e-5


def generar_escenarios(mapa, cantidad: int = 20, semilla: int = 2026) -> tuple[Escenario, ...]:
    """Consultas aleatorias dentro de la región conectada más grande.

    El costo de referencia lo calcula Dijkstra (óptimo y sin heurística), así que
    sirve de oráculo para A*, D* Lite y el resto. El bucket sigue la convención de
    Moving AI: piso(costo / 4).
    """
    grafo = construir_grafo(mapa)
    if not grafo:
        raise ValueError(f'{mapa.nombre}: no contiene celdas transitables')
    ufds, _ = regiones_conectadas(grafo)
    raiz = max((nodo for nodo in grafo if ufds.encontrar(nodo) == nodo),
               key=lambda nodo: ufds.tamano[nodo])
    region = sorted(nodo for nodo in grafo if ufds.encontrar(nodo) == raiz)
    if len(region) < 2:
        raise ValueError(f'{mapa.nombre}: la región transitable más grande tiene una sola celda')

    azar = Random(semilla)
    sesion = SesionNavegacion(mapa)
    pares, casos = set(), []
    while len(casos) < min(cantidad, len(region) * (len(region) - 1)):
        inicio, destino = azar.sample(region, 2)
        if (inicio, destino) in pares:
            continue
        pares.add((inicio, destino))
        ejecucion = ejecutar_busqueda(sesion, 'dijkstra', inicio, destino)
        casos.append(Escenario(bucket=int(ejecucion.costo // 4), mapa=mapa.nombre,
                               ancho=mapa.ancho, alto=mapa.alto,
                               inicio=inicio, destino=destino, optimo=ejecucion.costo))
    return tuple(sorted(casos, key=lambda caso: (caso.bucket, caso.optimo)))


def comprobar_muestra(mapa, casos, algoritmo: str = 'astar', muestras: int = 10) -> dict:
    """Ejecuta `algoritmo` en casos repartidos por todo el .scen (de fácil a difícil)."""
    sesion = SesionNavegacion(mapa)
    total = len(casos)
    indices = sorted({round(i * (total - 1) / max(1, muestras - 1))
                      for i in range(min(muestras, total))})
    filas = []
    for indice in indices:
        caso = casos[indice]
        ejecucion = ejecutar_busqueda(sesion, algoritmo, caso.inicio, caso.destino)
        filas.append({
            'indice': indice, 'optimo': caso.optimo, 'costo': ejecucion.costo,
            'ok': ejecucion.costo is not None and abs(ejecucion.costo - caso.optimo) <= TOLERANCIA,
            'nodos_expandidos': ejecucion.metricas.nodos_expandidos,
            'tiempo_ms': ejecucion.metricas.tiempo_ms,
        })
    return {'algoritmo': algoritmo, 'casos': filas,
            'correctos': sum(f['ok'] for f in filas), 'total': len(filas)}


def importar_mapa(repositorio, nombre: str, texto_mapa: str, texto_escenarios: str | None = None,
                  *, generar: int = 20, semilla: int = 2026) -> dict:
    """Valida, comprueba y guarda un mapa nuevo. Lanza ValueError si no es aceptable."""
    if nombre in repositorio.listar_mapas():
        raise ValueError(f'Ya existe un mapa llamado {nombre!r}')
    if len(repositorio.listar_importados()) >= MAXIMO_IMPORTADOS:
        raise ValueError(f'Se alcanzó el máximo de {MAXIMO_IMPORTADOS} mapas importados; '
                         'elimine alguno antes de subir otro')

    mapa, casos = repositorio.interpretar(nombre, texto_mapa, texto_escenarios)      # 1.
    if casos is not None:
        casos = _renombrar_casos(casos, mapa.nombre)
    if (max(mapa.alto, mapa.ancho) > MAXIMO_LADO                                     # 2.
            or mapa.alto * mapa.ancho > MAXIMO_CELDAS):
        raise ValueError(f'El mapa mide {mapa.ancho}×{mapa.alto}; el máximo admitido es '
                         f'{MAXIMO_LADO} por lado y {MAXIMO_CELDAS:,} celdas')

    origen = 'publicados'
    if casos is None:                                                                # 3.
        casos, origen = generar_escenarios(mapa, generar, semilla), 'generados'
    resumen = validar_par(mapa, casos)                                               # 4.
    comprobacion = comprobar_muestra(mapa, casos)                                    # 5.
    repositorio.guardar_importado(nombre, texto_mapa, casos)                         # 6.
    return {**resumen, 'nombre': nombre, 'origen_escenarios': origen,
            'comprobacion': comprobacion}


def _renombrar_casos(casos, nombre_mapa: str) -> tuple[Escenario, ...]:
    """Asigna a los casos de un .scen subido el nombre del mapa en el sistema."""
    originales = {caso.mapa.split('/')[-1] for caso in casos}
    if len(originales) > 1:
        raise ValueError(f'El .map.scen mezcla casos de varios mapas: {", ".join(sorted(originales))}')
    return tuple(replace(caso, mapa=nombre_mapa) for caso in casos)


def eliminar_mapa_importado(repositorio, nombre: str) -> None:
    repositorio.eliminar_importado(nombre)
