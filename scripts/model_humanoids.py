"""Build the articulated Genesis figure in Blender and export its runtime meshes."""
import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector


ROOT = Path(__file__).resolve().parents[1]
COLORS = {
    "wool": ("a9a49b", 1),
    "seam": ("d2c8b4", .62),
    "lining": ("555659", .18),
    "skin": ("e0b290", 0),
    "face": ("ffffff", 1),
    "cheek": ("e7c4ae", 1),
    "hair": ("463329", 0),
    "eye": ("34302b", 0),
    "lip": ("b97d76", .54),
    "hide": ("594638", 0),
    "edge": ("9b7e5a", 0),
    "boot": ("392e28", 0),
    "sole": ("292723", 0),
    "brass": ("b49b71", 0),
    "iron": ("8a9394", .37),
    "iron_edge": ("c1c6bd", 0),
    "wood": ("96816b", .84),
}


def linear(channel):
    value = channel / 255
    return value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4


PAINT = {name: (*[linear(int(rgb[i:i+2], 16)) for i in (0, 2, 4)], dye)
         for name, (rgb, dye) in COLORS.items()}


class Part:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.paint = []

    def append(self, points, faces, paint):
        start = len(self.vertices)
        self.vertices.extend(points)
        self.faces.extend([tuple(start + i for i in face) for face in faces])
        self.paint.extend([paint] * len(points) if isinstance(paint, str) else paint)

    def shell(self, sections, paint, sides=12, folds=0, closed=True):
        """Loft horizontal sections given as (height, half width, depth, center y)."""
        points = []
        for row, (z, x, y, front) in enumerate(sections):
            for i in range(sides):
                angle = i * math.tau / sides
                fold = 1 + folds * (math.cos(5 * angle + row * .8) + .42 * math.sin(3 * angle - row))
                points.append((x * math.cos(angle) * fold, front + y * math.sin(angle) * fold, z))
        faces = [tuple(reversed(range(sides)))] if closed else []
        for k in range(len(sections) - 1):
            for i in range(sides):
                a, b = k * sides + i, k * sides + (i + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        if closed:
            faces.append(tuple(range(len(points) - sides, len(points))))
        self.append(points, faces, paint)

    def oval(self, center, dims, paint, slices=8, rows=4, lean=0):
        bm = bmesh.new()
        matrix = (Matrix.Translation(Vector(center)) @ Matrix.Rotation(lean, 4, 'Y')
                  @ Matrix.Diagonal((*dims, 1)))
        bmesh.ops.create_uvsphere(bm, u_segments=slices, v_segments=rows,
                                 radius=1, matrix=matrix)
        bm.verts.index_update()
        self.append([tuple(v.co) for v in bm.verts],
                    [tuple(v.index for v in f.verts) for f in bm.faces], paint)
        bm.free()

    def ribbon(self, path, width, paint):
        points = []
        for i, point in enumerate(path):
            tangent = Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(0, i - 1)])
            side = Vector((tangent.z, 0, -tangent.x)).normalized() * (width / 2)
            points.extend([tuple(Vector(point) + side), tuple(Vector(point) - side)])
        self.append(points, [(i, i + 2, i + 3, i + 1) for i in range(0, len(points) - 2, 2)], paint)

    def mesh(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        natural = mesh.color_attributes.new(name="Material color", type='FLOAT_COLOR', domain='POINT')
        dye = mesh.color_attributes.new(name="Faction dye", type='FLOAT_COLOR', domain='POINT')
        for i, color in enumerate(self.paint):
            r, g, b, tint = PAINT[color]
            natural.data[i].color = (r, g, b, 1)
            dye.data[i].color = (tint, tint, tint, 1)
        for poly in mesh.polygons:
            poly.use_smooth = True
        mesh.calc_loop_triangles()
        return mesh

    @staticmethod
    def export(mesh):
        # Blender is Z-up with its front toward -Y. The browser is Y-up with front -Z.
        def vector_data(vectors):
            return [round(value, 5) for x, y, z in vectors for value in (x, z, y)]
        return {
            "positions": vector_data(v.co for v in mesh.vertices),
            "normals": vector_data(v.normal for v in mesh.vertices),
            "colors": [round(value, 5) for color, dye in zip(mesh.color_attributes["Material color"].data,
                                                             mesh.color_attributes["Faction dye"].data)
                       for value in (*color.color[:3], dye.color[0])],
            "triangles": [i for t in mesh.loop_triangles for i in (t.vertices[0], t.vertices[2], t.vertices[1])],
        }


def tailored_coat():
    coat = Part()
    coat.shell([(-.43,.218,.129,0),(-.35,.233,.139,.006),(-.24,.210,.131,0),
                (-.13,.177,.124,0),(.02,.189,.144,-.004),(.15,.236,.155,-.008),
                (.26,.256,.138,.004),(.318,.206,.119,.009),(.353,.097,.080,.003)], "wool", folds=.053)
    coat.shell([(-.429,.234,.142,0),(-.407,.236,.145,0)], "lining", closed=False)
    coat.shell([(-.179,.205,.150,0),(-.102,.202,.150,0)], "hide", closed=False)
    coat.shell([(.299,.112,.095,0),(.342,.109,.094,0),(.372,.087,.073,0)], "lining", closed=False)
    coat.shell([(.336,.075,.069,.004),(.437,.069,.070,.004)], "lining", sides=10)
    coat.ribbon([(-.163,-.117,.272),(-.083,-.162,.15),(.038,-.166,.064),
                 (.096,-.149,-.055),(.119,-.161,-.143)], .041, "hide")
    coat.ribbon([(.085,-.145,.242),(.056,-.172,.188),(.069,-.165,.107)], .013, "seam")
    coat.oval((.017,-.154,-.141),(.051,.016,.038),"brass",8,3)
    coat.oval((.017,-.168,-.141),(.028,.010,.019),"hide",8,3)
    return coat


def head():
    skull = Part()
    skull.shell([(-.151,.042,.048,-.033),(-.122,.075,.071,-.019),
                 (-.074,.098,.089,.001),(-.027,.112,.102,.001),
                 (.024,.114,.103,.004),(.077,.112,.102,.005),
                 (.127,.095,.088,.009),(.163,.050,.051,.018)], "face", sides=14)
    skull.oval((0,-.099,-.012),(.025,.043,.043),"cheek",8,4)
    skull.oval((0,-.119,-.042),(.029,.022,.016),"cheek",8,4)
    skull.oval((0,-.092,-.088),(.034,.009,.007),"lip",8,4)
    for side in (-1, 1):
        skull.oval((side*.108,-.003,-.027),(.019,.024,.035),"cheek",8,3,side*-.15)
        skull.oval((side*.046,-.091,.022),(.018,.009,.009),"eye",8,3)
        skull.oval((side*.047,-.094,.039),(.028,.009,.007),"hair",8,3,side*-.15)
    skull.shell([(.084,.118,.105,.010),(.117,.111,.105,.012),
                 (.154,.088,.090,.017),(.175,.044,.050,.026),
                 (.182,.005,.008,.029)], "hair", sides=14, folds=.037)
    return skull


def arm():
    limb = Part()
    limb.shell([(-.451,.058,.063,-.012),(-.365,.072,.066,-.003),
                (-.305,.075,.075,0),(-.201,.087,.079,.006),(-.11,.104,.093,.005),
                (-.03,.102,.091,.003),(.043,.064,.056,.003)], "wool", sides=10, folds=.063)
    limb.shell([(-.546,.053,.056,-.015),(-.464,.068,.072,-.011),(-.419,.074,.075,-.009)], "hide", sides=10)
    limb.oval((0,-.023,-.604),(.056,.066,.078),"hide",8,4)
    return limb


def leg():
    limb = Part()
    limb.shell([(-.678,.068,.066,.007),(-.591,.079,.080,.002),(-.528,.074,.077,-.006),
                (-.450,.080,.081,-.031),(-.348,.089,.092,-.003),(-.20,.113,.106,.008),
                (-.09,.115,.108,.001),(.027,.100,.101,0)], "lining", sides=10, folds=.056)
    limb.shell([(-.988,.080,.137,-.047),(-.960,.089,.148,-.050)], "sole", sides=10)
    limb.shell([(-.964,.084,.143,-.050),(-.922,.088,.141,-.050),(-.882,.078,.115,-.030),
                (-.813,.073,.071,.005),(-.720,.083,.076,.013),
                (-.639,.085,.079,.016),(-.620,.089,.082,.016)], "boot", sides=10)
    limb.shell([(-.662,.093,.086,.016),(-.626,.097,.090,.016)], "hide", sides=10, closed=False)
    return limb


def helmet():
    part = Part()
    part.shell([(-.048,.128,.119,.010),(-.022,.133,.119,.010),
                (.046,.127,.116,.011),(.112,.103,.091,.014),
                (.168,.057,.064,.012),(.189,.015,.020,.003)], "iron")
    part.shell([(-.045,.134,.124,.01),(-.017,.138,.126,.01)], "iron_edge", closed=False)
    part.ribbon([(0,-.112,.152),(0,-.122,.052),(0,-.122,-.046),(0,-.135,-.119)],
                .030,"iron_edge")
    return part


def shield():
    part = Part()
    sections = [(-.284,.010,.021,0),(-.151,.133,.033,.002),(.013,.207,.045,0),
                (.199,.219,.049,.004),(.246,.207,.040,.006)]
    part.shell(sections, "wood", sides=10)
    part.ribbon([(-.181,-.030,.172),(-.148,-.041,.030),(-.098,-.032,-.126),(0,-.024,-.254)], .022, "iron_edge")
    part.ribbon([(.181,-.030,.172),(.148,-.041,.030),(.098,-.032,-.126),(0,-.024,-.254)], .022, "iron_edge")
    part.oval((0,-.054,.038),(.067,.029,.066),"iron_edge",10,4)
    return part


def simplified(mesh, collection):
    obj = bpy.data.objects.new("LOD export", mesh)
    collection.objects.link(obj)
    reduction = obj.modifiers.new("Distant silhouettes", 'DECIMATE')
    reduction.ratio = .22
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    lod = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=bpy.context.evaluated_depsgraph_get())
    lod.calc_loop_triangles()
    result = Part.export(lod)
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    return result


def build():
    asset_name = "Genesis Human"
    collection = bpy.data.collections.get(asset_name)
    if collection:
        for obj in list(collection.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
    else:
        collection = bpy.data.collections.new(asset_name)
        bpy.context.scene.collection.children.link(collection)

    material = bpy.data.materials.get("Genesis figure materials") or bpy.data.materials.new("Genesis figure materials")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = .72
    attr = next((n for n in nodes if n.type == "VERTEX_COLOR"), None) or nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Material color"
    material.node_tree.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])

    pieces = {"coat": tailored_coat(), "head": head(), "arm": arm(), "leg": leg(), "helmet": helmet(), "shield": shield()}
    layouts = [("coat", 0, 0, 1.43), ("head", 0, 0, 2.025),
               ("arm", -.276, 0, 1.69), ("arm", .276, 0, 1.69),
               ("leg", -.128, 0, .988), ("leg", .128, 0, .988), ("shield", -.410, -.154, 1.15)]
    meshes = {name: piece.mesh(name) for name, piece in pieces.items()}
    models = {name: Part.export(mesh) for name, mesh in meshes.items()}
    distant = {name: simplified(mesh, collection) for name, mesh in meshes.items()}
    material_by_tint = {"coat": (.11, .24, .42), "arm": (.15, .27, .44), "head": (.83, .65, .52),
                        "leg": (.90, .87, .79), "shield": (.37, .16, .081), "helmet": (.75, .79, .83)}
    for name, mesh in meshes.items():
        colors = mesh.color_attributes["Material color"]
        for i, paint in enumerate(pieces[name].paint):
            r, g, b, strength = PAINT[paint]
            tones = material_by_tint[name]
            colors.data[i].color = tuple(c * (1 - strength + strength * tone)
                                         for c, tone in zip((r, g, b), tones)) + (1,)
        mesh.materials.append(material)
    for offset, equipped in ((0, False), (1.5, True)):
        for name, x, y, z in layouts + ([("helmet", 0, 0, 2.114)] if equipped else []):
            if name == "shield" and not equipped:
                continue
            obj = bpy.data.objects.new(name, meshes[name])
            collection.objects.link(obj)
            obj.location = (x + offset, y, z)

    payload = json.dumps({"near": models, "far": distant}, separators=(",", ":")) + "\n"
    paths = (ROOT / "components/assets/HumanFigure.json",
             ROOT.parent / "Genesis Unity/Assets/Resources/Genesis/HumanFigure.json")
    for path in paths:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(payload, encoding="utf-8")
    print({name: len(mesh.loop_triangles) for name, mesh in meshes.items()})


if __name__ == "__main__":
    build()
