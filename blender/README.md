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
