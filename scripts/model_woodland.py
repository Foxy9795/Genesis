"""Game-ready woodland silhouettes built around photographic Poly Haven sprigs."""
from pathlib import Path
import json
import math
import sys

import bpy
from mathutils import Vector

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
from model_architecture import Builder, MATERIALS


def tube(tree, points, radii, sides):
    points=[Vector(v) for v in points]
    rings=[]
    length=[0]
    for i,point in enumerate(points):
        axis=points[min(i+1,len(points)-1)]-points[max(i-1,0)]
        right=axis.cross(Vector((0,1,0))).normalized()
        up=axis.normalized().cross(right)
        if i: length.append(length[-1]+(point-points[i-1]).length)
        rings.append([tuple(point+(right*math.cos(a)+up*math.sin(a))*radii[i])
                      for a in (n*math.tau/sides for n in range(sides))])
    for i in range(len(rings)-1):
        for n in range(sides):
            b=(n+1)%sides
            a0,a1=rings[i][n],rings[i][b]
            b0,b1=rings[i+1][n],rings[i+1][b]
            uv=[(n/sides,length[i]*.66),((n+1)/sides,length[i]*.66),
                ((n+1)/sides,length[i+1]*.66),(n/sides,length[i+1]*.66)]
            tree.face([a0,a1,b1,b0],"stone",uv,tree.random.uniform(.78,1.07))


def sprig(tree, base, tip, width, roll, rect, detail, tone):
    start=Vector(base)
    grow=Vector(tip)-start
    axis=grow.normalized()
    across=axis.cross(Vector((0,0,1))).normalized()
    tilt=axis.cross(across)
    cross=(across*math.cos(roll)+tilt*math.sin(roll))*width
    bottom,top=1-rect[3]/1024,1-rect[1]/1024
    left,right=rect[0]/1024,rect[2]/1024
    rows=2 if detail else 1
    for row in range(rows):
        t0,t1=row/rows,(row+1)/rows
        a=start+grow*t0+tilt*(.095*grow.length*math.sin(math.pi*t0))
        b=start+grow*t1+tilt*(.095*grow.length*math.sin(math.pi*t1))
        uv=[(left,bottom+(top-bottom)*t0),(right,bottom+(top-bottom)*t0),
            (right,bottom+(top-bottom)*t1),(left,bottom+(top-bottom)*t1)]
        tree.face([a-cross*.54,a+cross*.46,b+cross*.46,b-cross*.54],"oak",uv,tone)


def hardwood(detail):
    tree=Builder(462)
    rand=tree.random
    rect=(530,28,890,695)
    tube(tree,[(0,0,-.18),(-.044,.04,.44),(.065,-.025,1.40),(.27,-.045,2.38),
               (.31,-.16,3.37),(.49,-.22,4.16),(.59,-.19,4.84)],
         [.30,.194,.146,.115,.086,.053,.016],8 if detail else 6)
    for j in range(4 if detail else 2):
        theta=j*2.399
        tube(tree,[(.01,0,.22),(.39*math.cos(theta),.39*math.sin(theta),.03),
                   (.59*math.cos(theta),.59*math.sin(theta),-.12)],[.11,.08,.016],5)
    for j in range(8):
        angle=j*2.399
        reach=(1.30+rand.random()*.42)*(1-j*.053)
        h=1.34+j*.35
        axis=Vector((math.cos(angle),math.sin(angle),0))
        side=Vector((-axis.y,axis.x,0))
        at=Vector((.064+h*.058,-.04-.031*h,h))
        elbow=at+axis*reach*.55+Vector((0,0,.44+rand.random()*.23))
        tip=at+axis*reach+Vector((0,0,.91+rand.random()*.35))
        tube(tree,[at,elbow,tip],[.095*(1-j*.07),.049,.015],5 if detail else 4)
        for fork in (-1,1):
            twig=elbow+(tip-elbow)*.14
            end=elbow+axis*(.23+rand.random()*.36)+side*(.42*fork)+Vector((0,0,.57))
            if detail:tube(tree,[twig,(twig+end)*.52,end],[.033,.024,.008],4)
            for leaf in range(4 if detail else 2):
                theta=angle+fork*.59+(leaf-1.2)*.56
                start=twig.lerp(end,.51+rand.random()*.42)
                top=start+Vector((math.cos(theta)*(.39+rand.random()*.36),
                                  math.sin(theta)*(.39+rand.random()*.36),.48+rand.random()*.43))
                sprig(tree,start,top,(.78+rand.random()*.29)*(1 if detail else 1.14),
                      rand.uniform(-1.08,1.08),rect,detail,rand.uniform(.80,1.07))
        for leaf in range(3 if detail else 2):
            d=angle+(leaf-1)*.84
            start=tip+Vector((0,0,-.24))
            end=start+Vector((math.cos(d)*.56,math.sin(d)*.56,.75+rand.random()*.31))
            sprig(tree,start,end,.90,rand.uniform(-.84,.92),rect,detail,.98+rand.random()*.10)
    for tip in range(3):
        a=tip*2.395
        sprig(tree,(.53,-.18,4.33),(.55+math.cos(a)*.44,-.2+math.sin(a)*.45,5.15),.66,
              rand.uniform(-.70,.70),rect,detail,1.04)
    return tree


def silver_fir(detail):
    tree=Builder(70)
    rects=[(181,30,450,326),(659,33,973,387),(480,257,656,411),(649,456,976,852)]
    rand=tree.random
    tube(tree,[(0,0,-.18),(-.021,.005,.3),(.04,.03,1.96),(.09,-.08,3.93),
               (.045,-.14,5.5),(.13,-.19,6.48)],[.257,.166,.114,.077,.043,.009],8 if detail else 6)
    levels=10 if detail else 8
    for j in range(levels):
        v=j/(levels-1)
        rise=1.17+v*5.08
        count=5 if detail and j<4 else 4 if detail else 3
        reach=(1.77*(1-v)**.87+.18)*(1+.12*math.sin(j*2.63))
        for b in range(count):
            angle=j*.95+math.tau*b/count+rand.uniform(-.12,.13)
            out=Vector((math.cos(angle),math.sin(angle),0))
            perp=Vector((-out.y,out.x,0))
            root=Vector((rise*.018,-rise*.029,rise+rand.uniform(-.13,.15)))
            arm=reach*rand.uniform(.78,1.10)
            bend=root+out*arm*.55+Vector((0,0,-.10))
            tip=root+out*arm+Vector((0,0,.13+v*.18))
            if detail or j%2==0:
                tube(tree,[root,bend,tip],[reach*.035,reach*.022,.006],4 if detail else 3)
            for k in range(4 if detail else 3):
                f=.12+(.215 if detail else .26)*k
                start=root.lerp(tip,f)
                fan=perp*(0.29*reach)*(1 if k%2 else -1)
                face_tip=start+out*(arm*(.49-f*.27)+.15)+fan+Vector((0,0,reach*.15+.12))
                profile=rects[(0,1,3)[(b+k+j)%3] if v<.86 else 2]
                sprig(tree,start,face_tip,(.82+reach*.32)*(1 if detail else 1.17),
                      rand.uniform(-1.03,.67),profile,detail,rand.uniform(.74,1.10))
            if detail and j<8:
                sprig(tree,bend,tip+out*.16+Vector((0,0,.19)),.56+reach*.12,
                      rand.uniform(.35,1.35),rects[(b+j)%3],True,1.0)
    for t in range(4):
        a=t*2.399
        sprig(tree,(.105,-.17,5.94),(.14+math.cos(a)*.22,-.19+math.sin(a)*.23,6.67),
              .38,0.57,rects[2],detail,1.06)
    return tree


def material(label,path,cutout):
    mat=bpy.data.materials.new(label)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes
    bsdf=next(n for n in nodes if n.type=="BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value=.87
    img=nodes.new("ShaderNodeTexImage")
    img.image=bpy.data.images.load(str(path),check_existing=True)
    tint=nodes.new("ShaderNodeVertexColor")
    tint.layer_name="Weathering"
    mix=nodes.new("ShaderNodeMixRGB")
    mix.blend_type="MULTIPLY"
    mix.inputs[0].default_value=1
    links=mat.node_tree.links
    links.new(img.outputs["Color"],mix.inputs[1])
    links.new(tint.outputs["Color"],mix.inputs[2])
    links.new(mix.outputs["Color"],bsdf.inputs["Base Color"])
    if cutout:
        clip=nodes.new("ShaderNodeMath")
        clip.operation="GREATER_THAN"
        clip.inputs[1].default_value=.36
        links.new(img.outputs["Alpha"],clip.inputs[0])
        links.new(clip.outputs["Value"],bsdf.inputs["Alpha"])
    return mat


def build():
    assets=ROOT/"public/materials"
    bark=material("Weathered bark",assets/"bark-color.webp",False)
    authors={"broadleaf":hardwood,"fir":silver_fir}
    payload={"near":{},"far":{}}
    stage=bpy.context.collection
    for number,(name,author) in enumerate(authors.items()):
        photo=material(name+" photographic sprigs",assets/("broadleaf-cutout.webp" if name=="broadleaf" else "silver-fir-cutout.webp"),True)
        for level in payload:
            tree=author(level=="near")
            mesh=tree.build_mesh(name+" "+level,[bark,photo,*([bark]*(len(MATERIALS)-2))])
            result=tree.runtime(mesh)
            result["triangles"]=result["triangles"][:2]
            payload[level][name]=result
            if level=="near":
                obj=bpy.data.objects.new(name.title(),mesh)
                stage.objects.link(obj)
                obj.location.x=number*5.4-2.7
            print(mesh.name,len(mesh.loop_triangles),"triangles")
    code=json.dumps(payload,separators=(",",":"))+"\n"
    for path in (ROOT/"components/assets/Woodland.json",
                 ROOT.parent/"Genesis Unity/Assets/Resources/Genesis/Woodland.json"):
        path.write_text(code,encoding="utf-8")




def export_rock(obj):
    """Adapt the existing scanned Unity boulder for browser instancing."""
    modifier=obj.modifiers.new("Browser triangle budget","DECIMATE")
    modifier.ratio=.48
    evaluated=obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=evaluated.to_mesh()
    mesh.calc_loop_triangles()
    points=[evaluated.matrix_world@v.co for v in mesh.vertices]
    lower=Vector(tuple(min(v[i] for v in points) for i in range(3)))
    upper=Vector(tuple(max(v[i] for v in points) for i in range(3)))
    center=(lower+upper)*.5
    factor=1.12/max(upper.x-lower.x,upper.y-lower.y)
    uv=mesh.uv_layers.active.data
    art=Builder(173)
    for face in mesh.loop_triangles:
        points_on_face=[]
        for index in face.vertices:
            p=(points[index]-center)*factor
            p.z=(points[index].z-lower.z)*factor-.30
            points_on_face.append(p)
        art.face(points_on_face,"stone",[tuple(uv[loop].uv) for loop in face.loops],.97)
    evaluated.to_mesh_clear()
    paint=material("Scanned mossy rock",ROOT/"public/materials/moss-boulder-color.webp",False)
    result_mesh=art.build_mesh("Browser moss boulder",[paint]*len(MATERIALS))
    model=art.runtime(result_mesh)
    model["triangles"]=model["triangles"][:1]
    (ROOT/"components/assets/MossBoulder.json").write_text(json.dumps(model,separators=(",",":"))+"\n",encoding="utf-8")
    bpy.data.objects.remove(obj,do_unlink=True)
    rock=bpy.data.objects.new("Optimized moss boulder",result_mesh)
    bpy.context.collection.objects.link(rock)
    print(result_mesh.name,len(result_mesh.loop_triangles),"triangles")




def bake_impostors():
    """Render the same tree meshes to transparent cards for wide browser views."""
    scene=bpy.context.scene
    available=[item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    engine=next((key for key in available if "EEVEE" in key),None)
    if engine:scene.render.engine=engine
    scene.render.resolution_x=scene.render.resolution_y=640
    scene.render.resolution_percentage=100
    scene.render.film_transparent=True
    scene.render.image_settings.file_format="PNG"
    scene.render.image_settings.color_mode="RGBA"
    scene.view_settings.view_transform="AgX"
    base=ROOT/"test-results/1.9.0-scenery-source"
    base.mkdir(parents=True,exist_ok=True)
    bpy.ops.object.camera_add()
    camera=bpy.context.object
    camera.data.type="ORTHO"
    scene.camera=camera
    lights=[]
    for label,position,energy,shade,size in (
        ("Sky key",(-3,-6,8),1500,(1,.95,.85),6),
        ("Sky fill",(1,6,8),1100,(.84,.93,1),7),
        ("Canopy lift",(6,.3,6),1100,(.91,1,.90),6),
    ):
        data=bpy.data.lights.new(label,"AREA")
        data.energy=energy
        data.color=shade
        data.shape="DISK"
        data.size=size
        light=bpy.data.objects.new(label,data)
        bpy.context.collection.objects.link(light)
        lights.append((light,Vector(position)))
    bodies=[tree for tree in scene.objects if tree.type=="MESH"]
    for name,height,scale in (("Broadleaf",2.86,6.62),("Fir",3.34,7.60)):
        tree=bpy.data.objects[name]
        for body in bodies: body.hide_render=body!=tree
        center=tree.location+Vector((0,0,height))
        for light,offset in lights:
            light.location=tree.location+offset
            light.rotation_euler=(center-light.location).to_track_quat("-Z","Y").to_euler()
        camera.location=center+Vector((5.5,-13.0,0))
        camera.rotation_euler=(center-camera.location).to_track_quat("-Z","Y").to_euler()
        camera.data.ortho_scale=scale
        scene.render.filepath=str(base/f"{name.lower()}-billboard.png")
        bpy.ops.render.render(write_still=True)
        print("Baked",name)

