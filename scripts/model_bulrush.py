"""Author a single vertex-coloured clump of bulrushes for both Genesis renderers."""
import json
import math
import random
from pathlib import Path

import bpy
from mathutils import Vector


def export_clump(project):
    rng = random.Random(2081)
    vertices, faces, colors = [], [], []

    def point(position, color):
        vertices.append(tuple(position))
        colors.append(color)
        return len(vertices) - 1

    def stalk(origin, lean, height, profile, tint):
        previous = []
        for fraction, radius in profile:
            axis = origin + lean * fraction ** 1.7 + Vector((0, 0, height * fraction))
            ring = []
            for j in range(6):
                angle = j * math.tau / 6
                ring.append(point(axis + Vector((math.cos(angle) * radius, math.sin(angle) * radius, 0)), tint))
            if previous:
                for j in range(6):
                    k = (j + 1) % 6
                    faces.extend([(previous[j], previous[k], ring[k]), (previous[j], ring[k], ring[j])])
            previous = ring

    for n in range(6):
        angle = n * 2.39996
        origin = Vector((math.cos(angle) * rng.uniform(.1, .38), math.sin(angle) * rng.uniform(.1, .38), 0))
        height = rng.uniform(.82, 1.44)
        lean = Vector((rng.uniform(-.12, .12), rng.uniform(-.12, .12), 0))
        stalk(origin, lean, height, [(0,.012), (.65,.009), (1,.003)], (.21,.27,.078))
        stalk(origin, lean, height, [(.71,.009), (.735,.029), (.88,.027), (.90,.005)], (.125,.060,.028))
        for leaf in range(5):
            turn = angle + leaf * 2.39996 + rng.uniform(-.25,.25)
            out = Vector((math.cos(turn), math.sin(turn), 0))
            side = Vector((-out.y, out.x, 0))
            reach, top = rng.uniform(.18,.52), rng.uniform(.43,.99)
            tint = rng.choice([(.12,.21,.066),(.17,.25,.078),(.25,.29,.10),(.33,.30,.13)])
            last = []
            for t, width in [(0,.016), (.4,.026), (.74,.020), (1,.001)]:
                centre = origin + out * reach * t ** 1.6 + Vector((0,0,top * (1.65*t-.65*t*t)))
                row = [point(centre + side * width * k + out * (.008 if k == 0 else 0),
                             tuple(v * (.66 + t*.34) for v in tint)) for k in (-1,0,1)]
                if last:
                    for j in (0,1):
                        faces.extend([(last[j],last[j+1],row[j+1]), (last[j],row[j+1],row[j])])
                last = row

    mesh = bpy.data.meshes.new("Bulrush stand")
    mesh.from_pydata(vertices, [], faces)
    mesh.validate()
    mesh.update()
    color = mesh.color_attributes.new(name="Reed pigments", type="FLOAT_COLOR", domain="POINT")
    for index, tint in enumerate(colors):
        color.data[index].color = (*tint, 1)
    obj = bpy.data.objects.new("Genesis riparian bulrush", mesh)
    bpy.context.scene.collection.objects.link(obj)
    # Y-up, right handed on disk. Unity reflects Z and reverses the winding on import.
    packed = {"positions": [round(v,4) for vert in mesh.vertices for v in (vert.co.x, vert.co.z, -vert.co.y)],
              "colors": [round(v,4) for item in color.data for v in item.color[:3]],
              "indices": [v for tri in mesh.polygons for v in tri.vertices]}
    for target in (project/"components/assets/Bulrush.json",
                   project.parent/"Genesis Unity/Assets/Resources/Genesis/Bulrush.json"):
        target.write_text(json.dumps(packed,separators=(",",":")),encoding="utf-8")
    print(f"Exported {len(mesh.vertices)} vertices and {len(mesh.polygons)} triangles")


if __name__ == "__main__":
    export_clump(Path(__file__).resolve().parents[1])
