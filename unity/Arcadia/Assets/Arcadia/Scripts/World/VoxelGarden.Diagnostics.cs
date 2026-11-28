using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;

namespace Arcadia
{
    public sealed partial class VoxelGarden
    {
        Transform routes, search;
        GameObject diagnosticRoot;
        LineRenderer companionLine;
        Material debugCyan, debugAmber, debugViolet, debugCoral, debugSearch;
        GUIStyle label, small, title, button, centered;
        static readonly Color Ink = new Color(.04f, .10f, .12f, .90f);
        static readonly Color Paper = new Color(.94f, .97f, .91f);

        void BuildDiagnostics()
        {
            diagnosticRoot = new GameObject("Vista del motor");
            diagnosticRoot.transform.SetParent(transform, false);
            routes = new GameObject("Cruces, corte y patrulla").transform;
            routes.SetParent(diagnosticRoot.transform, false);
            search = new GameObject("Expansiones de la última búsqueda").transform;
            search.SetParent(diagnosticRoot.transform, false);
            debugCyan = Emissive(Cyan);
            debugAmber = Emissive(Amber);
            debugViolet = Emissive(Violet);
            debugCoral = Emissive(new Color(1, .26f, .22f));
            debugSearch = Emissive(new Color(.17f, .48f, .57f));
            companionLine = Line(diagnosticRoot.transform, "Ruta restante del compañero", debugCyan, .075f);
            diagnosticRoot.SetActive(false);
        }

        void ToggleDiagnostics()
        {
            diagnostic = !diagnostic;
            diagnosticRoot.SetActive(diagnostic);
            if (diagnostic) routeDirty = true;
        }

        Material Emissive(Color color)
        {
            var material = Paint(color, "Trazo del motor");
            material.EnableKeyword("_EMISSION");
            material.SetColor("_EmissionColor", color * .72f);
            return material;
        }

        static LineRenderer Line(Transform root, string name, Material material, float width)
        {
            var line = new GameObject(name).AddComponent<LineRenderer>();
            line.transform.SetParent(root, false);
            line.sharedMaterial = material;
            line.widthMultiplier = width;
            line.numCapVertices = 2;
            line.shadowCastingMode = ShadowCastingMode.Off;
            line.receiveShadows = false;
            return line;
        }

        static void SetPath(LineRenderer line, Vector3[] points)
        {
            line.positionCount = points.Length;
            line.SetPositions(points);
        }

        void DrawRemaining()
        {
            if (companion.Next >= companion.Path.Length)
            {
                companionLine.positionCount = 0;
                return;
            }
            const float height = .17f;
            companionLine.positionCount = companion.Path.Length - companion.Next + 1;
            companionLine.SetPosition(0, companion.Position + Vector3.up * height);
            for (int i = companion.Next; i < companion.Path.Length; i++)
                companionLine.SetPosition(i - companion.Next + 1, Point(companion.Path[i]) + Vector3.up * height);
        }

        static void ClearChildren(Transform parent)
        {
            foreach (Transform child in parent)
            {
                child.gameObject.SetActive(false);
                Destroy(child.gameObject);
            }
        }

        void ClearStructures()
        {
            ClearChildren(routes);
            ClearChildren(search);
            companionLine.positionCount = 0;
        }

        void DrawStructures()
        {
            ClearChildren(routes);
            foreach (var path in lastFlow.caminos)
                SetPath(Line(routes, "Camino disjunto", debugAmber, .065f),
                    path.Select(p => Point(p) + Vector3.up * .08f).ToArray());
            foreach (var path in lastPatrol.arbol)
                SetPath(Line(routes, "Tramo del bosque mínimo", debugViolet, .055f),
                    path.Select(p => Point(p) + Vector3.up * .12f).ToArray());
            foreach (var cell in lastFlow.corte)
            {
                var p = Point(cell) + Vector3.up * .045f;
                SetPath(Line(routes, "Corte mínimo", debugCoral, .075f), new[] {
                    p + new Vector3(-.32f, 0, -.32f), p + new Vector3(.32f, 0, .32f) });
                SetPath(Line(routes, "Corte mínimo", debugCoral, .075f), new[] {
                    p + new Vector3(-.32f, 0, .32f), p + new Vector3(.32f, 0, -.32f) });
            }
        }

        void DrawSearch()
        {
            ClearChildren(search);
            foreach (var node in lastPlan.nodos.Take(180))
                Cube("Nodo expandido", search, Point(node) + Vector3.up * .025f,
                    new Vector3(.22f, .025f, .22f), debugSearch);
        }

        void SetupGui()
        {
            if (label != null) return;
            label = new GUIStyle(GUI.skin.label) { fontSize = 16, normal = { textColor = Paper } };
            small = new GUIStyle(label) { fontSize = 13 };
            title = new GUIStyle(label) { fontSize = 24, fontStyle = FontStyle.Bold };
            centered = new GUIStyle(small) { alignment = TextAnchor.MiddleCenter };
            button = new GUIStyle(GUI.skin.button) { fontSize = 16, fontStyle = FontStyle.Bold };
        }

        static void Fill(Rect area, Color color)
        {
            Color previous = GUI.color;
            GUI.color = color;
            GUI.DrawTexture(area, Texture2D.whiteTexture);
            GUI.color = previous;
        }

        void OnGUI()
        {
            if (!character) return;
            SetupGui();
            float scale = Mathf.Clamp(Mathf.Min(Screen.width / 1000f, Screen.height / 620f), .60f, 1.5f);
            var previous = GUI.matrix;
            GUI.matrix = Matrix4x4.Scale(new Vector3(scale, scale, 1));
            float w = Screen.width / scale, h = Screen.height / scale;
            float x = w / 2, y = h / 2;
            if (bagOpen) DrawBag(w,h);
            else if (paused) DrawPause(w, h);
            else
            {
                Fill(new Rect(x - 6, y - 1, 12, 2), Paper);
                Fill(new Rect(x - 1, y - 6, 2, 12), Paper);
                DrawInventory(x, h);
                if (CanOpenChest() && loot == null)
                    DrawNotice(x, y + 21, "E   Abrir cofre");
                if (Time.unscaledTime < informUntil) DrawNotice(x, h - 114, notice);
                if (diagnostic) DrawDiagnosticPanel();
            }
            GUI.matrix = previous;
        }

        void DrawInventory(float x, float h)
        {
            const int width = 58, gap = 5;
            float start = x - (inventory.Length * (width + gap) - gap) * .5f;
            DrawNotice(x,h-106,BlockNames[selectedBlock] + "   ·   I  Mochila");
            for (int i = 0; i < inventory.Length; i++)
            {
                var rect = new Rect(start + i * (width + gap), h - 74, width, 54);
                Fill(rect, i == selectedBlock ? new Color(.14f, .28f, .30f, .96f) : Ink);
                if (i == selectedBlock) Fill(new Rect(rect.x, rect.y, width, 2), Cyan);
                GUI.DrawTexture(new Rect(rect.x+12,rect.y+4,35,35), ItemIcon(i));
                GUI.Label(new Rect(rect.x+4,rect.y+2,16,18), (i+1).ToString(), small);
                GUI.Label(new Rect(rect.x+20,rect.y+32,36,20), "×"+inventory[i], centered);
            }
        }

        readonly Texture2D[] icons = new Texture2D[BlockNames.Length];

        Texture2D ItemIcon(int type)
        {
            if (icons[type]) return icons[type];
            const int size = 40;
            var texture = new Texture2D(size,size,TextureFormat.RGBA32,false) { filterMode = FilterMode.Point };
            var tile = (Texture2D)blockMaterials[type].GetTexture("_BaseMap");
            var pixels = new Color[size*size];
            for (int y=0; y<size; y++)
            for (int x=0; x<size; x++)
            {
                float dx = x-19.5f, dy = y-15, rise = Mathf.Abs(dx)*.52f;
                if (Mathf.Abs(dx)>17 || dy<rise-12 || dy>22-rise) continue;
                float shade = dy>=4+rise ? 1.16f : dx<0 ? .81f : .62f;
                Color c = tile.GetPixel(x%tile.width, (int)(y+rise)%tile.height)*shade;
                c.a=1;
                pixels[y*size+x]=c;
            }
            texture.SetPixels(pixels);
            texture.Apply();
            resources.Add(texture);
            return icons[type]=texture;
        }

        void DrawBag(float w, float h)
        {
            Fill(new Rect(0,0,w,h), new Color(.025f,.06f,.08f,.70f));
            float x=w/2-226, y=h/2-156;
            Fill(new Rect(x,y,452,312), Ink);
            Fill(new Rect(x,y,452,3), Cyan);
            GUI.Label(new Rect(x+22,y+15,220,40),"Mochila de campo",title);
            GUI.Label(new Rect(x+22,y+54,405,24),"Selecciona un material para equiparlo.", small);
            for(int i=0;i<inventory.Length;i++)
            {
                var slot=new Rect(x+22+(i%3)*138,y+84+(i/3)*57,132,50);
                Fill(slot,i==selectedBlock ? new Color(.17f,.34f,.34f) : new Color(.10f,.18f,.20f));
                GUI.DrawTexture(new Rect(slot.x+5,slot.y+6,37,37),ItemIcon(i));
                GUI.Label(new Rect(slot.x+45,slot.y+3,84,23),BlockNames[i],small);
                GUI.Label(new Rect(slot.x+45,slot.y+24,79,21),"×"+inventory[i],small);
                if(GUI.Button(slot,GUIContent.none,GUIStyle.none)) selectedBlock=i;
            }
            GUI.Label(new Rect(x+22,y+209,405,24),"Cantería   ·   2 piedras → 1 adoquín",label);
            GUI.enabled=inventory[Stone]>=2;
            if(GUI.Button(new Rect(x+22,y+253,195,38),"Fabricar adoquín",button))
            { inventory[Stone]-=2; inventory[Brick]++; }
            GUI.enabled=true;
            if(GUI.Button(new Rect(x+233,y+253,195,38),"Equipar y volver",button)) SetPaused(false);
        }

        void DrawNotice(float x, float y, string value)
        {
            float width = centered.CalcSize(new GUIContent(value)).x + 25;
            var rect = new Rect(x - width / 2, y, width, 28);
            Fill(rect, Ink);
            GUI.Label(rect, value, centered);
        }

        void DrawPause(float w, float h)
        {
            Fill(new Rect(0, 0, w, h), new Color(.02f, .065f, .08f, .64f));
            float left = (w - 390) / 2;
            float top = h / 2 - 178;
            Fill(new Rect(left, top, 390, 356), Ink);
            Fill(new Rect(left, top, 390, 3), Cyan);
            GUI.Label(new Rect(left + 22, top + 17, 344, 39), "Jardín de Bloques", title);
            GUI.Label(new Rect(left + 22, top + 68, 346, 24), "WASD  Moverse · Espacio  Saltar · Mayús  Correr", small);
            GUI.Label(new Rect(left + 22, top + 94, 346, 24), "Clic izq.  Picar · Clic der.  Colocar · 1–6  Elegir", small);
            GUI.Label(new Rect(left + 22, top + 120, 346, 24), "E  Cofre · F3  Ver rutas · F4  Cambiar algoritmo", small);
            GUI.Label(new Rect(left + 22, top + 141, 346, 22), "I  Mochila y cantería · F5  Cambiar cámara", small);
            if (confirmingReset)
            {
                GUI.Label(new Rect(left+22,top+166,346,50),"Se reiniciarán tus construcciones y tu inventario.",small);
                if(GUI.Button(new Rect(left+22,top+226,346,42),"Restablecer ahora",button)) ResetMap();
                if(GUI.Button(new Rect(left+22,top+282,346,42),"Cancelar",button)) confirmingReset=false;
                return;
            }
            if (GUI.Button(new Rect(left + 22, top + 166, 346, 42), "Continuar", button)) SetPaused(false);
            if (GUI.Button(new Rect(left + 22, top + 220, 346, 42), "Restablecer mapa", button)) confirmingReset=true;
            if (GUI.Button(new Rect(left + 22, top + 274, 346, 42), "Volver a Arcadia", button)) ReturnToGarden();
        }

        void DrawDiagnosticPanel()
        {
            const int x = 18, y = 18, w = 366;
            int height = loot != null ? 235 : 207;
            Fill(new Rect(x, y, w, height), Ink);
            Fill(new Rect(x, y, w, 2), Cyan);
            GUI.Label(new Rect(x + 12, y + 6, w - 24, 33), "Navegación", title);
            GUI.Label(new Rect(x + w - 50, y + 11, 38, 20), "F3", centered);
            string status = error != null ? "Motor sin respuesta · reintentando" :
                routeRequest != null || edits != plannedEdits ? "Recalculando…" :
                lastPlan == null ? "Conectando…" : !lastPlan.costo.HasValue ? "Sin ruta" :
                (lastPlan.reparacion ? "Reparación incremental" : "Búsqueda inicial / completa");
            DiagnosticRow(y + 43, Cyan, AlgorithmNames[algorithm] + " · " + status);
            if (lastPlan != null)
                GUI.Label(new Rect(x + 26, y + 67, w - 35, 20),
                    $"{lastPlan.expandidos} nodos · {lastPlan.tiempo_ms:0.00} ms · costo {lastPlan.costo?.ToString("0") ?? "—"}", small);
            Fill(new Rect(x+12,y+94,w-24,1),new Color(.26f,.39f,.40f));
            DiagnosticRow(y + 102, Amber, lastFlow == null ? "Edmonds-Karp · calculando" :
                $"Edmonds-Karp · {lastFlow.valor} cruces · {lastFlow.aumentos.Length} aumentos");
            DiagnosticRow(y + 125, new Color(1, .26f, .22f), $"Corte mínimo · {lastFlow?.corte.Length ?? 0} celdas");
            DiagnosticRow(y + 148, Violet, lastPatrol == null ? "Kruskal · calculando" :
                $"Kruskal · {lastPatrol.arbol.Length} tramos · {lastPatrol.componentes} componentes");
            if (loot != null)
                GUI.Label(new Rect(x + 12, y + 171, w - 24, 22),
                    $"Mochila 0/1 · óptima {loot.optima.valor} · voraz {loot.voraz.valor} · {loot.optima.peso}/{loot.capacidad} kg", small);
            GUI.Label(new Rect(x + 12, y + height - 26, w - 24, 20), "F3  Ocultar    F4  Cambiar búsqueda", small);
        }

        void DiagnosticRow(int y, Color color, string text)
        {
            Fill(new Rect(30, y + 8, 8, 8), color);
            GUI.Label(new Rect(44, y, 320, 24), text, small);
        }
    }
}
