"""Navegación terrestre y actividades sobre el mundo editable de Arcadia."""

from itertools import combinations
from time import perf_counter_ns

from ..algorithms import DStarLite, astar, bfs, dijkstra, kruskal, voraz
from .pasillo import calcular_flujo

ANCHO, ALTO, FONDO = 48, 12, 40
SUELO_ISLA = frozenset((x, 0, z) for x in range(ANCHO) for z in range(FONDO))
CARDINALES = ((1, 0), (-1, 0), (0, 1), (0, -1))
POSTAS = ((15, 1, 5), (24, 1, 5), (24, 1, 18), (15, 1, 18))


def distancia(a, b):
    # Cada paso cruza una columna, incluso al subir o bajar un bloque.
    return abs(a[0] - b[0]) + abs(a[2] - b[2])


def dentro(p):
    x, y, z = p
    return 0 <= x < ANCHO and 0 <= y < ALTO and 0 <= z < FONDO


class TerrenoVoxel:
    def __init__(self, bloques):
        self.bloques = bloques

    def transitable(self, p):
        x, y, z = p
        return (dentro(p) and y > 0 and (x, y - 1, z) in self.bloques
                and p not in self.bloques and (x, y + 1, z) not in self.bloques)

    def vecinos(self, p):
        if not self.transitable(p):
            return
        x, y, z = p
        for dx, dz in CARDINALES:
            for dy in (0, 1, -1):
                q = x + dx, y + dy, z + dz
                if not self.transitable(q):
                    continue
                baja = min(p, q, key=lambda nodo: nodo[1])
                if dy and (baja[0], baja[1] + 2, baja[2]) in self.bloques:
                    continue
                yield q, 1

    @staticmethod
    def afectados(cambios):
        for x, _, z in cambios:
            for dx, dz in ((0, 0), *CARDINALES):
                for y in range(1, ALTO):
                    p = x + dx, y, z + dz
                    if dentro(p):
                        yield p


class Expansiones:
    def __init__(self):
        self.nodos = []

    def frontera(self, posicion, g, h, padre, linea):
        pass

    def expandido(self, posicion, g, h, padre, linea):
        self.nodos.append(posicion)


class MundoVoxel:
    def __init__(self):
        self.terreno = TerrenoVoxel(frozenset())
        self.planificador = None

    def buscar(self, bloques, inicio, destino, algoritmo, traza):
        cambios = self.terreno.bloques ^ bloques
        self.terreno.bloques = bloques
        incremental = self.planificador is not None and self.planificador.meta == destino
        if not self.terreno.transitable(inicio) or not self.terreno.transitable(destino):
            self.planificador = None
            return dict(ruta=[], costo=None, expandidos=0, tiempo_ms=0, reparacion=False, nodos=[])

        observador = Expansiones()
        reloj = perf_counter_ns()
        if algoritmo == 'dstar_lite':
            if incremental:
                resultado = self.planificador.replanificar(inicio, cambios, observador)
            else:
                self.planificador = DStarLite(
                    self.terreno, inicio, destino, distancia=lambda a, b: (distancia(a, b), 0),
                    vertices_afectados=self.terreno.afectados)
                resultado = self.planificador.planificar(observador)
        else:
            self.planificador = None
            incremental = False
            funcion = {'astar': astar, 'voraz': voraz, 'bfs': bfs, 'dijkstra': dijkstra}[algoritmo]
            opciones = {'distancia': distancia} if algoritmo in ('astar', 'voraz') else {}
            resultado = funcion(self.terreno, inicio, destino, observador, **opciones)
        return dict(ruta=resultado.ruta, costo=resultado.costo, expandidos=len(observador.nodos),
                    tiempo_ms=(perf_counter_ns() - reloj) / 1_000_000, reparacion=incremental,
                    nodos=observador.nodos if traza else [])


def cruces(terreno):
    celdas = [(x, y, z) for x in range(2, 13) for z in range(3, 10) for y in range(1, ALTO)
              if terreno.transitable((x, y, z))]
    entradas = [p for p in celdas if p[0] == 2 and p[1] == 1]
    salidas = [p for p in celdas if p[0] == 12 and p[1] == 1]
    resultado, caminos, corte, aumentos, tiempo = calcular_flujo(
        celdas, entradas, salidas, terreno.vecinos)
    return dict(valor=int(resultado.valor), caminos=caminos, corte=corte,
                aumentos=[a.celdas for a in aumentos], tiempo_ms=tiempo)


def patrulla(terreno, postas=POSTAS):
    rutas = {}
    for a, b in combinations(postas, 2):
        if terreno.transitable(a) and terreno.transitable(b):
            resultado = astar(terreno, a, b, distancia=distancia)
            if resultado.encontrada:
                rutas[a, b] = resultado
    arbol = kruskal(postas, [(a, b, r.costo) for (a, b), r in rutas.items()])
    vecinos = {p: [] for p in postas}
    tramos = []
    for a, b, _ in arbol.arbol:
        ruta = rutas[a, b].ruta
        tramos.append(ruta)
        vecinos[a].append((b, ruta))
        vecinos[b].append((a, ruta[::-1]))

    def recorrer(p, padre=None):
        for q, ruta in vecinos[p]:
            if q != padre:
                yield from ruta[1:]
                yield from recorrer(q, p)
                yield from ruta[::-1][1:]

    # Cada componente con caminos tiene su propio guardián.
    visitadas = set()
    circuitos = []
    for p in postas:
        if p not in visitadas and vecinos[p]:
            circuito = (p, *recorrer(p))
            circuitos.append(circuito)
            visitadas.update(circuito)
    return dict(arbol=tramos, circuitos=circuitos, costo=arbol.costo, componentes=arbol.componentes)
