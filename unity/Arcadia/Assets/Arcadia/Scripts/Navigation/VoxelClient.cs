using System;
using System.Collections;

namespace Arcadia.Navigation
{
    public sealed class VoxelPlan
    {
        public int[][] ruta, nodos;
        public double? costo;
        public int expandidos;
        public double tiempo_ms;
        public bool reparacion;
        public VoxelFlow flujo;
        public VoxelPatrol patrulla;
    }

    public sealed class VoxelFlow
    {
        public int valor;
        public int[][][] caminos, aumentos;
        public int[][] corte;
        public double tiempo_ms;
    }

    public sealed class VoxelPatrol
    {
        public int[][][] arbol, circuitos;
        public int componentes;
        public double costo;
    }

    public sealed partial class EngineClient
    {
        public IEnumerator PlanVoxel(Guid world, object snapshot, Action<VoxelPlan> success,
            Action<string> failure, RequestCancellation token)
            => GraphRequest("/voxeles/" + world, snapshot, success, failure, token);

        public IEnumerator VoxelLoot(Objeto[] supplies, Action<SeleccionBotin> success, Action<string> failure,
            RequestCancellation token) =>
            GraphRequest("/botin", new { capacidad = 20, objetos = supplies }, success, failure, token);
    }
}
