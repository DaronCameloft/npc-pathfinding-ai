"""Importar mapas nuevos: caso de uso y endpoints POST/DELETE /mapas."""

import tempfile
import unittest
from pathlib import Path

from npc_nav.application import generar_escenarios, importar_mapa
from npc_nav.infrastructure import RepositorioDataset
from npc_nav.infrastructure.movingai import formatear_escenarios, interpretar_escenarios

try:
    from fastapi.testclient import TestClient
except ImportError:            # instalación sin el extra [api]
    TestClient = None

# Dos salas unidas por una puerta, con una isla aislada en la esquina inferior derecha.
MAPA = '\n'.join([
    'type octile', 'height 6', 'width 9', 'map',
    '....@....',
    '....@....',
    '.........',
    '....@....',
    '....@..@@',
    '....@..@.',
]) + '\n'
ESCENARIOS = 'version 1\n0\tsalas.map\t9\t6\t0\t0\t8\t0\t9.65685425\n'


class ImportacionTests(unittest.TestCase):
    def setUp(self):
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.repo = RepositorioDataset(carpeta_importados=Path(temporal.name))

    def test_sin_scen_genera_casos_con_optimo_de_dijkstra(self):
        informe = importar_mapa(self.repo, 'salas', MAPA, generar=12)
        self.assertEqual(informe['origen_escenarios'], 'generados')
        self.assertEqual(informe['escenarios'], 12)
        self.assertEqual(informe['componentes'], 2)
        comprobacion = informe['comprobacion']
        self.assertEqual(comprobacion['correctos'], comprobacion['total'])
        # Desde ese momento el mapa se usa como cualquier otro del dataset.
        self.assertIn('salas', self.repo.listar_mapas())
        self.assertTrue(self.repo.es_importado('salas'))
        self.assertEqual(len(self.repo.escenarios('salas')), 12)
        self.assertNotIn((5, 8), {p for c in self.repo.escenarios('salas') for p in (c.inicio, c.destino)})

    def test_con_scen_conserva_los_casos_publicados(self):
        informe = importar_mapa(self.repo, 'salas', MAPA, ESCENARIOS)
        self.assertEqual(informe['origen_escenarios'], 'publicados')
        self.assertEqual(informe['comprobacion']['correctos'], 1)
        self.assertEqual(self.repo.escenario('salas', 0).destino, (0, 8))

    def test_scen_acepta_otro_nombre_en_el_sistema(self):
        # El .scen dice «salas.map», pero el usuario puede llamarlo como quiera.
        informe = importar_mapa(self.repo, 'Salas-2', MAPA, ESCENARIOS)
        self.assertEqual(informe['origen_escenarios'], 'publicados')
        self.assertEqual(self.repo.escenario('Salas-2', 0).mapa, 'Salas-2.map')
        self.assertEqual(self.repo.escenario('Salas-2', 0).destino, (0, 8))

    def test_scen_con_otras_dimensiones_se_rechaza_sin_guardar(self):
        with self.assertRaisesRegex(ValueError, 'no coinciden'):
            importar_mapa(self.repo, 'otro', MAPA, ESCENARIOS.replace('\t9\t6\t', '\t9\t7\t'))
        self.assertNotIn('otro', self.repo.listar_mapas())

    def test_scen_con_varios_mapas_se_rechaza(self):
        mezcla = ESCENARIOS + '0\tsotano.map\t9\t6\t0\t0\t8\t0\t9.65685425\n'
        with self.assertRaisesRegex(ValueError, 'varios mapas'):
            importar_mapa(self.repo, 'salas', MAPA, mezcla)
        self.assertNotIn('salas', self.repo.listar_mapas())

    def test_mapa_mal_formado_explica_el_problema(self):
        with self.assertRaisesRegex(ValueError, 'Se esperaban 6 filas'):
            importar_mapa(self.repo, 'roto', MAPA.replace('....@..@.\n', ''))
        with self.assertRaisesRegex(ValueError, 'símbolo de terreno'):
            importar_mapa(self.repo, 'roto', MAPA.replace('....@..@.', '....X..@.'))

    def test_no_reemplaza_un_mapa_del_dataset(self):
        with self.assertRaisesRegex(ValueError, 'Ya existe'):
            importar_mapa(self.repo, 'den011d', MAPA)

    def test_eliminar_solo_afecta_importados(self):
        importar_mapa(self.repo, 'salas', MAPA, generar=3)
        self.repo.eliminar_importado('salas')
        self.assertNotIn('salas', self.repo.listar_mapas())
        with self.assertRaises(ValueError):
            self.repo.eliminar_importado('den011d')

    def test_generar_es_reproducible_y_se_puede_releer(self):
        mapa, _ = self.repo.interpretar('salas', MAPA)
        casos = generar_escenarios(mapa, 5, semilla=7)
        self.assertEqual(casos, generar_escenarios(mapa, 5, semilla=7))
        self.assertEqual(interpretar_escenarios(formatear_escenarios(casos), 'x'),
                         tuple(c.__class__(**{**c.__dict__, 'optimo': round(c.optimo, 8)})
                               for c in casos))


@unittest.skipIf(TestClient is None, 'fastapi no está instalado (extra [api])')
class ApiImportacionTests(unittest.TestCase):
    def setUp(self):
        from npc_nav.api.main import app
        from npc_nav.api.rutas import obtener_repositorio

        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        repo = RepositorioDataset(carpeta_importados=Path(temporal.name))
        app.dependency_overrides[obtener_repositorio] = lambda: repo
        self.addCleanup(app.dependency_overrides.clear)
        self.cliente = TestClient(app)

    def test_subir_buscar_y_eliminar(self):
        respuesta = self.cliente.post('/mapas', json={'nombre': 'salas', 'mapa': MAPA})
        self.assertEqual(respuesta.status_code, 201, respuesta.text)
        self.assertEqual(respuesta.json()['resumen']['origen'], 'importado')

        mapas = {m['nombre']: m for m in self.cliente.get('/mapas').json()}
        self.assertEqual(mapas['den011d']['origen'], 'dataset')
        self.assertEqual(mapas['salas']['escenarios'], 20)

        comparacion = self.cliente.post('/comparar', json={'mapa': 'salas', 'caso': 0})
        self.assertEqual(comparacion.status_code, 200)
        self.assertEqual(len(comparacion.json()), len(self.cliente.get('/algoritmos').json()))

        self.assertEqual(self.cliente.post('/mapas', json={'nombre': 'salas', 'mapa': MAPA}).status_code, 409)
        self.assertEqual(self.cliente.delete('/mapas/den011d').status_code, 403)
        self.assertEqual(self.cliente.delete('/mapas/salas').status_code, 204)
        self.assertEqual(self.cliente.get('/mapas/salas').status_code, 404)

    def test_mapa_invalido_es_422_con_mensaje(self):
        respuesta = self.cliente.post('/mapas', json={'nombre': 'roto', 'mapa': 'type octile\n'})
        self.assertEqual(respuesta.status_code, 422)
        self.assertIn('octile', respuesta.json()['detail'])
        nombre_malo = self.cliente.post('/mapas', json={'nombre': '../x', 'mapa': MAPA})
        self.assertEqual(nombre_malo.status_code, 422)


if __name__ == '__main__':
    unittest.main()
