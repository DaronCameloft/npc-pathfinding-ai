"""API del mundo de bloques. Los cambios son instantáneas idempotentes."""

from collections import OrderedDict
from threading import Lock
from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..application.voxeles import ANCHO, ALTO, FONDO, POSTAS, SUELO_ISLA, MundoVoxel, cruces, dentro, patrulla

router = APIRouter(prefix='/voxeles')
_mundos = OrderedDict()
_acceso = Lock()
_MAX_MUNDOS = 32


class PeticionVoxel(BaseModel):
    bloques: list[tuple[int, int, int]] = Field(max_length=ANCHO * ALTO * FONDO)
    inicio: tuple[int, int, int]
    destino: tuple[int, int, int]
    algoritmo: Literal['dstar_lite', 'astar', 'dijkstra', 'bfs', 'voraz'] = 'dstar_lite'
    diagnostico: bool = False
    estructuras: bool = False
    isla_ampliada: bool = False


@router.post('/{id_mundo}')
def planificar(id_mundo: UUID, peticion: PeticionVoxel):
    bloques = frozenset(peticion.bloques)
    if peticion.isla_ampliada:
        bloques |= SUELO_ISLA
    if any(not dentro(p) for p in (*bloques, peticion.inicio, peticion.destino)):
        raise ValueError('Las coordenadas deben estar dentro del mundo de bloques')
    with _acceso:
        mundo = _mundos.pop(id_mundo, None) or MundoVoxel()
        resultado = mundo.buscar(bloques, peticion.inicio, peticion.destino,
                                 peticion.algoritmo, peticion.diagnostico)
        _mundos[id_mundo] = mundo
        if len(_mundos) > _MAX_MUNDOS:
            _mundos.popitem(last=False)
        if peticion.estructuras:
            resultado['flujo'] = cruces(mundo.terreno)
            postas = POSTAS + ((38, 1, 8), (34, 1, 31)) if peticion.isla_ampliada else POSTAS
            resultado['patrulla'] = patrulla(mundo.terreno, postas)
    return resultado
