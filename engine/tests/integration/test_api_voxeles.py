"""Contrato del mundo editable, incluidas reparaciones incrementales reales."""

import unittest
from uuid import uuid4

try:
    from fastapi.testclient import TestClient
except ImportError:
    TestClient = None


@unittest.skipIf(TestClient is None, 'fastapi no está instalado (extra [api])')
class ApiVoxelesTests(unittest.TestCase):
    def setUp(self):
        from npc_nav.api.main import app
        self.cliente = TestClient(app)
        self.url = f'/voxeles/{uuid4()}'

    def consultar(self, bloques, inicio, destino, **opciones):
        respuesta = self.cliente.post(self.url, json={
            'bloques': sorted(bloques), 'inicio': inicio, 'destino': destino, **opciones
        })
        self.assertEqual(respuesta.status_code, 200, respuesta.text)
        return respuesta.json()

    def test_dstar_repara_un_escalon_al_colocar_y_quitar_su_techo(self):
        inicio, destino = (0, 1, 0), (2, 2, 0)
        suelo = {(0, 0, 0), (1, 0, 0), (2, 0, 0), (2, 1, 0)}
        inicial = self.consultar(suelo, inicio, destino)
        self.assertEqual(inicial['ruta'], [list(inicio), [1, 1, 0], list(destino)])
        self.assertFalse(inicial['reparacion'])

        bloqueado = self.consultar(suelo | {(1, 3, 0)}, inicio, destino, diagnostico=True)
        self.assertEqual(bloqueado['ruta'], [])
        self.assertTrue(bloqueado['reparacion'])
        self.assertTrue(bloqueado['nodos'])
        reparado = self.consultar(suelo, (1, 1, 0), destino)
        self.assertTrue(reparado['reparacion'])
        self.assertEqual(reparado['costo'], 1)
        self.assertEqual(reparado['ruta'], [[1, 1, 0], list(destino)])
        self.assertFalse(self.consultar(suelo, destino, inicio)['reparacion'])

    def test_un_bloque_reduce_el_flujo_del_paso_y_mantiene_la_patrulla(self):
        suelo = {(x, 0, z) for x in range(28) for z in range(24)}
        muro = {(7, y, z) for y in range(1, 4) for z in range(3, 10)
                if z in (3, 5, 7, 9) or y == 3}
        inicio, destino = (4, 1, 6), (10, 1, 6)
        abierto = self.consultar(suelo | muro, inicio, destino, estructuras=True)
        self.assertEqual(abierto['flujo']['valor'], 3)
        self.assertEqual(len(abierto['patrulla']['arbol']), 3)
        pasos = abierto['patrulla']['circuitos'][0]
        self.assertEqual(pasos[0], pasos[-1])

        cerrado = self.consultar(suelo | muro | {(7, 1, 6)}, inicio, destino, estructuras=True)
        self.assertEqual(cerrado['flujo']['valor'], 2)
        self.assertEqual(len(cerrado['flujo']['corte']), 2)
        self.assertNotIn([7, 1, 6], cerrado['ruta'])
        self.assertGreater(cerrado['costo'], abierto['costo'])
        astar = self.consultar(suelo | muro | {(7, 1, 6)}, inicio, destino, algoritmo='astar')
        self.assertEqual(cerrado['costo'], astar['costo'])
