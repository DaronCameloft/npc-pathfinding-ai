using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Arcadia
{
    public sealed partial class VoxelGarden
    {
        const int Width = 48, Height = 12, Depth = 40;
        const int Soil = 0, Stone = 1, Wood = 2, Ground = 3, Leaf = 4, Brick = 5;
        static readonly Vector3Int Spawn = new Vector3Int(4, 1, 15);
        static readonly Vector3Int CompanionSpawn = new Vector3Int(4, 1, 12);
        static readonly Vector3Int[] Posts = {
            new Vector3Int(15, 1, 5), new Vector3Int(24, 1, 5),
            new Vector3Int(24, 1, 18), new Vector3Int(15, 1, 18),
            new Vector3Int(38, 1, 8), new Vector3Int(34, 1, 31)
        };
        static readonly Color[] BlockColors = {
            new Color(.62f, .44f, .29f), new Color(.43f, .54f, .57f), new Color(.72f, .51f, .26f),
            new Color(.39f, .58f, .36f), new Color(.26f, .48f, .40f), new Color(.39f, .52f, .49f)
        };
        static readonly string[] BlockNames = { "Tierra", "Piedra", "Madera", "Césped", "Follaje", "Adoquín" };
        readonly Dictionary<Vector3Int, GameObject> blocks = new Dictionary<Vector3Int, GameObject>();
        readonly Dictionary<Vector3Int, int> blockTypes = new Dictionary<Vector3Int, int>();
        readonly HashSet<Vector3Int> fixtures = new HashSet<Vector3Int>();
        readonly List<Object> resources = new List<Object>();
        static readonly int[] StartingStock = { 12, 12, 12, 6, 0, 0 };
        readonly int[] inventory = (int[])StartingStock.Clone();
        Dictionary<Vector3Int, int> originalBlocks;
        Material[] blockMaterials;
        Material materialTemplate;
        Transform terrain;
        Transform chestLid;
        Vector3 chestPosition;

        static bool Inside(Vector3Int p) => p.x >= 0 && p.x < Width && p.y >= 0 &&
            p.y < Height && p.z >= 0 && p.z < Depth;

        static Vector3 Center(Vector3Int cell) => new Vector3(cell.x + .5f, cell.y, cell.z + .5f);
        static Vector3Int Cell(Vector3 p) => Vector3Int.FloorToInt(p);
        static int[] Coordinates(Vector3Int p) => new[] { p.x, p.y, p.z };
        static Vector3 Point(int[] p) => Center(new Vector3Int(p[0], p[1], p[2]));
        bool Solid(Vector3Int p) => blocks.ContainsKey(p) || fixtures.Contains(p);
        bool Walkable(Vector3Int p) => Inside(p) && p.y > 0 && Solid(p + Vector3Int.down)
            && !Solid(p) && !Solid(p + Vector3Int.up);

        Material Paint(Color color, string name, bool textured = false)
        {
            var material = new Material(materialTemplate) { name = name };
            var tint = color;
            if (textured)
            {
                const int size = 16;
                var texture = new Texture2D(size, size, TextureFormat.RGBA32, false)
                    { name = name, filterMode = FilterMode.Point };
                var pixels = new Color[size * size];
                for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    int noise = (x * 71 ^ y * 151 ^ x * y * 29 ^ x / 4 * 83) & 31;
                    float shade = .84f + noise / 126f;
                    if (x == 0 || y == 0) shade *= .87f;
                    pixels[y * size + x] = new Color(color.r * shade, color.g * shade, color.b * shade);
                }
                texture.SetPixels(pixels);
                texture.Apply();
                material.SetTexture("_BaseMap", texture);
                resources.Add(texture);
                tint = Color.white;
            }
            material.SetColor("_BaseColor", tint);
            material.SetFloat("_Smoothness", .08f);
            material.DisableKeyword("_EMISSION");
            resources.Add(material);
            return material;
        }

        GameObject Cube(string name, Transform parent, Vector3 position, Vector3 size, Material material, bool solid = false)
        {
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.name = name;
            cube.transform.SetParent(parent, false);
            cube.transform.position = position;
            cube.transform.localScale = size;
            cube.GetComponent<MeshRenderer>().sharedMaterial = material;
            cube.GetComponent<Collider>().enabled = solid;
            return cube;
        }

        void AddBlock(Vector3Int p, int type)
        {
            blocks.Add(p, Cube("Bloque " + p, terrain, (Vector3)p + Vector3.one * .5f,
                Vector3.one, blockMaterials[type], true));
            blockTypes.Add(p, type);
        }

        void BuildTerrain()
        {
            terrain = new GameObject("Terreno de bloques").transform;
            terrain.SetParent(transform, false);
            blockMaterials = new Material[BlockColors.Length];
            for (int i = 0; i < blockMaterials.Length; i++)
                blockMaterials[i] = Paint(BlockColors[i], "Bloque " + i, true);

            BuildFloor();

            for (int z = 3; z <= 9; z += 2)
            for (int y = 1; y <= 3; y++)
                AddBlock(new Vector3Int(7, y, z), Brick);
            for (int z = 4; z <= 8; z += 2)
                AddBlock(new Vector3Int(7, 3, z), Brick);

            // Terraces and a roofed crossing leave room for routes at different heights.
            for (int z = 11; z <= 14; z++)
            for (int x = 8; x <= 12; x++)
            {
                if (z == 11 || z == 14) AddBlock(new Vector3Int(x, 1, z), Stone);
                AddBlock(new Vector3Int(x, 3, z), Stone);
            }
            foreach (int z in new[] { 11, 14 })
            {
                AddBlock(new Vector3Int(6, 1, z), Soil);
                AddBlock(new Vector3Int(7, 1, z), Soil);
                AddBlock(new Vector3Int(7, 2, z), Soil);
                foreach (int x in new[] { 8, 12 }) AddBlock(new Vector3Int(x, 2, z), Soil);
                AddBlock(new Vector3Int(13, 1, z), Soil);
                AddBlock(new Vector3Int(13, 2, z), Soil);
                AddBlock(new Vector3Int(14, 1, z), Soil);
            }
            for (int x = 18; x <= 21; x++)
            for (int z = 9; z <= 13; z++)
            {
                AddBlock(new Vector3Int(x, 1, z), Soil);
                if (x > 18 && x < 21 && z > 9 && z < 13) AddBlock(new Vector3Int(x, 2, z), Stone);
            }
            foreach (var tree in new[] { new Vector3Int(3, 1, 19), new Vector3Int(10, 1, 19),
                new Vector3Int(13, 1, 2), new Vector3Int(23, 1, 12), new Vector3Int(26, 1, 20),
                new Vector3Int(6, 1, 28), new Vector3Int(9, 1, 34), new Vector3Int(14, 1, 27),
                new Vector3Int(18, 1, 35), new Vector3Int(24, 1, 30), new Vector3Int(43, 1, 21) })
            {
                for (int y = 0; y < 3; y++) AddBlock(tree + Vector3Int.up * y, Wood);
                for (int z = -1; z <= 1; z++)
                for (int x = -1; x <= 1; x++)
                    AddBlock(tree + new Vector3Int(x, 3, z), Leaf);
                AddBlock(tree + Vector3Int.up * 4, Leaf);
            }

            // A stepped quarry with a lookout, and an open timber market near the new patrol loop.
            for (int x = 30; x <= 44; x++)
            for (int z = 24; z <= 36; z++)
            {
                int ring = Mathf.Min(Mathf.Min(x - 30, 44 - x), Mathf.Min(z - 24, 36 - z));
                int levels = Mathf.Min(4, ring + 1);
                if (z == 31 && x <= 35) continue;
                for (int y = 1; y <= levels; y++)
                    AddBlock(new Vector3Int(x,y,z), y == levels && ring > 1 ? Ground : Stone);
            }
            foreach (int x in new[] { 31, 36 })
            foreach (int z in new[] { 4, 9 })
                for (int y = 1; y <= 3; y++) AddBlock(new Vector3Int(x,y,z), Wood);
            for (int x = 30; x <= 37; x++)
            for (int z = 3; z <= 10; z++) AddBlock(new Vector3Int(x,4,z), x % 3 == 0 ? Brick : Wood);
            originalBlocks = new Dictionary<Vector3Int, int>(blockTypes);
            var mint = Paint(new Color(.25f, .92f, .73f), "Postas");
            foreach (var post in Posts)
                Cube("Posta de patrulla", terrain, Center(post) + Vector3.up * .03f,
                    new Vector3(.72f, .055f, .72f), mint);
            var amber = Paint(new Color(.98f, .63f, .27f), "Cruce");
            for (int z = 4; z <= 8; z += 2)
            foreach (int x in new[] { 2, 12 })
                Cube("Extremo del cruce", terrain, Center(new Vector3Int(x, 1, z)) + Vector3.up * .03f,
                    new Vector3(.72f, .055f, .72f), amber);

            chestPosition = Center(new Vector3Int(6, 1, 17));
            fixtures.Add(Cell(chestPosition));
            Cube("Cofre de suministros", terrain, chestPosition + Vector3.up * .5f,
                new Vector3(.92f, 1f, .88f), blockMaterials[Wood], true);
            chestLid = Cube("Tapa del cofre", terrain, chestPosition + Vector3.up * .96f,
                new Vector3(.96f, .12f, .92f), amber).transform;

            var boundary = new GameObject("Límites de la isla").transform;
            boundary.SetParent(transform, false);
            Fence(boundary, new Vector3(-.5f, 4, Depth / 2f), new Vector3(1, 8, Depth));
            Fence(boundary, new Vector3(Width + .5f, 4, Depth / 2f), new Vector3(1, 8, Depth));
            Fence(boundary, new Vector3(Width / 2f, 4, -.5f), new Vector3(Width, 8, 1));
            Fence(boundary, new Vector3(Width / 2f, 4, Depth + .5f), new Vector3(Width, 8, 1));
            Cube("Agua", terrain, new Vector3(Width / 2f, -.65f, Depth / 2f),
                new Vector3(180, .2f, 180), Paint(new Color(.32f, .63f, .70f), "Lago"));
        }

        static void Fence(Transform parent, Vector3 position, Vector3 size)
        {
            var edge = new GameObject("Borde", typeof(BoxCollider));
            edge.transform.SetParent(parent, false);
            edge.transform.position = position;
            edge.GetComponent<BoxCollider>().size = new Vector3(size.x, Height * 3, size.z);
        }

        void BuildFloor()
        {
            // Each strip has one collider; the hit position still identifies an individual tile.
            for (int z = 0; z < Depth; z++)
            {
                bool plaza = z >= 3 && z <= 9;
                int[] ends = plaza ? new[] { 2, 13, Width } : new[] { Width };
                int start = 0;
                foreach (int end in ends)
                {
                    int length = end - start;
                    var mat = blockMaterials[plaza && start == 2 ? Brick : Ground];
                    var strip = Cube("Suelo", terrain, new Vector3(start + length * .5f, .5f, z + .5f),
                        new Vector3(length, 1, 1), mat, true);
                    var tiling = new MaterialPropertyBlock();
                    tiling.SetVector("_BaseMap_ST", new Vector4(length, 1, 0, 0));
                    strip.GetComponent<Renderer>().SetPropertyBlock(tiling);
                    for (int x = start; x < end; x++) blocks.Add(new Vector3Int(x, 0, z), strip);
                    start = end;
                }
            }
        }

        void EditBlock()
        {
            bool remove = Input.GetMouseButtonDown(0), add = Input.GetMouseButtonDown(1);
            if ((!remove && !add) || !Physics.Raycast(view.transform.position, view.transform.forward,
                    out var hit, thirdPerson ? 8.2f : 5.4f, Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore)) return;
            var eye = character.transform.position + Vector3.up * 1.49f;
            if ((eye-hit.point).sqrMagnitude > 5.4f*5.4f) return;
            if (thirdPerson && Physics.Linecast(eye,hit.point, out var obstacle, Physics.DefaultRaycastLayers,
                QueryTriggerInteraction.Ignore) && obstacle.collider != hit.collider) return;

            var target = Cell(hit.point - hit.normal * .01f);
            if (!blocks.ContainsKey(target) || hit.collider.gameObject != blocks[target]) return;
            if (remove)
            {
                if (target.y == 0 || Supports(companion, target)) return;
                int type = blockTypes[target];
                inventory[type]++;
                var block = blocks[target];
                blocks.Remove(target);
                blockTypes.Remove(target);
                block.SetActive(false);
                Destroy(block);
            }
            else
            {
                target = Cell(hit.point + hit.normal * .01f);
                var bounds = new Bounds((Vector3)target + Vector3.one * .5f, Vector3.one * .995f);
                if (!Inside(target) || blocks.ContainsKey(target) || fixtures.Contains(target) ||
                    inventory[selectedBlock] == 0 || character.bounds.Intersects(bounds) ||
                    Occupies(companion, target)) return;
                inventory[selectedBlock]--;
                AddBlock(target, selectedBlock);
            }
            TerrainChanged();
        }

        static bool Supports(Actor actor, Vector3Int target) => actor.Cell + Vector3Int.down == target;
        static bool Occupies(Actor actor, Vector3Int target) =>
            actor.Cell == target || actor.Cell + Vector3Int.up == target;

        void BuildLighting()
        {
            var sun = new GameObject("Sol del lago", typeof(Light)).GetComponent<Light>();
            sun.transform.SetParent(transform, false);
            sun.type = LightType.Directional;
            sun.transform.rotation = Quaternion.Euler(47, -30, 0);
            sun.color = new Color(1f, .94f, .79f);
            sun.intensity = 1.45f;
            sun.shadows = LightShadows.Soft;
            sun.shadowStrength = .56f;
            RenderSettings.sun = sun;
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(.62f, .74f, .79f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(.56f, .78f, .82f);
            RenderSettings.fogStartDistance = 20;
            RenderSettings.fogEndDistance = 67;
        }
    }
}
