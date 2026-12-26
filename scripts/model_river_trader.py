"""Author the shared clinker-built trading boat and its distance mesh in Blender."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from model_architecture import Builder, MATERIALS, SURFACES, preview_material

# Material slots match the shared mesh format.
FINISHES = {
    "stone": ("oak", (.29, .13, .071), .65),
    "oak": ("oak", (.62, .39, .20), .82),
    "lime": (None, (.70, .58, .39), .96),
    "roof": (None, (.31, .052, .026), .90),
    "glass": (None, (.065, .042, .033), .80),
    "iron": (None, (.16, .15, .13), .70),
    "mortar": (None, (.29, .20, .11), .92),
}


def vessel(detail):
    boat = Builder(84)
    # Waterline is at zero. Bow points along Blender +Y.
    stations = [(-2.22,.055,.64),(-1.81,.37,.52),(-1.28,.60,.42),(-.64,.70,.37),
                (0,.72,.35),(.64,.68,.39),(1.22,.54,.50),(1.72,.33,.65),(2.20,.048,.86)]
    courses = 6 if detail else 3
    if not detail:
        stations = stations[::2]

    def plank(station, t, side, overlap=0):
        y, beam, sheer = station
        keel = -.26 + abs(y/2.24)**2*.19
        return ((beam*math.sin(.13+t*1.44)+overlap)*side, y, keel+(sheer-keel)*t)

    for side in (1,-1):
        for row in range(courses):
            under, over = row/courses, (row+1)/courses
            for a,b in zip(stations,stations[1:]):
                lip = .018 if detail else 0
                edge = [plank(a,under,side,lip),plank(b,under,side,lip),
                        plank(b,over,side),plank(a,over,side)]
                uv = [(pt[1]*.58, row*.40+(i>1)*.39) for i,pt in enumerate(edge)]
                tone = .77+row*.035 + boat.random.uniform(0,.11)
                boat.face(edge if side>0 else edge[::-1],"stone",uv if side>0 else uv[::-1],tone)
                if detail:
                    a0,b0=plank(a,under,side),plank(b,under,side)
                    lap=[a0,b0,edge[1],edge[0]]
                    boat.face(lap if side<0 else lap[::-1],"glass",tint=.74)
                if row==courses-1:
                    boat.beam(plank(a,1,side),plank(b,1,side),.060,.057,"oak",.85)
        boat.beam(plank(stations[-2],1,side),(0,2.26,.91),.078,.095,"oak",.83)

    for a,b in zip(stations,stations[1:]):
        boat.face([plank(a,0,-1),plank(a,0,1),plank(b,0,1),plank(b,0,-1)][::-1],"stone")
        y0,x0,h0=a
        y1,x1,h1=b
        deck_height=.235
        width0=x0*.91
        width1=x1*.91
        boards=8 if detail else 2
        for i in range(boards):
            lo=2*i/boards-1
            hi=2*(i+1)/boards-1
            points=[(lo*width0+.001,y0,deck_height),(hi*width0-.001,y0,deck_height),
                    (hi*width1-.001,y1,deck_height),(lo*width1+.001,y1,deck_height)]
            boat.face(points,"oak",[(p[1]*.7,p[0]*3.8) for p in points],boat.random.uniform(.83,1.13))

    for y,w in ((-1.18,.98),(-.56,1.17),(.63,1.14),(1.16,.88)):
        boat.box((0,y,.314),(w,.16,.072),"oak",tint=.82)
    for y,z in ((-2.19,.52),(2.20,.57)):
        boat.box((0,y,z),(.099,.119,.79 if y>0 else .43),"stone",tint=.92)
    boat.beam((.05,-1.82,.38),(.27,-2.31,.66),.058,.065,"oak",.86)
    rudder=[(.035,-2.11,.50),(.035,-2.39,.35),(.035,-2.47,-.31),(.035,-2.17,-.26)]
    boat.face(rudder,"stone")
    boat.face(rudder[::-1],"stone")

    mast_y=.14
    boat.beam((0,mast_y,.20),(0,mast_y,2.96),.102,.092,"oak",.91)
    boat.beam((-1.09,mast_y,2.65),(1.09,mast_y,2.70),.051,.053,"oak",.88)

    # Sail belly, tapered leeches and reinforced hems.
    def cloth(u,v,offset=0):
        x=(u-.5)*(1.63+v*.40)
        z=1.29+1.38*v+.15*(1-v)*abs(2*u-1)**1.9+.046*(u-.5)
        y=mast_y+.061+.46*math.sin(math.pi*u)*math.sin(math.pi*v*.91) + .078*(1-v)+offset
        return (x,y,z)

    rows,columns=(7,9) if detail else (3,5)
    for j in range(rows):
        for i in range(columns):
            ua,ub=i/columns,(i+1)/columns
            va,vb=j/rows,(j+1)/rows
            uv=[(ua,va),(ub,va),(ub,vb),(ua,vb)]
            face=[cloth(*p) for p in uv]
            tone=.95+.035*math.cos(i*1.7)+.022*math.sin(j)
            for back in (False,True):
                boat.face(face[::-1] if back else face,"lime",uv[::-1] if back else uv,tone)
    if detail:
        for u in (0,.23,.50,.77,1):
            for j in range(rows):
                a,b=j/rows,(j+1)/rows
                start,end=max(0,u-.0035),min(1,u+.0035)
                boat.face([cloth(start,a,-.003),cloth(end,a,-.003),
                           cloth(end,b,-.003),cloth(start,b,-.003)],"lime",tint=.69)
        for i in range(columns):
            a,b=i/columns,(i+1)/columns
            for seam in (0.005,.991):
                boat.beam(cloth(a,seam),cloth(b,seam),.015,.014,"mortar",.94)
        for x in (-.94,.94):
            boat.beam((x,mast_y,2.68),(x*.55,-1.45,.46),.014,.014,"mortar",.91)
            boat.beam((x*.54,mast_y,2.77),(x*.63,.90,.49),.015,.015,"mortar",.90)
        boat.beam((0,mast_y,2.91),(0,2.17,.86),.018,.018,"mortar",1.0)
        for x,y in ((-.28,-.84),(.33,-.78),(-.32,-1.30)):
            boat.box((x,y,.36),(.23,.29,.24),"oak",tint=.78)
            for strip in (-.077,.077):
                boat.box((x+strip,y,.48),(.022,.298,.024),"iron",tint=.76)

    pennant=[(0,mast_y,2.93),(.53,mast_y+.025,2.84),(.31,mast_y+.065,2.77),
             (.52,mast_y+.08,2.70),(0,mast_y,2.72)]
    boat.face(pennant,"roof")
    boat.face(pennant[::-1],"roof")
    return boat


def build():
    SURFACES.update(FINISHES)
    mats=[preview_material(n) for n in MATERIALS]
    payload={}
    for level in ("near","far"):
        art=vessel(level=="near")
        mesh=art.build_mesh("River trader "+level,mats)
        payload[level]=art.runtime(mesh)
        if level=="near":
            boat=bpy.data.objects.new("Clinker-built river trader",mesh)
            bpy.context.collection.objects.link(boat)
        print(mesh.name, len(mesh.loop_triangles), "triangles")
    data=json.dumps(payload,separators=(",",":"))+"\n"
    for dst in (ROOT/"components/assets/RiverTrader.json",
                ROOT.parent/"Genesis Unity/Assets/Resources/Genesis/RiverTrader.json"):
        dst.write_text(data,encoding="utf-8")


def preview():
    scene=bpy.context.scene
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.32))
    ground=bpy.context.object
    ground.name="Studio backplate"
    surface=bpy.data.materials.new("Petrol matte")
    surface.diffuse_color=(.027,.055,.052,1)
    ground.data.materials.append(surface)
    bpy.ops.object.camera_add(location=(6.8,7.0,4.25))
    camera=bpy.context.object
    target=Vector((0,.05,1.23))
    camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type="ORTHO"
    camera.data.ortho_scale=6.9
    scene.camera=camera
    for label,position,energy,size,tint in (
        ("Warm key",(-3,1,7),1050,5,(1,.86,.69)),
        ("Sky fill",(6,-3,4.5),680,5,(.72,.85,1)),
        ("Rim",(1,5,6),820,3.6,(1,.91,.74)),
    ):
        light=bpy.data.lights.new(label,"AREA")
        light.energy=energy
        light.shape="DISK"
        light.size=size
        light.color=tint
        node=bpy.data.objects.new(label,light)
        bpy.context.collection.objects.link(node)
        node.location=position
        node.rotation_euler=(target-node.location).to_track_quat('-Z','Y').to_euler()
    scene.render.resolution_x=1440
    scene.render.resolution_y=1000
    scene.render.resolution_percentage=100
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"test-results/genesis-river-trader.blend"))
    scene.render.filepath=str(ROOT/"test-results/genesis-river-trader.png")
    bpy.ops.render.render(write_still=True)


if __name__=="__main__":
    build()

