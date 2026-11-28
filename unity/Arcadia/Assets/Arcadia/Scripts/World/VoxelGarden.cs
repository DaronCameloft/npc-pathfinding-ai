using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using Arcadia.Navigation;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Arcadia
{
    public sealed partial class VoxelGarden : MonoBehaviour
    {
        static readonly string[] Algorithms = { "dstar_lite", "astar", "dijkstra", "bfs", "voraz" };
        static readonly string[] AlgorithmNames = { "D* Lite", "A*", "Dijkstra", "BFS", "Voraz" };
        static readonly Color Cyan = new Color(.28f, .92f, .96f);
        static readonly Color Violet = new Color(.79f, .60f, 1f);
        static readonly Color Amber = new Color(1f, .69f, .29f);
        static readonly Objeto[] Supplies = {
            new Objeto { nombre = "Tierra", peso = 6, valor = 30 },
            new Objeto { nombre = "Piedra", peso = 10, valor = 47 },
            new Objeto { nombre = "Madera", peso = 10, valor = 47 }
        };
        static readonly int[] PackSizes = { 10, 8, 8 };
        Guid worldId = Guid.NewGuid();
        readonly List<Actor> crossing = new List<Actor>();
        readonly List<Actor> patrols = new List<Actor>();
        Scene gardenScene;
        GameObject[] gardenRoots;
        ArcadiaGame garden;
        EngineClient engine;
        RequestCancellation routeRequest, lootRequest;
        Camera view;
        CharacterController character;
        Actor companion, explorer;
        bool thirdPerson;
        float walkCycle;
        Vector3Int requestedGoal;
        VoxelPlan lastPlan;
        VoxelFlow lastFlow;
        VoxelPatrol lastPatrol;
        SeleccionBotin loot;
        Material cyan, amber, violet, ivory, leather, brass, darkFabric, skin, warmSkin;
        bool bagOpen, confirmingReset;
        int algorithm, selectedBlock, revision, edits, plannedEdits;
        float yaw, pitch, verticalVelocity, retryAt, informUntil;
        bool diagnostic, paused, routeDirty = true, structuresDirty = true;
        string error, notice;

        internal static VoxelGarden Enter(ArcadiaGame source, VoxelGarden existing)
        {
            var original = source.gameObject.scene;
            var activeRoots = Array.FindAll(original.GetRootGameObjects(), root => root.activeSelf);
            var scene = existing ? existing.gameObject.scene : SceneManager.CreateScene("ArcadiaVoxelGarden");
            SceneManager.SetActiveScene(scene);
            foreach (var root in activeRoots) root.SetActive(false);
            if (!existing)
            {
                existing = new GameObject("Jardín de Bloques").AddComponent<VoxelGarden>();
                existing.garden = source;
                existing.Initialize();
            }
            existing.gardenScene = original;
            existing.gardenRoots = activeRoots;
            existing.gameObject.SetActive(true);
            existing.SetPaused(false);
            return existing;
        }

        void Initialize()
        {
            engine = gameObject.AddComponent<EngineClient>();
            engine.BaseUrl = garden.ApiUrl;
            engine.RequestTimeoutSeconds = 4;
            materialTemplate = garden.World.LitTemplate;
            BuildLighting();
            BuildTerrain();
            cyan = Paint(Cyan, "Cian");
            amber = Paint(Amber, "Ámbar");
            violet = Paint(Violet, "Violeta");
            ivory = Paint(new Color(.94f, .91f, .77f), "Marfil");
            leather = Paint(new Color(.38f,.21f,.13f), "Cuero", true);
            brass = Paint(new Color(.83f,.58f,.23f), "Latón");
            darkFabric = Paint(new Color(.13f,.19f,.24f), "Sarga", true);
            skin = Paint(new Color(.75f,.49f,.33f), "Canela");
            warmSkin = Paint(new Color(.55f,.31f,.21f), "Cobre");
            companion = CreateActor("Compañero", cyan);
            companion.Place(CompanionSpawn);
            BuildDiagnostics();

            var player = new GameObject("Explorador", typeof(CharacterController));
            player.layer = LayerMask.NameToLayer("Ignore Raycast");
            player.transform.SetParent(transform, false);
            player.transform.position = Center(Spawn);
            character = player.GetComponent<CharacterController>();
            character.height = 1.65f;
            character.center = Vector3.up * .825f;
            character.radius = .27f;
            character.stepOffset = .22f;
            character.skinWidth = .03f;
            character.minMoveDistance = 0;
            view = new GameObject("Cámara en primera persona", typeof(Camera), typeof(AudioListener)).GetComponent<Camera>();
            view.transform.SetParent(player.transform, false);
            view.transform.localPosition = Vector3.up * 1.49f;
            view.clearFlags = CameraClearFlags.SolidColor;
            view.backgroundColor = new Color(.57f, .79f, .83f);
            view.fieldOfView = 72;
            view.nearClipPlane = .06f;
            view.farClipPlane = 95;
            explorer = CreateActor("Cartógrafa", Paint(new Color(.77f,.36f,.22f),"Arcilla"));
            explorer.Root.SetActive(false);
            yaw = 135;
            pitch = 7;
            view.transform.rotation = Quaternion.Euler(pitch, yaw, 0);
            requestedGoal = Spawn;
            Report("Explora el jardín. F3 muestra las rutas del motor.", 5f);
        }

        public void ReturnToGarden()
        {
            SceneManager.SetActiveScene(gardenScene);
            gameObject.SetActive(false);
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            foreach (var root in gardenRoots)
                if (root) root.SetActive(true);
            garden.ResumeAfterVoxel();
        }

        void SetPaused(bool value)
        {
            if (!value) { confirmingReset = false; bagOpen = false; }
            paused = value;
            Cursor.lockState = paused ? CursorLockMode.None : CursorLockMode.Locked;
            Cursor.visible = paused;
        }

        void OnDisable()
        {
            routeRequest?.Cancel();
            lootRequest?.Cancel();
            routeRequest = null;
            lootRequest = null;
            routeDirty = true;
        }

        void OnDestroy()
        {
            foreach (var resource in resources)
                if (resource) Destroy(resource);
        }

        void Update()
        {
            if (!character) return;
            if (Input.GetKeyDown(KeyCode.Escape))
            {
                SetPaused(!paused);
                return;
            }
            if (Input.GetKeyDown(KeyCode.I) && (!paused || bagOpen))
            {
                bagOpen = !bagOpen;
                SetPaused(bagOpen);
                return;
            }
            if (paused) return;
            if (Application.isFocused && Cursor.lockState != CursorLockMode.Locked)
            {
                SetPaused(true);
                return;
            }

            if (Input.GetKeyDown(KeyCode.F3)) ToggleDiagnostics();
            if (Input.GetKeyDown(KeyCode.F5))
            {
                thirdPerson = !thirdPerson;
                explorer.Root.SetActive(thirdPerson);
            }
            if (diagnostic && Input.GetKeyDown(KeyCode.F4))
            {
                algorithm = (algorithm + 1) % Algorithms.Length;
                revision++;
                routeDirty = true;
            }
            for (int i = 0; i < inventory.Length; i++)
                if (Input.GetKeyDown((KeyCode)((int)KeyCode.Alpha1 + i))) selectedBlock = i;
            float wheel = Input.mouseScrollDelta.y;
            if (wheel != 0) selectedBlock = (selectedBlock + (wheel > 0 ? -1 : 1) + inventory.Length) % inventory.Length;

            MovePlayer();
            EditBlock();
            if (CanOpenChest() && Input.GetKeyDown(KeyCode.E)) OpenChest();
            var goal = PlayerGoal();
            if (goal != requestedGoal)
            {
                requestedGoal = goal;
                routeDirty = true;
            }
            if (routeRequest == null || companion.Moving)
                companion.Tick(2.9f, allowNewEdge: routeRequest == null);
            if (routeDirty && routeRequest == null && Time.unscaledTime >= retryAt)
                StartCoroutine(Plan());
            foreach (var actor in crossing) actor.Tick(2.15f);
            foreach (var actor in patrols) actor.Tick(2.35f);
            if (diagnostic) DrawRemaining();
        }

        void MovePlayer()
        {
            yaw += Input.GetAxisRaw("Mouse X") * 2.1f;
            pitch = Mathf.Clamp(pitch - Input.GetAxisRaw("Mouse Y") * 2.1f, -88, 88);
            view.transform.rotation = Quaternion.Euler(pitch, yaw, 0);
            var rotation = Quaternion.Euler(0, yaw, 0);
            var direction = rotation * Vector3.ClampMagnitude(new Vector3(Input.GetAxisRaw("Horizontal"), 0,
                Input.GetAxisRaw("Vertical")), 1);
            if (character.isGrounded && verticalVelocity < 0) verticalVelocity = -2;
            if (character.isGrounded && Input.GetKeyDown(KeyCode.Space)) verticalVelocity = 6.7f;
            verticalVelocity -= 18 * Time.deltaTime;
            float speed = Input.GetKey(KeyCode.LeftShift) ? 6.4f : 4.5f;
            Vector3 before = character.transform.position;
            character.Move((direction * speed + Vector3.up * verticalVelocity) * Time.deltaTime);
            var eye = character.transform.position + Vector3.up * 1.49f;
            view.transform.position = eye;
            if (thirdPerson)
            {
                var offset = view.transform.rotation * new Vector3(.46f,.32f,-2.6f);
                if (Physics.SphereCast(eye,.12f,offset.normalized,out var wall,offset.magnitude,
                    Physics.DefaultRaycastLayers,QueryTriggerInteraction.Ignore))
                    offset = offset.normalized * Mathf.Max(0,wall.distance-.05f);
                view.transform.position += offset;
                explorer.Root.SetActive(offset.magnitude > .6f);
                explorer.Root.transform.SetPositionAndRotation(character.transform.position,rotation);
                Vector3 travel = character.transform.position-before;
                travel.y=0;
                walkCycle += travel.magnitude*4.8f;
                explorer.PoseStride(travel.sqrMagnitude>.000001f ? Mathf.Sin(walkCycle)*30 : 0);
            }
        }

        Vector3Int PlayerGoal()
        {
            var p = Cell(character.transform.position + Vector3.up * .05f);
            if (Walkable(p)) return p;
            if (Walkable(p + Vector3Int.down)) return p + Vector3Int.down;
            if (Walkable(requestedGoal)) return requestedGoal;
            return companion.Cell;
        }

        void TerrainChanged()
        {
            revision++;
            edits++;
            routeDirty = structuresDirty = true;
            companion.Clear();
            foreach (var actor in crossing.Concat(patrols)) actor.Root.SetActive(false);
            ClearStructures();
        }

        IEnumerator Plan()
        {
            // Let the current step finish before using its destination as the next origin.
            var token = routeRequest = new RequestCancellation();
            while (companion.Moving) yield return null;
            int version = revision;
            var goal = requestedGoal;
            bool graphs = structuresDirty;
            routeDirty = false;
            var snapshot = new
            {
                isla_ampliada = true,
                bloques = blockTypes.Keys.Concat(fixtures).Select(Coordinates).ToArray(),
                inicio = Coordinates(companion.Cell), destino = Coordinates(goal),
                algoritmo = Algorithms[algorithm], diagnostico = diagnostic, estructuras = graphs
            };
            yield return engine.PlanVoxel(worldId, snapshot, plan =>
            {
                if (version != revision) { routeDirty = true; return; }
                error = null;
                lastPlan = plan;
                plannedEdits = edits;
                companion.Follow(plan.ruta, loop: false);
                if (graphs)
                {
                    lastFlow = plan.flujo;
                    lastPatrol = plan.patrulla;
                    structuresDirty = false;
                    InstallActors(crossing, lastFlow.caminos, "Viajero", amber);
                    InstallActors(patrols, lastPatrol.circuitos, "Guardián", violet);
                    DrawStructures();
                }
                DrawSearch();
            }, failure =>
            {
                error = failure;
                routeDirty = true;
                retryAt = Time.unscaledTime + 1.5f;
            }, token);
            routeRequest = null;
        }

        void InstallActors(List<Actor> actors, int[][][] paths, string name, Material material)
        {
            for (int i = 0; i < paths.Length; i++)
            {
                if (i == actors.Count) actors.Add(CreateActor(name + " " + (i + 1), material));
                var start = paths[i][0];
                actors[i].Root.SetActive(true);
                actors[i].Place(new Vector3Int(start[0], start[1], start[2]));
                actors[i].Follow(paths[i], loop: true);
            }
            for (int i = paths.Length; i < actors.Count; i++)
            {
                actors[i].Clear();
                actors[i].Root.SetActive(false);
            }
        }

        Actor CreateActor(string name, Material material)
        {
            var root = new GameObject(name);
            root.transform.SetParent(transform, false);
            Transform Joint(string label, float x, float y)
            {
                var pivot = new GameObject(label).transform;
                pivot.SetParent(root.transform, false);
                pivot.localPosition = new Vector3(x,y,0);
                return pivot;
            }
            void Part(string label, Transform parent, float x, float y, float z,
                float width, float height, float depth, Material paint)
            {
                var part = Cube(label, parent, Vector3.zero, new Vector3(width,height,depth), paint);
                part.transform.localPosition = new Vector3(x,y,z);
            }
            bool courier = material == amber, ranger = material == violet;
            var face = ranger ? warmSkin : skin;
            var body = root.transform;
            Part("Chaqueta",body,0,.94f,0,.46f,.55f,.29f,material);
            Part("Cuello vuelto",body,0,1.21f,0,.42f,.11f,.34f,ivory);
            Part("Cinturón",body,0,.73f,0,.49f,.09f,.32f,leather);
            Part("Hebilla",body,0,.74f,.17f,.10f,.07f,.035f,brass);
            Part("Cabeza",body,0,1.46f,0,.43f,.43f,.40f,face);
            Part("Cabello",body,0,1.62f,-.025f,.45f,.13f,.41f,darkFabric);
            Part("Nuca",body,0,1.47f,-.18f,.44f,.26f,.08f,darkFabric);
            foreach (int side in new[] { -1, 1 })
            {
                Part("Ojo",body,side*.103f,1.48f,.204f,.102f,.055f,.024f,ivory);
                Part("Pupila",body,side*.09f,1.48f,.222f,.043f,.056f,.014f,darkFabric);
                Part("Ceja",body,side*.105f,1.54f,.205f,.114f,.027f,.022f,leather);
                Part("Tirante",body,side*.15f,.99f,.153f,.053f,.43f,.026f,leather);
            }
            Part("Nariz",body,0,1.41f,.218f,.075f,.08f,.067f,face);
            Part("Gorra",body,0,1.71f,0,.48f,.13f,.45f,material);
            Part("Ala",body,0,1.655f,.054f,courier ? .67f : .49f,.04f,courier ? .59f : .49f,leather);
            Part("Insignia",body,0,1.71f,.231f,.10f,.09f,.03f,brass);
            Part(courier ? "Alforja" : "Mochila",body,courier ? .20f : 0,.96f,-.20f,
                courier ? .24f : .37f,.38f,.21f,leather);
            Part("Equipo enrollado",body,0,1.14f,-.24f,.45f,.12f,.14f,ranger ? material : ivory);
            if (ranger) Part("Capa corta",body,0,1.10f,-.17f,.57f,.29f,.13f,material);
            if (!ranger && !courier) Part("Lámpara frontal",body,0,1.71f,.26f,.065f,.065f,.035f,ivory);
            var legs = new Transform[2];
            var arms = new Transform[2];
            for (int i = 0; i < 2; i++)
            {
                int side = i * 2 - 1;
                legs[i] = Joint("Cadera", side*.125f,.67f);
                Part("Pantalón",legs[i],0,-.27f,0,.224f,.54f,.25f,darkFabric);
                Part("Bota",legs[i],0,-.55f,.035f,.238f,.23f,.32f,leather);
                arms[i] = Joint("Hombro",side*.30f,1.18f);
                Part("Manga",arms[i],0,-.13f,0,.17f,.28f,.27f,material);
                Part("Antebrazo",arms[i],0,-.34f,0,.15f,.18f,.20f,face);
                Part("Guante",arms[i],0,-.46f,.015f,.16f,.10f,.22f,leather);
            }
            return new Actor(root, legs[0], legs[1], arms[0], arms[1]);
        }

        bool CanOpenChest()
        {
            Vector3 chest = chestPosition + Vector3.up * .58f;
            Vector3 eye = character.transform.position + Vector3.up * 1.49f;
            return (chest-eye).sqrMagnitude < 7f &&
                Vector3.Dot((chest-view.transform.position).normalized, view.transform.forward) > .82f;
        }

        void OpenChest()
        {
            if (lootRequest != null || loot != null) return;
            StartCoroutine(ClaimLoot());
        }

        IEnumerator ClaimLoot()
        {
            lootRequest = new RequestCancellation();
            yield return engine.VoxelLoot(Supplies, result =>
            {
                loot = result;
                chestLid.localRotation = Quaternion.Euler(-29, 0, 0);
                foreach (int item in result.optima.elegidos)
                    inventory[item] += PackSizes[item];
                Report("Suministros recogidos", 3f);
            }, _ => Report("El motor no respondió al abrir el cofre", 3f), lootRequest);
            lootRequest = null;
        }

        void Report(string message, float seconds)
        {
            notice = message;
            informUntil = Time.unscaledTime + seconds;
        }

        void ResetMap()
        {
            routeRequest?.Cancel();
            lootRequest?.Cancel();
            StopAllCoroutines();
            routeRequest = lootRequest = null;
            worldId = Guid.NewGuid();
            foreach (var pair in blockTypes.ToArray())
            {
                if (originalBlocks.TryGetValue(pair.Key, out int type) && type == pair.Value) continue;
                var block = blocks[pair.Key];
                block.SetActive(false);
                Destroy(block);
                blocks.Remove(pair.Key);
                blockTypes.Remove(pair.Key);
            }
            foreach (var pair in originalBlocks)
                if (!blockTypes.ContainsKey(pair.Key)) AddBlock(pair.Key, pair.Value);
            Array.Copy(StartingStock, inventory, inventory.Length);
            loot = null;
            chestLid.localRotation = Quaternion.identity;
            character.enabled = false;
            character.transform.position = Center(Spawn);
            character.enabled = true;
            verticalVelocity = retryAt = 0;
            yaw = 135;
            pitch = 7;
            selectedBlock = algorithm = 0;
            companion.Place(CompanionSpawn);
            requestedGoal = Spawn;
            TerrainChanged();
            edits = plannedEdits = 0;
            lastPlan = null;
            lastFlow = null;
            lastPatrol = null;
            error = null;
            SetPaused(false);
            Report("Mapa restablecido", 3);
        }

        sealed class Actor
        {
            public GameObject Root { get; }
            public Vector3Int Cell { get; private set; }
            public bool Moving => progress > 0;
            public Vector3 Position => Root.transform.position;
            public int[][] Path { get; private set; } = Array.Empty<int[]>();
            public int Next { get; private set; }
            readonly Transform left, right, leftArm, rightArm;
            float progress, wait;
            bool looping;

            public Actor(GameObject root, Transform left, Transform right, Transform leftArm, Transform rightArm)
            {
                Root = root;
                this.left = left;
                this.right = right;
                this.leftArm = leftArm;
                this.rightArm = rightArm;
            }

            public void Clear()
            {
                Path = Array.Empty<int[]>();
                Next = 0;
                progress = 0;
                Root.transform.position = Center(Cell);
                PoseStride(0);
            }

            public void Place(Vector3Int cell) { Cell = cell; Clear(); }

            public void Follow(int[][] path, bool loop)
            {
                Path = path;
                Next = 1;
                progress = 0;
                wait = 0;
                looping = loop;
            }

            public void Tick(float speed, bool allowNewEdge = true)
            {
                if (!Root.activeSelf || Path.Length < 2 || (!Moving && !allowNewEdge)) return;
                if (wait > 0) { wait -= Time.deltaTime; return; }
                if (Next >= Path.Length) return;
                Vector3 from = Center(Cell), to = Point(Path[Next]);
                Vector3 delta = to - from;
                var forward = new Vector3(delta.x, 0, delta.z);
                if (forward.sqrMagnitude > 0) Root.transform.rotation = Quaternion.LookRotation(forward);
                progress = Mathf.Min(1, progress + Time.deltaTime * speed);
                float y = delta.y > 0 ? Mathf.Clamp01(progress * 2.4f) : Mathf.Clamp01(progress * 2.4f - 1.4f);
                var position = Vector3.Lerp(from, to, progress);
                position.y = Mathf.Lerp(from.y, to.y, y);
                Root.transform.position = position;
                float stride = Mathf.Sin(progress * Mathf.PI) * (Next % 2 == 0 ? 30 : -30);
                PoseStride(stride);
                if (progress < 1) return;
                Cell = VoxelGarden.Cell(to);
                progress = 0;
                Next++;
                if (looping && Next == Path.Length)
                {
                    // Patrollers finish where they started. Travellers leave the far end before the next crossing.
                    if (Cell == VoxelGarden.Cell(Point(Path[0]))) Next = 1;
                    else
                    {
                        Cell = VoxelGarden.Cell(Point(Path[0]));
                        Root.transform.position = Center(Cell);
                        Next = 1;
                    }
                    wait = .65f;
                }
            }

            public void PoseStride(float angle)
            {
                left.localRotation = rightArm.localRotation = Quaternion.Euler(angle, 0, 0);
                right.localRotation = leftArm.localRotation = Quaternion.Euler(-angle, 0, 0);
            }
        }
    }
}
