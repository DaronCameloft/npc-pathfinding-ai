"""Acceso al dataset por nombre de mapa, con caché en memoria.

Estructura esperada de la carpeta de datos:

    data/maps/<nombre>.map
    data/scenarios/<nombre>.map.scen

La carpeta se toma de la variable de entorno NPC_DATA_DIR o, por defecto,
de engine/data.

Opcionalmente, una segunda carpeta (`carpeta_importados`) guarda los mapas que
se suben desde la API con la misma estructura. El dataset del benchmark nunca se
modifica: un importado no puede reemplazar a un mapa del dataset.
"""

import os
import re
import tempfile
from functools import lru_cache
from pathlib import Path

from ..domain.escenario import Escenario
from ..domain.mapa import Mapa
from .exportadores import sha256
from .movingai import (formatear_escenarios, interpretar_escenarios, interpretar_mapa,
                       leer_escenarios, leer_mapa)

CARPETA_POR_DEFECTO = Path(__file__).resolve().parents[3] / 'data'
NOMBRE_VALIDO = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,39}')


def carpeta_datos() -> Path:
    return Path(os.environ.get('NPC_DATA_DIR', CARPETA_POR_DEFECTO))


def carpeta_importados() -> Path:
    """NPC_IMPORT_DIR o, por defecto, una carpeta temporal del sistema."""
    return Path(os.environ.get('NPC_IMPORT_DIR',
                               Path(tempfile.gettempdir()) / 'npc-nav-importados'))


class RepositorioDataset:
    def __init__(self, carpeta: str | Path | None = None,
                 carpeta_importados: str | Path | None = None):
        self.carpeta = Path(carpeta) if carpeta else carpeta_datos()
        self.importados = Path(carpeta_importados) if carpeta_importados else None

    # -- rutas -----------------------------------------------------------------
    def _base(self, nombre: str) -> Path:
        """Carpeta donde vive `nombre`: el dataset tiene prioridad sobre los importados."""
        if (self.importados is not None
                and not (self.carpeta / 'maps' / f'{nombre}.map').exists()
                and (self.importados / 'maps' / f'{nombre}.map').exists()):
            return self.importados
        return self.carpeta

    def ruta_mapa(self, nombre: str) -> Path:
        nombre = self._normalizar(nombre)
        return self._base(nombre) / 'maps' / f'{nombre}.map'

    def ruta_escenarios(self, nombre: str) -> Path:
        nombre = self._normalizar(nombre)
        return self._base(nombre) / 'scenarios' / f'{nombre}.map.scen'

    def _carpetas(self) -> list[Path]:
        return [self.carpeta] + ([self.importados] if self.importados is not None else [])

    # -- listados --------------------------------------------------------------
    def listar_mapas(self) -> list[str]:
        """Nombres sin extensión, p. ej. ['brc100d', 'brc201d', 'den011d']."""
        return sorted({ruta.stem for carpeta in self._carpetas()
                       for ruta in (carpeta / 'maps').glob('*.map')})

    def listar_escenarios(self) -> list[str]:
        """Nombres de mapa que tienen archivo .map.scen."""
        return sorted(nombre for nombre in self.listar_mapas()
                      if self.ruta_escenarios(nombre).exists())

    def es_importado(self, nombre: str) -> bool:
        return self.importados is not None and self._base(self._normalizar(nombre)) == self.importados

    def listar_importados(self) -> list[str]:
        return [nombre for nombre in self.listar_mapas() if self.es_importado(nombre)]

    def huellas(self, nombre: str) -> dict[str, str]:
        """SHA-256 del mapa y de sus escenarios, para identificar los datos usados."""
        return {'sha256_mapa': sha256(self.ruta_mapa(nombre)),
                'sha256_escenarios': sha256(self.ruta_escenarios(nombre))}

    # -- lectura ---------------------------------------------------------------
    def mapa(self, nombre: str) -> Mapa:
        ruta = self.ruta_mapa(nombre)
        return _leer_mapa_cacheado(ruta, _version(ruta))

    def escenarios(self, nombre: str) -> tuple[Escenario, ...]:
        ruta = self.ruta_escenarios(nombre)
        return _leer_escenarios_cacheado(ruta, _version(ruta))

    def escenario(self, nombre: str, indice: int) -> Escenario:
        casos = self.escenarios(nombre)
        if not 0 <= indice < len(casos):
            raise ValueError(f'Índice de caso fuera del rango 0..{len(casos) - 1}')
        return casos[indice]

    # -- importación -----------------------------------------------------------
    @staticmethod
    def interpretar(nombre: str, texto_mapa: str,
                    texto_escenarios: str | None = None) -> tuple[Mapa, tuple[Escenario, ...] | None]:
        """Lee un mapa (y sus escenarios) desde texto, sin guardar nada."""
        mapa = interpretar_mapa(texto_mapa, f'{nombre}.map', origen=f'{nombre}.map')
        casos = (None if texto_escenarios is None
                 else interpretar_escenarios(texto_escenarios, f'{nombre}.map.scen'))
        return mapa, casos

    def guardar_importado(self, nombre: str, texto_mapa: str, casos: tuple[Escenario, ...],
                          texto_escenarios: str | None = None) -> None:
        """Escribe el par .map / .map.scen en la carpeta de importados."""
        if self.importados is None:
            raise ValueError('Este repositorio no admite mapas importados')
        if not NOMBRE_VALIDO.fullmatch(nombre):
            raise ValueError('Nombre de mapa inválido: use letras, dígitos, - o _ (máx. 40)')
        if (self.carpeta / 'maps' / f'{nombre}.map').exists():
            raise ValueError(f'{nombre!r} ya pertenece al dataset del benchmark')
        (self.importados / 'maps').mkdir(parents=True, exist_ok=True)
        (self.importados / 'scenarios').mkdir(parents=True, exist_ok=True)
        (self.importados / 'scenarios' / f'{nombre}.map.scen').write_text(
            texto_escenarios if texto_escenarios is not None else formatear_escenarios(casos),
            encoding='utf-8')
        (self.importados / 'maps' / f'{nombre}.map').write_text(texto_mapa, encoding='utf-8')

    def eliminar_importado(self, nombre: str) -> None:
        if not self.es_importado(nombre):
            raise ValueError(f'{nombre!r} no es un mapa importado')
        self.ruta_escenarios(nombre).unlink(missing_ok=True)
        self.ruta_mapa(nombre).unlink(missing_ok=True)

    @staticmethod
    def _normalizar(nombre: str) -> str:
        nombre = Path(nombre).name
        for sufijo in ('.scen', '.map'):
            if nombre.endswith(sufijo):
                nombre = nombre[:-len(sufijo)]
        return nombre


def _version(ruta: Path) -> int:
    """Marca de modificación: un archivo reemplazado no se sirve desde la caché."""
    try:
        return ruta.stat().st_mtime_ns
    except FileNotFoundError:
        return 0


@lru_cache(maxsize=16)
def _leer_mapa_cacheado(ruta: Path, _version: int) -> Mapa:
    return leer_mapa(ruta)


@lru_cache(maxsize=16)
def _leer_escenarios_cacheado(ruta: Path, _version: int) -> tuple[Escenario, ...]:
    return leer_escenarios(ruta)
