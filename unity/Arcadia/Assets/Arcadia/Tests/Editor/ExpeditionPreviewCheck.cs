using System;
using System.Linq;
using System.Reflection;
using Arcadia.Navigation;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.UI;
using State = UnityEditor.SessionState;

namespace Arcadia.Editor
{
    [InitializeOnLoad]
    public static class ExpeditionPreviewCheck
    {
        const string Key = "Arcadia.ExpeditionCheck";
        static int phase;
        static double deadline;
        static VoxelGarden world;
        static ArcadiaGame garden;
        static readonly BindingFlags Flags = BindingFlags.Instance | BindingFlags.NonPublic;
        static ExpeditionPreviewCheck() { if (State.GetInt(Key,0)>0) Arm(); }
        public static void Run()
        {
            EditorSceneManager.OpenScene("Assets/Arcadia/Scenes/ArcadiaGarden.unity");
            State.SetInt(Key,1);
            Arm();
            EditorApplication.EnterPlaymode();
        }
        static void Arm()
        {
            deadline = EditorApplication.timeSinceStartup + 70;
            EditorApplication.update -= Check;
            EditorApplication.update += Check;
        }
        static T Field<T>(string name) => (T)typeof(VoxelGarden).GetField(name,Flags).GetValue(world);
        static void Call(string name, params object[] args) => typeof(VoxelGarden).GetMethod(name,Flags).Invoke(world,args);
        static void Assert(bool value, string message) { if (!value) throw new Exception(message); }
        static void Check()
        {
            try
            {
                if (EditorApplication.timeSinceStartup > deadline) throw new TimeoutException("Fase "+phase);
                if (!EditorApplication.isPlaying)
                {
                    if (State.GetInt(Key,0)!=2 || EditorApplication.isPlayingOrWillChangePlaymode) return;
                    State.EraseInt(Key);
                    EditorApplication.update -= Check;
                    var report=BuildPipeline.BuildPlayer(new[]{"Assets/Arcadia/Scenes/ArcadiaGarden.unity"},
                        "Builds/ArcadiaExpedition/Arcadia.exe",BuildTarget.StandaloneWindows64,BuildOptions.None);
                    Assert(report.summary.result==UnityEditor.Build.Reporting.BuildResult.Succeeded,"Compilación fallida");
                    Debug.Log("EXPEDITION_BUILD_OK");
                    EditorApplication.Exit(0);
                    return;
                }
                if (phase==0)
                {
                    garden=UnityEngine.Object.FindAnyObjectByType<ArcadiaGame>();
                    if (!garden || !garden.Online) return;
                    UnityEngine.Object.FindObjectsByType<Button>().Single(b=>b.name=="Mundo de bloques").onClick.Invoke();
                    world=UnityEngine.Object.FindAnyObjectByType<VoxelGarden>();
                    Assert(world && world.transform.Find("Compañero/Cabeza"),"Modelo del compañero");
                    phase++;
                }
                else if (phase==1 && Field<VoxelPatrol>("lastPatrol")!=null)
                {
                    if (SystemInfo.graphicsDeviceType != UnityEngine.Rendering.GraphicsDeviceType.Null)
                        CaptureCharacter();
                    Assert(Field<VoxelPatrol>("lastPatrol").arbol.Length==5,"Seis postas conectadas");
                    Assert(Field<VoxelFlow>("lastFlow").valor==3,"Arcos abiertos");
                    Call("AddBlock",new Vector3Int(7,1,6),1);
                    Call("TerrainChanged");
                    Call("OpenChest");
                    phase++;
                }
                else if (phase==2 && Field<SeleccionBotin>("loot")!=null && Field<int>("plannedEdits")==1)
                {
                    Assert(Field<VoxelFlow>("lastFlow").valor==2,"Bloqueo efectivo");
                    Assert(Field<int[]>("inventory")[1]>12,"Botín recibido");
                    Call("ResetMap");
                    phase++;
                }
                else if (phase==3 && Field<VoxelFlow>("lastFlow")!=null)
                {
                    Assert(Field<VoxelFlow>("lastFlow").valor==3,"Restablecimiento del cruce");
                    Assert(Field<int[]>("inventory").SequenceEqual(new[]{12,12,12,6,0,0}),"Inventario inicial");
                    Assert(Field<SeleccionBotin>("loot")==null,"Cofre restaurado");
                    world.ReturnToGarden();
                    Assert(garden.gameObject.activeSelf,"Retorno a Arcadia");
                    Debug.Log("EXPEDITION_PLAY_OK");
                    phase++;
                    State.SetInt(Key,2);
                    EditorApplication.ExitPlaymode();
                }
            }
            catch(Exception e)
            {
                State.EraseInt(Key);
                Debug.LogException(e);
                EditorApplication.Exit(1);
            }
        }

        static void CaptureCharacter()
        {
            var actor = world.transform.Find("Compañero");
            var camera = new GameObject("Captura temporal", typeof(Camera)).GetComponent<Camera>();
            camera.CopyFrom(Field<Camera>("view"));
            camera.transform.position = actor.position + actor.rotation * new Vector3(1.25f,1.48f,3.1f);
            camera.transform.LookAt(actor.position + Vector3.up*.95f);
            camera.fieldOfView=42;
            var target = RenderTexture.GetTemporary(800,600,24);
            var previous = RenderTexture.active;
            camera.targetTexture=target;
            camera.Render();
            RenderTexture.active=target;
            var bitmap=new Texture2D(800,600,TextureFormat.RGB24,false);
            bitmap.ReadPixels(new Rect(0,0,800,600),0,0);
            bitmap.Apply();
            System.IO.File.WriteAllBytes("Logs/expedition-character.png",bitmap.EncodeToPNG());
            RenderTexture.active=previous;
            camera.targetTexture=null;
            RenderTexture.ReleaseTemporary(target);
            UnityEngine.Object.Destroy(bitmap);
            UnityEngine.Object.Destroy(camera.gameObject);
        }
    }
}
