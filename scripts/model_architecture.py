"""Build and export the original Genesis settlement meshes from Blender."""
import json
import math
import random
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


ROOT = Path(__file__).resolve().parents[1]
MATERIALS = ("stone", "oak", "lime", "roof", "glass", "iron", "mortar")
SURFACES = {
    "stone": ("fieldstone", (.90, .88, .83), .87),
    "oak": ("oak", (.56, .46, .36), .83),
    "lime": ("lime", (.90, .82, .66), .91),
    "roof": ("tiles", (.55, .59, .63), .89),
    "glass": (None, (.042, .062, .064), .24),
    "iron": (None, (.16, .122, .088), .64),
    "mortar": ("cliff", (.49, .47, .43), .97),
}


class Builder:
    def __init__(self, seed):
        self.vertices, self.faces, self.uvs, self.slots, self.paint = [], [], [], [], []
        self.random = random.Random(seed)

    def face(self, points, material, uv=None, tint=1):
        start = len(self.vertices)
        points = [Vector(p) for p in points]
        normal = (points[1]-points[0]).cross(points[2]-points[0]).normalized()
        if uv is None:
            axis = max(range(3), key=lambda a: abs(normal[a]))
            axes = ((1, 2), (0, 2), (0, 1))[axis]
            scale = {"stone": (1.65, 1.5), "oak": (2.1, .96), "lime": (1.9, 1.9),
                     "roof": (1.8, 1.9), "mortar": (2.3, 2.0)}.get(material, (1, 1))
            uv = [(p[axes[0]]*scale[0], p[axes[1]]*scale[1]) for p in points]
        self.vertices.extend(points)
        self.faces.append(tuple(range(start, start + len(points))))
        self.uvs.extend(uv)
        self.slots.append(MATERIALS.index(material))
        self.paint.extend([tint] * len(points))

    def box(self, at, dims, material, rotate=None, tint=1):
        x, y, z = (d/2 for d in dims)
        local = [(-x,-y,-z),(x,-y,-z),(x,y,-z),(-x,y,-z),
                 (-x,-y,z),(x,-y,z),(x,y,z),(-x,y,z)]
        transform = rotate or Matrix.Identity(3)
        points = [Vector(at) + transform @ Vector(v) for v in local]
        for face in ((3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):
            uv = None
            if material == "oak":
                a = Vector(local[face[1]]) - Vector(local[face[0]])
                b = Vector(local[face[3]]) - Vector(local[face[0]])
                u, v = a.length, b.length
                scale_u, scale_v = (1.20, 2.95) if u > v else (2.95, 1.20)
                uv = [(0,0),(u*scale_u,0),(u*scale_u,v*scale_v),(0,v*scale_v)]
            self.face([points[i] for i in face], material, uv, tint)

    def beam(self, a, b, width, depth, material="oak", tint=1):
        a,b = Vector(a),Vector(b)
        direction = b-a
        self.box((a+b)/2, (width,depth,direction.length), material,
                 direction.to_track_quat('Z','Y').to_matrix(), tint)

    def window(self, x, y, z, width, height, shutters=True):
        direction = -1 if y < 0 else 1
        # The glass sits behind the opening, leaving real reveal surfaces.
        self.box((x,y-direction*.057,z),(width,.021,height),"glass")
        for dx in (-width/2,width/2):
            self.box((x+dx,y,z),(.022,.066,height+.04),"oak")
        for dz in (-height/2,height/2):
            self.box((x,y,z+dz),(width+.025,.063,.023),"oak")
        self.box((x,y-direction*.008,z),(.012,.028,height),"oak")
        self.box((x,y-direction*.008,z),(width,.028,.011),"oak")
        self.box((x,y+direction*.022,z-height/2-.021),(width+.080,.12,.028),"stone")
        if shutters:
            for side in (-1,1):
                for i in range(3):
                    self.box((x+side*(width/2+.021+i*.034),y+direction*.028,z),
                             (.031,.028,height*.98),"oak",tint=.79+i*.065)

    def build_mesh(self, title, materials):
        mesh = bpy.data.meshes.new(title)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        for material in materials:
            mesh.materials.append(material)
        uvs = mesh.uv_layers.new(name="Surface UV")
        colors = mesh.color_attributes.new(name="Weathering", type='FLOAT_COLOR', domain='POINT')
        for polygon, material in zip(mesh.polygons, self.slots):
            polygon.material_index = material
        for loop in mesh.loops:
            uvs.data[loop.index].uv = self.uvs[loop.vertex_index]
        for index, shade in enumerate(self.paint):
            colors.data[index].color = (shade,shade,shade,1)
        mesh.calc_loop_triangles()
        return mesh

    def runtime(self, mesh):
        def y_up(source):
            return [round(v,5) for x,y,z in source for v in (x,z,y)]
        triangles = [[] for _ in MATERIALS]
        for tri in mesh.loop_triangles:
            a,b,c = tri.vertices
            triangles[tri.material_index].extend((a,c,b))
        return {
            "positions": y_up(v.co for v in mesh.vertices),
            "normals": y_up(v.normal for v in mesh.vertices),
            "uv": [round(v,5) for pair in self.uvs for v in pair],
            "shade": [round(s,3) for s in self.paint],
            "triangles": [{"indices": group} for group in triangles],
        }


def roof(model, eave_width, depth, eave_z, ridge_z, detail):
    half_depth = depth/2
    rows, columns = (8,8) if detail else (1,1)
    for side in (-1,1):
        if detail:
            # Back the staggered joints with a continuous deck so no sky leaks through.
            deck = [(0,-half_depth,ridge_z-.024),(side*eave_width,-half_depth,eave_z-.024),
                    (side*eave_width,half_depth,eave_z-.024),(0,half_depth,ridge_z-.024)]
            mappable = [(0,0),(eave_width,0),(eave_width,depth),(0,depth)]
            if side<0:
                deck.reverse()
                mappable.reverse()
            model.face(deck,"roof",mappable,.55)
        for row in range(rows):
            for column in range(columns):
                offset = (.18 if row%2 else -.12) if columns>1 else 0
                y0 = -half_depth if column==0 else -half_depth+depth*(column+offset)/columns
                y1 = min(half_depth,half_depth if column==columns-1 else -half_depth+depth*(column+1+offset)/columns)
                y0 += .003 if column else 0
                pitch = (ridge_z-eave_z)/eave_width
                x0 = eave_width*row/rows
                x1 = eave_width*(row+1)/rows+.008
                # Each uphill course sits above the next edge with a consistent gap.
                lift = .004+(rows-1-row)*.006+model.random.uniform(0,.002) if detail else .025
                tint = model.random.uniform(.79,1.08) if detail else .94
                def point(x,y,z=0):
                    return (x*side,y,ridge_z-x*pitch+lift+z)
                face = [point(x0,y0),point(x1,y0),point(x1,y1),point(x0,y1)]
                uv = [(x0*1.6,y0*1.9),(x1*1.6,y0*1.9),(x1*1.6,y1*1.9),(x0*1.6,y1*1.9)]
                if side < 0:
                    face.reverse()
                    uv.reverse()
                model.face(face,"roof",uv,tint)
                if detail or row==rows-1:
                    edge = [point(x1,y0,-.021),point(x1,y1,-.021),point(x1,y1),point(x1,y0)]
                    model.face(edge if side<0 else edge[::-1],"roof",tint=tint*.74)
        for y in (-half_depth+.025,half_depth-.025):
            model.beam((0,y,ridge_z-.032),(side*eave_width,y,eave_z-.048),.044,.054,"oak",.62)
    model.box((0,0,ridge_z+.008),(.061,depth+.026,.048),"roof",tint=.76)


def cottage(detail,barn=False):
    m = Builder(910 if barn else 694)
    width, depth, eave_z, peak = (1.22,1.07,.84,1.46) if barn else (1.14,1.02,.96,1.61)
    x,y = width/2,depth/2
    wall_top = peak-x*(peak-eave_z-.045)/(x+.117)-.021

    def gable(wall_y):
        cap=[(-x,wall_y,eave_z),(x,wall_y,eave_z),(x,wall_y,wall_top),
             (0,wall_y,peak-.023),(-x,wall_y,wall_top)]
        m.face(cap if wall_y<0 else cap[::-1],"lime",tint=.95)

    m.box((0,0,.03),(width+.11,depth+.105,.28),"mortar",tint=.84)
    m.box((0,0,.182),(width+.025,depth+.025,.10),"stone",tint=.91)
    door_x, door_width = (-.096,.36) if barn else (-.17,.272)
    door_top = .71 if barn else .79
    window_x, w, window0, window1 = (.294,.235,.48,.715)
    if not detail:
        m.box((0,0,(eave_z+.19)/2),(width+.02,depth+.02,eave_z-.19),"lime",tint=.91)
        for wall_y in (-y-.02,y+.02):
            m.box((door_x,wall_y,(door_top+.185)/2),(door_width,.025,door_top-.185),"oak",tint=.69)
            m.box((window_x,wall_y,(window0+window1)/2),(w,.025,window1-window0),"glass")
            gable(wall_y)
            m.box((0,wall_y,eave_z),(width+.04,.034,.058),"oak",tint=.68)
            for edge in (-x,x):
                m.box((edge,wall_y,(eave_z+.19)/2),(.053,.051,eave_z-.18),"oak",tint=.77)
        roof(m,x+.117,depth+.365,eave_z+.045,peak,False)
        if not barn:
            m.box((.36,.233,1.344),(.201,.210,.60),"stone",tint=.87)
        return m
    for wall_y in (-y,y):
        for begin,end in ((-x,door_x-door_width/2),(door_x+door_width/2,window_x-w/2),
                          (window_x+w/2,x)):
            m.box(((begin+end)/2,wall_y,(eave_z+.19)/2),(end-begin,.091,eave_z-.19),"lime",tint=.87)
        m.box((door_x,wall_y,(door_top+eave_z)/2),(door_width,.091,eave_z-door_top),"lime",tint=.94)
        for low,high in ((.19,window0),(window1,eave_z)):
            m.box((window_x,wall_y,(low+high)/2),(w,.091,high-low),"lime",tint=.96 if low>.4 else .82)
        direction = -1 if wall_y<0 else 1
        door_pieces = 6 if detail else 1
        for i in range(door_pieces):
            span=door_width/door_pieces
            pos=door_x-door_width/2+(i+.5)*span
            m.box((pos,wall_y-direction*.021,(.185+door_top)/2),
                  (span-.004,.037,door_top-.185),"oak",tint=m.random.uniform(.69,.95))
        for edge in (-door_width/2,door_width/2):
            m.box((door_x+edge,wall_y+direction*.024,(door_top+.18)/2),(.034,.094,door_top-.16),"oak",tint=.69)
        m.box((door_x,wall_y+direction*.025,door_top),(door_width+.045,.092,.035),"oak")
        m.box((door_x,wall_y+direction*.113,.129),(door_width+.13,.215,.06),"stone")
        m.window(window_x,wall_y,(window0+window1)/2,w,window1-window0,detail)
        gable(wall_y)
        m.beam((0,wall_y+direction*.015,eave_z),(0,wall_y+direction*.015,peak-.06),.034,.047,"oak",.83)
        if detail:
            for hinge_z in (.30,door_top-.12):
                m.box((door_x-door_width*.27,wall_y+direction*.011,hinge_z),(.13,.012,.018),"iron")
            m.box((door_x+door_width*.30,wall_y+direction*.015,.49),(.032,.025,.032),"iron")
            m.beam((-x+.024,wall_y+direction*.052,.213),(-x+.148,wall_y+direction*.052,.61),.035,.051,"oak",.76)

    for side in (-1,1):
        wall_x=side*x
        for begin,end in ((-y,-.151),(.143,y)):
            m.box((wall_x,(begin+end)/2,(eave_z+.19)/2),(.090,end-begin,eave_z-.19),"lime",tint=.89)
        for low,high in ((.19,.48),(.72,eave_z)):
            m.box((wall_x,-.004,(low+high)/2),(.090,.295,high-low),"lime",tint=.89)
        m.box((wall_x-side*.05,-.004,.60),(.025,.293,.239),"glass")
        for at in (-.15,0,.145):
            m.box((wall_x+side*.021,at,.601),(.05,.023,.271),"oak")
        for at in (.475,.727):
            m.box((wall_x+side*.021,-.004,at),(.066,.335,.024),"oak")
        if detail:
            m.beam((wall_x+side*.045,.455,.20),(wall_x+side*.046,.169,.78),.041,.043,"oak",.74)
    for h in (.22,eave_z):
        for side in (-1,1):
            m.box((side*x,0,h),(.064,depth+.081,.063),"oak",tint=.78)
            m.box((0,side*y,h),(width+.083,.068,.068),"oak",tint=.82)
    for left in (-1,1):
        for front in (-1,1):
            m.box((left*x,front*y,(eave_z+.18)/2),(.071,.071,eave_z-.164),"oak",tint=.80)
    roof(m,x+.117,depth+.365,eave_z+.045,peak,detail)
    if not barn:
        m.box((.36,.233,1.344),(.201,.210,.60),"stone",tint=.87)
        m.box((.36,.233,1.647),(.232,.239,.064),"stone",tint=.72)
        if detail:
            m.box((.36,.233,1.68),(.112,.120,.006),"iron",tint=.43)
    elif detail:
        m.box((-.38,-y-.11,.27),(.19,.157,.26),"oak",tint=.68)
        m.box((-.38,-y-.11,.33),(.198,.165,.022),"iron")
    return m


def tower(detail):
    m=Builder(147)
    sides=18 if detail else 12
    def course(lower,upper,r0,r1,material="stone",apertures=False):
        for i in range(sides):
            a,b=math.tau*i/sides,math.tau*(i+1)/sides
            if apertures and i in (sides//4,3*sides//4):
                # Stone behind the opening darkens the slit while its side faces stay visible.
                p=lambda t,r,z:(math.cos(t)*r,math.sin(t)*r,z)
                m.face([p(a,r0,lower),p(a,r0-.085,lower),p(a,r1-.085,upper),p(a,r1,upper)],"stone",tint=.68)
                m.face([p(b,r0-.085,lower),p(b,r0,lower),p(b,r1,upper),p(b,r1-.085,upper)],"stone",tint=.68)
                r0local,r1local,slot=r0-.086,r1-.086,"glass"
            else:
                r0local,r1local,slot=r0,r1,material
            points=[(math.cos(a)*r0local,math.sin(a)*r0local,lower),(math.cos(b)*r0local,math.sin(b)*r0local,lower),
                    (math.cos(b)*r1local,math.sin(b)*r1local,upper),(math.cos(a)*r1local,math.sin(a)*r1local,upper)]
            uv=[(a*.88,lower*1.12),(b*.88,lower*1.12),(b*.88,upper*1.12),(a*.88,upper*1.12)]
            m.face(points,slot,uv,m.random.uniform(.86,1.02) if detail else .95)
    course(-.16,.165,.728,.689,"mortar")
    course(.165,.292,.689,.645)
    course(.292,1.63,.645,.564)
    course(1.63,1.94,.564,.544,apertures=True)
    course(1.94,2.59,.544,.51)
    course(2.59,2.68,.51,.605)
    course(2.68,2.78,.605,.61)
    course(2.78,2.87,.61,.69,"oak")
    layers=6 if detail else 1
    for row in range(layers):
        lower=2.86+row*.90/layers
        upper=2.86+(row+1)*.90/layers
        course(lower,upper,.72*(1-row/layers),max(.025,.72*(1-(row+1)/layers)),"roof")
    m.box((0,0,3.782),(.07,.07,.09),"iron")
    if detail:
        for i in range(9):
            angle=math.tau*i/9
            m.box((math.cos(angle)*.537,math.sin(angle)*.537,2.56),(.074,.075,.12),"stone",tint=.81)
        x,y=.19,-.627
        for step,z in enumerate((.26,.31,.355)):
            m.box((x,y+step*.021,z),(.259-step*.018,.145,.052),"stone")
        m.box((x,y+.059,.574),(.162,.055,.43),"oak",tint=.68)
    return m


def preview_material(name):
    key,tint,rough=SURFACES[name]
    mat = bpy.data.materials.get("Architecture "+name) or bpy.data.materials.new("Architecture "+name)
    mat.diffuse_color=(*tint,1)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes
    nodes.clear()
    shader=nodes.new("ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value=(*tint,1)
    shader.inputs["Roughness"].default_value=rough
    shader.inputs["Metallic"].default_value=.58 if name=="iron" else 0
    out=nodes.new("ShaderNodeOutputMaterial")
    mat.node_tree.links.new(shader.outputs["BSDF"],out.inputs["Surface"])
    paint=nodes.new("ShaderNodeVertexColor")
    paint.layer_name="Weathering"
    tone=nodes.new("ShaderNodeMixRGB")
    tone.blend_type="MULTIPLY"
    tone.inputs[0].default_value=1
    tone.inputs[1].default_value=(*tint,1)
    mat.node_tree.links.new(paint.outputs["Color"],tone.inputs[2])
    if key:
        source=ROOT/"public/materials"/(key+"-color.webp")
        if source.exists():
            photo=nodes.new("ShaderNodeTexImage")
            photo.image=bpy.data.images.load(str(source),check_existing=True)
            multiply=nodes.new("ShaderNodeMixRGB")
            multiply.blend_type="MULTIPLY"
            multiply.inputs[0].default_value=1
            multiply.inputs[2].default_value=(*tint,1)
            mat.node_tree.links.new(photo.outputs["Color"],multiply.inputs[1])
            mat.node_tree.links.new(multiply.outputs["Color"],tone.inputs[1])
        normal_file=source.with_name(key+"-normal.webp")
        if normal_file.exists():
            normal=nodes.new("ShaderNodeTexImage")
            normal.image=bpy.data.images.load(str(normal_file),check_existing=True)
            normal.image.colorspace_settings.name="Non-Color"
            scale=nodes.new("ShaderNodeNormalMap")
            scale.inputs["Strength"].default_value=.48
            mat.node_tree.links.new(normal.outputs["Color"],scale.inputs["Color"])
            mat.node_tree.links.new(scale.outputs["Normal"],shader.inputs["Normal"])
    mat.node_tree.links.new(tone.outputs["Color"],shader.inputs["Base Color"])
    return mat


def build():
    title="Genesis Architecture"
    collection=bpy.data.collections.get(title)
    if collection:
        for obj in list(collection.objects):
            bpy.data.objects.remove(obj,do_unlink=True)
    else:
        collection=bpy.data.collections.new(title)
        bpy.context.scene.collection.children.link(collection)
    mats=[preview_material(name) for name in MATERIALS]
    constructors={"cottage":cottage,"barn":lambda detail:cottage(detail,barn=True),"tower":tower}
    result={}
    for level in ("near","far"):
        result[level]={}
        for index,(name,author) in enumerate(constructors.items()):
            part=author(level=="near")
            mesh=part.build_mesh(f"{name.title()} {level}",mats)
            result[level][name]=part.runtime(mesh)
            if level=="near":
                obj=bpy.data.objects.new(name.title(),mesh)
                collection.objects.link(obj)
                obj.location.x=index*1.72
            print(mesh.name,len(mesh.loop_triangles),"triangles")
    payload=json.dumps(result,separators=(",",":"))+"\n"
    targets=[ROOT/"components/assets/Architecture.json",
             ROOT.parent/"Genesis Unity/Assets/Resources/Genesis/Architecture.json"]
    for path in targets:
        path.write_text(payload,encoding="utf8")


if __name__=="__main__":
    build()
