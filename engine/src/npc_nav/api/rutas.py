"""Rutas HTTP del motor: traducen la petición, llaman a `application/` y serializan.

No contienen lógica de búsqueda. Las posiciones viajan como [fila, columna].
"""

from dataclasses import asdict
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import __version__
from ..algorithms.catalogo import ALGORITMOS
from ..application import (comparar_algoritmos, consultar_evidencia, eliminar_mapa_importado,
                           ejecutar_busqueda, importar_mapa)
from ..domain.sesion import SesionNavegacion
from ..infrastructure.evidencia import RepositorioEvidencia
from ..infrastructure.repositorio import RepositorioDataset, carpeta_importados
from .esquemas import ConsultaBase, PeticionBuscar, PeticionComparar, PeticionImportarMapa

router = APIRouter()


@lru_cache(maxsize=1)
def obtener_repositorio() -> RepositorioDataset:
    """Un único repositorio para todo el proceso: comparte su caché de mapas."""
    return RepositorioDataset(carpeta_importados=carpeta_importados())


@lru_cache(maxsize=1)
def obtener_repositorio_evidencia() -> RepositorioEvidencia:
    return RepositorioEvidencia()


Repositorio = Depends(obtener_repositorio)
Evidencia = Depends(obtener_repositorio_evidencia)


@router.get('/health')
def health():
    return {'estado': 'ok', 'version': __version__}


@router.get('/algoritmos')
def algoritmos():
    return [{'clave': info.clave, 'nombre': info.nombre,
             'garantiza_optimo': info.garantiza_optimo, 'incremental': info.incremental,
             'tecnica': info.tecnica,
             'complejidad': info.complejidad, 'referencia': info.referencia,
             'pseudocodigo': [asdict(linea) for linea in info.pseudocodigo]}
            for info in ALGORITMOS.values()]


def _mapa_existente(repo: RepositorioDataset, nombre: str) -> str:
    if nombre not in repo.listar_mapas():
        raise HTTPException(404, f'Mapa inexistente: {nombre!r}. Disponibles: '
                                 f'{", ".join(repo.listar_mapas())}')
    return nombre


def _algoritmo_existente(clave: str) -> str:
    if clave not in ALGORITMOS:
        raise HTTPException(404, f'Algoritmo inexistente: {clave!r}. Disponibles: '
                                 f'{", ".join(ALGORITMOS)}')
    return clave


@lru_cache(maxsize=64)
def _vertices(repo: RepositorioDataset, nombre: str, _version: str) -> int:
    return sum(1 for _ in repo.mapa(nombre).posiciones_transitables())


def _resumen_mapa(repo: RepositorioDataset, nombre: str) -> dict:
    mapa = repo.mapa(nombre)
    escenarios = repo.ruta_escenarios(nombre)
    return {'nombre': nombre, 'alto': mapa.alto, 'ancho': mapa.ancho,
            'vertices': _vertices(repo, nombre, str(repo.ruta_mapa(nombre).stat().st_mtime_ns)),
            'escenarios': len(repo.escenarios(nombre)) if escenarios.exists() else 0,
            'origen': 'importado' if repo.es_importado(nombre) else 'dataset'}


@router.get('/mapas')
def mapas(repo: RepositorioDataset = Repositorio):
    return [_resumen_mapa(repo, nombre) for nombre in repo.listar_mapas()]


@router.post('/mapas', status_code=201)
def subir_mapa(peticion: PeticionImportarMapa, repo: RepositorioDataset = Repositorio):
    """Agrega un mapa al sistema. Sin .scen, el motor genera casos con su óptimo (Dijkstra)."""
    if peticion.nombre in repo.listar_mapas():
        raise HTTPException(409, f'Ya existe un mapa llamado {peticion.nombre!r}')
    informe = importar_mapa(repo, peticion.nombre, peticion.mapa, peticion.escenarios)
    return {**informe, 'resumen': _resumen_mapa(repo, peticion.nombre)}


@router.delete('/mapas/{nombre}', status_code=204)
def eliminar_mapa(nombre: str, repo: RepositorioDataset = Repositorio):
    """Solo se pueden eliminar mapas importados; el dataset del benchmark es de solo lectura."""
    _mapa_existente(repo, nombre)
    if not repo.es_importado(nombre):
        raise HTTPException(403, f'{nombre!r} pertenece al dataset del benchmark y no se elimina')
    eliminar_mapa_importado(repo, nombre)


@router.get('/mapas/{nombre}')
def mapa(nombre: str, repo: RepositorioDataset = Repositorio):
    datos = repo.mapa(_mapa_existente(repo, nombre))
    return {'nombre': nombre, 'alto': datos.alto, 'ancho': datos.ancho,
            'filas': list(datos.celdas)}


@router.get('/mapas/{nombre}/escenarios')
def escenarios(nombre: str, desde: int = Query(0, ge=0), limite: int = Query(100, ge=1, le=1000),
               repo: RepositorioDataset = Repositorio):
    casos = repo.escenarios(_mapa_existente(repo, nombre))
    return {'mapa': nombre, 'total': len(casos), 'desde': desde, 'limite': limite,
            'escenarios': [{'indice': indice, 'bucket': caso.bucket,
                            'inicio': caso.inicio, 'destino': caso.destino,
                            'optimo': caso.optimo}
                           for indice, caso in enumerate(casos[desde:desde + limite],
                                                         start=desde)]}


def _preparar(peticion: ConsultaBase, repo: RepositorioDataset):
    """Sesión nueva por petición (la API no guarda estado) y extremos de la consulta."""
    nombre = _mapa_existente(repo, peticion.mapa)
    if peticion.caso is not None:
        caso = repo.escenario(nombre, peticion.caso)
        inicio, destino = caso.inicio, caso.destino
    else:
        inicio, destino = peticion.inicio, peticion.destino
    sesion = SesionNavegacion(repo.mapa(nombre))
    if peticion.bloqueadas:
        sesion.actualizar_obstaculos(bloquear=peticion.bloqueadas)
    return sesion, inicio, destino


@router.post('/buscar')
def buscar(peticion: PeticionBuscar, repo: RepositorioDataset = Repositorio):
    _algoritmo_existente(peticion.algoritmo)
    sesion, inicio, destino = _preparar(peticion, repo)
    return asdict(ejecutar_busqueda(sesion, peticion.algoritmo, inicio, destino,
                                    con_traza=peticion.traza))


@router.post('/comparar')
def comparar(peticion: PeticionComparar, repo: RepositorioDataset = Repositorio):
    claves = [_algoritmo_existente(clave) for clave in peticion.algoritmos] or list(ALGORITMOS)
    sesion, inicio, destino = _preparar(peticion, repo)
    return [asdict(e) for e in comparar_algoritmos(sesion, claves, inicio, destino,
                                                   con_traza=peticion.traza)]


@router.get('/evidencia')
def evidencias(evidencia: RepositorioEvidencia = Evidencia):
    """Algoritmos con evidencia de verificación publicada."""
    return {'algoritmos': [{'clave': clave, 'nombre': ALGORITMOS[clave].nombre if clave in ALGORITMOS else clave}
                           for clave in evidencia.algoritmos()]}


@router.get('/evidencia/{clave}')
def evidencia_de(clave: str, evidencia: RepositorioEvidencia = Evidencia):
    """Resultado de `npc-nav verificar` para un algoritmo: cifras, tabla por mapa y nube de puntos."""
    if clave not in evidencia.algoritmos():
        raise HTTPException(404, f'No hay evidencia de verificación para {clave!r}. '
                                 f'Disponibles: {", ".join(evidencia.algoritmos()) or "ninguna"}')
    return consultar_evidencia(evidencia, clave)
