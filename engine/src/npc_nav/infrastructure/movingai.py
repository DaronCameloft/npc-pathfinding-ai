"""Lectura validada del formato Moving AI: mapas octile (.map) y escenarios v1 (.scen).

Formato oficial: https://www.movingai.com/benchmarks/formats.html
Los .scen guardan coordenadas (x, y) = (columna, fila); aquí se convierten a
(fila, columna).
"""

from pathlib import Path

from ..domain.escenario import Escenario
from ..domain.mapa import Mapa


def leer_mapa(ruta: str | Path) -> Mapa:
    ruta = Path(ruta)
    return interpretar_mapa(ruta.read_text(encoding='utf-8-sig'), ruta.name, origen=str(ruta))


def interpretar_mapa(texto: str, nombre: str, *, origen: str | None = None) -> Mapa:
    """Convierte el texto de un .map en un `Mapa`; `nombre` es p. ej. 'arena.map'."""
    lineas = texto.lstrip('﻿').splitlines()
    try:
        if len(lineas) < 4 or lineas[0].split() != ['type', 'octile']:
            raise ValueError('Se requiere una cabecera type octile')
        dimensiones = []
        for linea, clave in zip(lineas[1:3], ('height', 'width')):
            partes = linea.split()
            if len(partes) != 2 or partes[0] != clave or not partes[1].isdigit():
                raise ValueError(f'Cabecera {clave} inválida')
            dimensiones.append(int(partes[1]))
        alto, ancho = dimensiones
        if alto <= 0 or ancho <= 0 or lineas[3].strip() != 'map':
            raise ValueError('Dimensiones o marcador map inválidos')
        filas = [fila for fila in lineas[4:]]
        while filas and not filas[-1].strip():
            filas.pop()                       # tolera líneas vacías al final
        if len(filas) != alto:
            raise ValueError(f'Se esperaban {alto} filas de terreno y hay {len(filas)}')
        if any(len(fila) != ancho for fila in filas):
            raise ValueError(f'Se esperaban {ancho} columnas por fila')
        return Mapa(nombre, tuple(filas))
    except ValueError as error:
        raise ValueError(f'{origen or nombre}: {error}') from error


def leer_escenarios(ruta: str | Path) -> tuple[Escenario, ...]:
    ruta = Path(ruta)
    return interpretar_escenarios(ruta.read_text(encoding='utf-8-sig'), str(ruta))


def interpretar_escenarios(texto: str, origen: str) -> tuple[Escenario, ...]:
    """Convierte el texto de un .map.scen en escenarios con posiciones (fila, columna)."""
    lineas = texto.lstrip('﻿').splitlines()
    if not lineas or lineas[0].split() not in (['version', '1'], ['version', '1.0']):
        raise ValueError(f'{origen}: se requiere version 1 o version 1.0')
    casos = []
    for numero, linea in enumerate(lineas[1:], start=2):
        partes = linea.split()
        if not partes:
            continue
        try:
            if len(partes) != 9:
                raise ValueError('Se requieren nueve campos')
            casos.append(Escenario(
                bucket=int(partes[0]), mapa=partes[1],
                ancho=int(partes[2]), alto=int(partes[3]),
                inicio=(int(partes[5]), int(partes[4])),
                destino=(int(partes[7]), int(partes[6])),
                optimo=float(partes[8]),
            ))
        except ValueError as error:
            raise ValueError(f'{origen}, línea {numero}: {error}') from error
    if not casos:
        raise ValueError(f'{origen}: no contiene escenarios')
    return tuple(casos)


def formatear_escenarios(casos) -> str:
    """Escribe escenarios en formato .scen v1, volviendo a (x, y) = (columna, fila)."""
    lineas = ['version 1']
    for caso in casos:
        lineas.append('\t'.join(map(str, (
            caso.bucket, caso.mapa, caso.ancho, caso.alto,
            caso.inicio[1], caso.inicio[0], caso.destino[1], caso.destino[0],
            f'{caso.optimo:.8f}'))))
    return '\n'.join(lineas) + '\n'
