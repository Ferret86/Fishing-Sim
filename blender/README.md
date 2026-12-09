# Blender-Pipeline (Fishing-Sim)

Alle Modelle werden prozedural mit `bpy` (Blender als Python-Modul) erzeugt – reproduzierbar, ohne Handarbeit.

```
pip install bpy numpy pillow scipy
python textures.py textures      # tilebare PBR-Texturen (albedo/normal/rough/metal)
python gen_fish.py               # 13 Fischarten
python gen_props.py              # Steg, Boot, Stand, Angel, Bäume, Felsen, Muscheln ...
```

Ausgabe: `../assets/models/*.glb` (+ `_LOD1/_LOD2`), `../assets/fbx/*.fbx`, Vorschauen in `previews/`.

## Konventionen (Unity / Unreal / Godot)
- Einheiten: Meter, Z-up in Blender; glTF/GLB ist Y-up (Exporter wandelt um). Modell-Front = −Y (Blender) = +Z (glTF).
- Pivot am Boden bzw. Modellmittelpunkt, Skalierung angewendet.
- Namen: `SM_` StaticMesh, `UCX_<Name>` Kollisionsboxen (Unreal-konform; Unity/Godot: als Collider nutzen).
- Materialien: Principled BSDF → glTF PBR (BaseColor, Normal, ORM-artig Rough/Metal), Alpha-Clip für Laub.
- LODs: `_LOD1` (35 %), `_LOD2` (12 %) via Decimate.

## Optimierung für das Web-Spiel
Die Rohdaten (`assets/`, `blender/textures/`) sind groß (~600 MB) und nicht im Repo. Für das Spiel werden sie komprimiert nach `public/assets/models/`:

```
npx gltf-transform optimize assets/models/X.glb public/assets/models/X.glb \
    --compress meshopt --texture-compress webp --texture-size 512
```
Ergebnis: ~14 MB gesamt (meshopt-Geometrie, WebP-Texturen 256–1024 px, Fische mit LOD2 ≈ 1,8k Tris, Felsen 1,3k Tris).
Im Spiel (`public/js/assets.js`) werden Bäume/Felsen instanziert (1 Drawcall je Teilmesh); fehlt ein Modell, greift der prozedurale Fallback.

## Natur-Assets (Foliage)
`foliage.py` zeichnet supersampled Alpha-Atlanten (Nadelzweig, Birkenlaub, Farn, Gras, Seegras, Schilf) und Gelände-Detailtexturen (`python foliage.py x terrain public/assets/tex`).
`gen_nature.py` baut daraus Kiefern/Birken (LOD0 ≈ 2k, LOD1 ≈ 0,5k Tris, plus gerenderte Impostor-Texturen für die Ferne), Strauch, Farn, Gras, Schilf, Seegras, Kelp, Felsen – mit radialen Custom-Normalen für weiches Licht.
Im Spiel: Bäume werden nach Entfernung in drei Stufen gezeichnet (Nah/Mittel/Impostor), Unterwuchs und Seegras instanziert, Gelände nutzt Detail-Splatting (Gras/Waldboden/Fels/Sand).

Hinweis: Modelle mit Gelenk-Pivots (SM_Angler) ohne Quantisierung optimieren: `--compress false --flatten false --join false`, sonst verschieben sich die Pivots.
