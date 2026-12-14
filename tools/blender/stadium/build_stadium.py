"""Procedural athletics stadium for AST9 sprint visuals (Blender 5.1).

Run headless:
  blender -b --factory-startup --python build_stadium.py -- build  OUT.blend
  blender -b OUT.blend --python build_stadium.py -- still NAME OUT.png [WIDTH HEIGHT SAMPLES]
  blender -b OUT.blend --python build_stadium.py -- video NAME OUT.mp4 [WIDTH HEIGHT SAMPLES]
  blender -b OUT.blend --python build_stadium.py -- runner-video CAM OUT.mp4 W H SAMPLES SECONDS [--glb PATH]

Everything is generated from code: no external assets, no downloaded textures.
Units are metres. The track follows the standard 400 m layout (84.39 m straights,
36.5 m inner radius), so a sprint lane on the home straight is a real 100 m lane.
The stadium is scenery. The runner's legs follow docs/data/sprint_kinematics.json (published
group means); nothing here is a client's or any named athlete's data.
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Quaternion, Vector

STRAIGHT = 84.39          # m, each straight
R_INNER = 36.5            # m, lane 1 inner radius
LANE_W = 1.22             # m, standard lane width
LANES = 8
TRACK_W = LANE_W * LANES
LINE_W = 0.05             # m, lane line width


# --------------------------------------------------------------------------- helpers
def argv_after_dashes():
    return sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def pop_option(args, flag, default):
    """Remove `flag VALUE` from args and return VALUE, or default when the flag is absent."""
    if flag not in args:
        return default
    i = args.index(flag)
    value = args[i + 1]
    del args[i:i + 2]
    return value


def oval(offset, step_deg=3.0):
    """Closed loop around the 400 m oval at `offset` metres outside lane 1's inner edge.
    Returns a list of Vector points (z = 0), counter-clockwise, straights along X."""
    r = R_INNER + offset
    half = STRAIGHT / 2.0
    pts = []
    for a in range(-90, 91, int(step_deg)):          # right semicircle, bottom to top
        rad = math.radians(a)
        pts.append(Vector((half + r * math.cos(rad), r * math.sin(rad), 0.0)))
    for a in range(90, 271, int(step_deg)):          # left semicircle, top to bottom
        rad = math.radians(a)
        pts.append(Vector((-half + r * math.cos(rad), r * math.sin(rad), 0.0)))
    return pts


def new_object(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_material(name, color, roughness=0.6, metallic=0.0, emission=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission[0], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission[1]
    return mat


def sweep(name, profile, loop, materials=None, face_materials=None):
    """Sweep a (offset, height) profile along a closed loop. Offsets are measured
    along the outward normal of the loop. face_materials[i] picks the material
    index of profile segment i."""
    bm = bmesh.new()
    n = len(loop)
    rings = []
    for off, h in profile:
        ring = []
        for i, p in enumerate(loop):
            prev, nxt = loop[i - 1], loop[(i + 1) % n]
            tangent = (nxt - prev).normalized()
            normal = Vector((tangent.y, -tangent.x, 0.0))   # outward for CCW loop
            ring.append(bm.verts.new(p + normal * off + Vector((0, 0, h))))
        rings.append(ring)
    for s in range(len(profile) - 1):
        for i in range(n):
            j = (i + 1) % n
            face = bm.faces.new((rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i]))
            face.material_index = face_materials[s] if face_materials else 0
            face.smooth = False
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh)
    for m in materials or []:
        obj.data.materials.append(m)
    return obj


def ribbon(name, inner, outer, z, material):
    """Flat ribbon between two same-length closed loops, at height z."""
    bm = bmesh.new()
    a = [bm.verts.new(p + Vector((0, 0, z))) for p in inner]
    b = [bm.verts.new(p + Vector((0, 0, z))) for p in outer]
    n = len(a)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh)
    obj.data.materials.append(material)
    return obj


def offset_loop(base, off):
    n = len(base)
    out = []
    for i, p in enumerate(base):
        tangent = (base[(i + 1) % n] - base[i - 1]).normalized()
        out.append(p + Vector((tangent.y, -tangent.x, 0.0)) * off)
    return out


# --------------------------------------------------------------------------- materials
def grass_material():
    mat = bpy.data.materials.new("Grass")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    div = nt.nodes.new("ShaderNodeMath"); div.operation = "DIVIDE"; div.inputs[1].default_value = 5.0
    flo = nt.nodes.new("ShaderNodeMath"); flo.operation = "FLOOR"
    mod = nt.nodes.new("ShaderNodeMath"); mod.operation = "MODULO"; mod.inputs[1].default_value = 2.0
    noise = nt.nodes.new("ShaderNodeTexNoise"); noise.inputs["Scale"].default_value = 3.0
    noise.inputs["Detail"].default_value = 6.0
    fine = nt.nodes.new("ShaderNodeTexNoise"); fine.inputs["Scale"].default_value = 900.0
    fine.inputs["Detail"].default_value = 3.0
    mix_stripe = nt.nodes.new("ShaderNodeMix"); mix_stripe.data_type = "RGBA"
    mix_stripe.inputs["A"].default_value = (0.10, 0.34, 0.05, 1)
    mix_stripe.inputs["B"].default_value = (0.04, 0.17, 0.025, 1)
    mix_var = nt.nodes.new("ShaderNodeMix"); mix_var.data_type = "RGBA"
    mix_var.inputs["Factor"].default_value = 0.35
    mix_var.inputs["B"].default_value = (0.11, 0.26, 0.04, 1)
    bump = nt.nodes.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.02
    links = nt.links
    links.new(coord.outputs["Object"], sep.inputs["Vector"])
    links.new(sep.outputs["X"], div.inputs[0])
    links.new(div.outputs["Value"], flo.inputs[0])
    links.new(flo.outputs["Value"], mod.inputs[0])
    links.new(mod.outputs["Value"], mix_stripe.inputs["Factor"])
    links.new(coord.outputs["Object"], noise.inputs["Vector"])
    links.new(mix_stripe.outputs["Result"], mix_var.inputs["A"])
    links.new(noise.outputs["Fac"], mix_var.inputs["Factor"])
    links.new(coord.outputs["Object"], fine.inputs["Vector"])
    links.new(fine.outputs["Fac"], bump.inputs["Height"])
    links.new(mix_var.outputs["Result"], bsdf.inputs["Base Color"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Roughness"].default_value = 0.85
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def tartan_material():
    mat = make_material("Tartan", (0.38, 0.065, 0.035), roughness=0.8)
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    fine = nt.nodes.new("ShaderNodeTexNoise"); fine.inputs["Scale"].default_value = 700.0
    bump = nt.nodes.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.35
    nt.links.new(coord.outputs["Object"], fine.inputs["Vector"])
    nt.links.new(fine.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def seat_material():
    mat = bpy.data.materials.new("Seats")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi"); vor.inputs["Scale"].default_value = 5.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    elems = ramp.color_ramp.elements
    elems[0].position = 0.0; elems[0].color = (0.03, 0.09, 0.27, 1)
    elems[1].position = 1.0; elems[1].color = (0.50, 0.50, 0.52, 1)
    mid = elems.new(0.5); mid.color = (0.38, 0.05, 0.06, 1)
    ramp.color_ramp.interpolation = "CONSTANT"
    nt.links.new(coord.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.55
    return mat


# --------------------------------------------------------------------------- scene parts
def build_pitch_and_track(mats):
    inner = oval(0.0)
    outer = oval(TRACK_W)
    # Infield grass: fan of triangles from the centre.
    bm = bmesh.new()
    centre = bm.verts.new((0, 0, 0.0))
    ring = [bm.verts.new(p) for p in inner]
    for i in range(len(ring)):
        bm.faces.new((centre, ring[i], ring[(i + 1) % len(ring)]))
    mesh = bpy.data.meshes.new("Infield")
    bm.to_mesh(mesh); bm.free()
    infield = new_object("Infield", mesh)
    infield.data.materials.append(mats["grass"])
    # Track surface, slightly above the grass.
    ribbon("Track", inner, outer, 0.012, mats["tartan"])
    # Lane lines: one ribbon per lane boundary, including both edges.
    for lane in range(LANES + 1):
        a = offset_loop(inner, lane * LANE_W - LINE_W / 2) if lane else offset_loop(inner, 0.0)
        b = offset_loop(inner, lane * LANE_W + LINE_W / 2)
        ribbon(f"LaneLine{lane}", a, b, 0.016, mats["line"])
    # Kerb and apron.
    sweep("Kerb", [(-0.05, 0.0), (-0.05, 0.06), (-0.35, 0.06), (-0.35, 0.0)],
          inner, [mats["line"]])
    apron_in = outer
    apron_out = oval(TRACK_W + 14.0)
    ribbon("Apron", apron_in, apron_out, 0.0, mats["grass_dark"])
    return outer


def build_stands(mats, start_offset):
    base = oval(start_offset)
    seat = [(0.0, 0.0), (0.0, 1.2)]                      # front wall
    profile = list(seat)
    off, h = 0.0, 1.2
    faces = [1]
    for _ in range(14):                                   # 14 tiers of seating
        off += 0.9; profile.append((off, h)); faces.append(0)         # tread
        h += 0.45; profile.append((off, h)); faces.append(0)          # riser
    off += 2.0; profile.append((off, h)); faces.append(1)             # back walkway
    h2 = h - 0.2
    profile.append((off, h2)); faces.append(1)
    stands = sweep("Stands", profile, base, [mats["seats"], mats["concrete"]], faces)
    # Roof ring: thin slab above the top tier.
    top = h + 5.0
    roof_profile = [(off - 11.0, top), (off + 3.0, top + 0.6), (off + 3.0, top + 0.9), (off - 11.0, top + 0.3)]
    sweep("Roof", roof_profile + [roof_profile[0]], base, [mats["roof"]], [0, 0, 0, 0])
    return off


def build_floodlights(mats, radius_offset):
    towers = [(-62, -78), (62, -78), (-62, 78), (62, 78)]
    for i, (x, y) in enumerate(towers):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.9, depth=46, location=(x, y, 23))
        mast = bpy.context.active_object; mast.name = f"Mast{i}"
        mast.data.materials.append(mats["concrete"])
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, 47))
        head = bpy.context.active_object; head.name = f"LightHead{i}"
        head.scale = (7.0, 0.8, 4.0)
        head.rotation_euler = (0, 0, math.atan2(-y, -x) + math.pi / 2)
        head.data.materials.append(mats["lamp"])


def build_surroundings(mats):
    """Large ground plane so low and high cameras never look into the void."""
    bpy.ops.mesh.primitive_plane_add(size=4000, location=(0, 0, -0.05))
    ground = bpy.context.active_object; ground.name = "Surroundings"
    ground.data.materials.append(mats["grass_dark"])


def build_scoreboard(mats):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 95, 14))
    board = bpy.context.active_object; board.name = "Scoreboard"
    board.scale = (18, 0.7, 7)
    board.data.materials.append(mats["board"])


def build_world(sun_elevation=28.0, sun_rotation=210.0):
    world = bpy.data.worlds.new("StadiumSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_elevation = math.radians(sun_elevation)
    sky.sun_rotation = math.radians(sun_rotation)
    sky.sun_disc = False
    bg = nt.nodes.new("ShaderNodeBackground"); bg.inputs["Strength"].default_value = 0.4
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    bpy.ops.object.light_add(type="SUN")
    sun = bpy.context.active_object; sun.name = "Sun"
    sun.data.energy = 3.4
    sun.data.angle = math.radians(1.5)
    sun.rotation_euler = (math.radians(90.0 - sun_elevation), 0, math.radians(sun_rotation + 180.0))


def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    mats = {
        "grass": grass_material(),
        "grass_dark": make_material("ApronGrass", (0.04, 0.17, 0.03), 0.9),
        "tartan": tartan_material(),
        "line": make_material("Line", (0.85, 0.85, 0.83), 0.6),
        "seats": seat_material(),
        "concrete": make_material("Concrete", (0.45, 0.45, 0.43), 0.9),
        "roof": make_material("Roof", (0.78, 0.80, 0.82), 0.35, 0.4),
        "lamp": make_material("Lamp", (1, 1, 1), 0.3, emission=((1.0, 0.95, 0.85), 40.0)),
        "board": make_material("Board", (0.02, 0.02, 0.03), 0.3, emission=((0.1, 0.25, 0.9), 2.0)),
    }
    outer = build_pitch_and_track(mats)
    build_stands(mats, TRACK_W + 14.0)
    build_floodlights(mats, TRACK_W + 14.0)
    build_scoreboard(mats)
    build_surroundings(mats)
    build_world()
    scene.render.engine = "BLENDER_EEVEE"
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    scene.view_settings.exposure = -0.55
    return scene


# --------------------------------------------------------------------------- shots
SHOTS = {
    # name: (camera location, look-at target, focal length mm)
    "aerial":  ((-110, -150, 95),  (0, 0, 0),        32),
    "straight": ((-46, -40.8, 1.15), (12, -40.8, 1.0), 35),
    "stands":  ((0, 52, 9.5),      (0, -20, 1.5),    28),
    "grass":   ((-4, 0, 0.35),     (2, 0, 0.0),      50),
    "lane":    ((-42, -40.8, 0.45), (28, -40.8, 0.0), 40),
}


def aim(cam, target):
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def ensure_camera(name):
    loc, target, lens = SHOTS[name]
    bpy.ops.object.camera_add(location=loc)
    cam = bpy.context.active_object
    cam.data.lens = lens
    cam.data.sensor_width = 36
    aim(cam, target)
    bpy.context.scene.camera = cam
    return cam


def configure_render(w, h, samples):
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    scene.eevee.taa_render_samples = samples
    for prop in ("use_raytracing", "use_shadows", "use_gtao"):
        if hasattr(scene.eevee, prop):
            setattr(scene.eevee, prop, True)


def render_still(name, out_path, w=1920, h=1080, samples=64):
    configure_render(w, h, samples)
    ensure_camera(name)
    scene = bpy.context.scene
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)


def render_video(name, out_path, w=1280, h=720, samples=24, seconds=8, fps=24):
    seconds = int(seconds)
    configure_render(w, h, samples)
    scene = bpy.context.scene
    scene.render.fps = fps
    scene.frame_start, scene.frame_end = 1, seconds * fps
    cam = ensure_camera(name)
    loc, target, _ = SHOTS[name]
    end = Vector(loc) + Vector((80.0, 0.0, 0.0)) if name in ("straight", "lane") else Vector(loc) + Vector((0, 0, 0))
    if name == "aerial":
        end = Vector((110, -150, 95))
    cam.location = loc
    cam.keyframe_insert("location", frame=scene.frame_start)
    cam.location = end
    cam.keyframe_insert("location", frame=scene.frame_end)
    track = bpy.data.objects.new("Aim", None)
    scene.collection.objects.link(track)
    track.location = target
    if name in ("straight", "lane"):
        track.keyframe_insert("location", frame=scene.frame_start)
        track.location = Vector(target) + Vector((80.0, 0.0, 0.0))
        track.keyframe_insert("location", frame=scene.frame_end)
    constraint = cam.constraints.new("TRACK_TO")
    constraint.target = track
    constraint.track_axis = "TRACK_NEGATIVE_Z"
    constraint.up_axis = "UP_Y"
    scene.render.image_settings.media_type = "VIDEO"
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "HIGH"
    scene.render.filepath = out_path
    bpy.ops.render.render(animation=True)


# --------------------------------------------------------------------------- sourced runner
# The legs follow one cycle built from docs/data/sprint_kinematics.json, the same table and the
# same keyframes as src/neucore/simulation/sprintViewHelpers.js. Every angle is a table entry:
# Miyashiro 2019 group means at foot strike and toe-off plus the swing knee minimum and thigh
# lift, joined by straight lines. Swing timing and the model's rest pose are "assumed" entries.
# Trunk, arms and pelvis stay at rest and flight height is not drawn: the source has no data.
REPO_ROOT = Path(__file__).resolve().parents[3]
KINEMATICS_PATH = REPO_ROOT / "docs" / "data" / "sprint_kinematics.json"
DEFAULT_GLB_PATH = REPO_ROOT / "public" / "models" / "ecorche_humanoid.glb"
REST = {}      # rest quaternion per bone (the right femur is stored as a 180 degree flip)
ILLUSTRATION_NOTE = ("Reference cycle: group average of 79 sprinters at 9.9 m/s (Miyashiro 2019) - not Bolt. "
                     "Support phase from data; swing timing assumed. Arm swing assumed, not measured: each upper "
                     "arm copies the opposite thigh (Hinrichs 1987: arms counter the legs), elbow 125-110 deg. "
                     "Trunk, pelvis held still; flight height and step 1-4 angles not shown. 9.89 m/s = 2.15 m x 4.60 Hz; feet may slide. "
                     "Body surface (from the 3D model), carried by the skeleton. Not individual muscles, not measured.")
RUN_LANE_Y = -(R_INNER + LANE_W * 3.5)   # centre of lane 4
RUN_START_X = -30.0

# Mirrors SPRINT_LEG_KEYFRAMES in sprintViewHelpers.js.
LEG_KEYFRAMES = {
    "thigh": [("foot_strike", "top.foot_strike.thigh_segment"), ("toe_off", "top.toe_off.thigh_segment"),
              ("assumed.swing.thigh_lift_maximum_at", "top.swing.thigh_lift_maximum")],
    "knee": [("foot_strike", "top.foot_strike.knee"), ("toe_off", "top.toe_off.knee"),
             ("assumed.swing.knee_minimum_at", "top.swing.knee_minimum")],
    "ankle": [("foot_strike", "top.foot_strike.ankle"), ("toe_off", "top.toe_off.ankle")],
}
# Mirrors SPRINT_ARM_KEYS: assumed stand-ins for gap.arm_swing.
ARM_KEYS = {"per_thigh": "assumed.arm.shoulder_per_opposite_thigh",
            "elbow_back": "assumed.arm.elbow_with_arm_back",
            "elbow_forward": "assumed.arm.elbow_with_arm_forward"}


def table_value(table, entry_id):
    entry = next((e for e in table["entries"] if e["id"] == entry_id), None)
    if entry is None or not isinstance(entry.get("value"), (int, float)) or entry.get("drawable") is False:
        raise ValueError(f"sprint table has no drawable value for {entry_id}")
    return entry["value"]


def keyframe_phase(at, value):
    support = value("top.support_fraction")
    if at == "foot_strike":
        return 0.0
    if at == "toe_off":
        return support
    return support + value(at) * (1.0 - support)


def interpolate_loop(points, p):
    """points sorted by phase, first at 0; the loop closes on it at p = 1."""
    closed = points + [(1.0, points[0][1])]
    i = next(k for k, (phase, _) in enumerate(closed) if phase > p)
    (p0, a0), (p1, a1) = closed[i - 1], closed[i]
    return a0 + (a1 - a0) * (p - p0) / (p1 - p0)


class LegCycle:
    """One leg's cycle; p = 0 is foot strike. Degrees in the study's convention."""

    def __init__(self, table):
        value = lambda entry_id: table_value(table, entry_id)  # noqa: E731
        self.cycle_hz = value("top.cycle_hz")
        self.opposite_leg_offset = value("top.opposite_leg_phase_offset")
        self.speed_ms = value("top.step_length_m") * value("top.step_frequency_hz")
        self.rest = {name: value(f"assumed.rig_rest.{entry}")
                     for name, entry in (("thigh", "thigh_segment"), ("knee", "knee"), ("ankle", "ankle"))}
        self.channels = {name: sorted((keyframe_phase(at, value), value(angle)) for at, angle in keys)
                         for name, keys in LEG_KEYFRAMES.items()}
        self.arm = {name: value(entry) for name, entry in ARM_KEYS.items()}
        thighs = [angle for _, angle in self.channels["thigh"]]
        self.thigh_back, self.thigh_forward = min(thighs), max(thighs)

    def leg_at(self, phase):
        p = phase % 1.0
        thigh, knee, ankle = (interpolate_loop(self.channels[n], p) for n in ("thigh", "knee", "ankle"))
        return {"thigh": thigh, "shank": thigh - (180.0 - knee), "knee": knee, "ankle": ankle}

    def arm_at(self, phase):
        """The arm on the side whose leg is at phase follows the other leg's thigh. The elbow
        flexes forward, so the forearm sits ahead of the upper arm."""
        thigh = self.leg_at(phase + self.opposite_leg_offset)["thigh"]
        forwardness = (thigh - self.thigh_back) / (self.thigh_forward - self.thigh_back)
        elbow = self.arm["elbow_back"] + (self.arm["elbow_forward"] - self.arm["elbow_back"]) * forwardness
        upper = self.arm["per_thigh"] * thigh
        return {"upper": upper, "elbow": elbow, "forearm": upper + (180.0 - elbow)}


CYCLE = LegCycle(json.loads(KINEMATICS_PATH.read_text(encoding="utf-8")))
RUN_SPEED_MS = CYCLE.speed_ms          # derived: step length x step rate
RUN_CYCLES_PER_S = CYCLE.cycle_hz      # derived: one leg's cycle, two steps


def bone_material():
    mat = make_material("Bone", (0.80, 0.76, 0.66), roughness=0.5)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    if "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = 0.08
    return mat


def mirror_axial_bones(parts):
    """The GLB's pelvis, sacrum, coccyx, rib cage and vertebrae are half meshes (x >= 0): the
    source file's Mirror modifier was never applied. Add a reflected copy of each, as the app
    does in GLBSkeleton._mirrorAxialBones. Limbs already come as L/R pairs and are skipped.
    Returns the copies that have no parent, so the caller can attach them with the hip."""
    roots = []
    for name, src in parts.items():
        if src.type != "MESH" or name.endswith((".L", ".R")):
            continue
        xs = [(src.matrix_world @ v.co).x for v in src.data.vertices]
        if min(xs) < -0.001 and max(xs) > 0.001:
            continue
        copy = src.copy()                     # shares the mesh; no children are copied
        copy.name = src.name + "_mirror"
        copy.scale.x = -copy.scale.x          # pivot is on the midline, so this reflects it
        bpy.context.scene.collection.objects.link(copy)
        if copy.parent is None:
            roots.append(copy)
    return roots


# Body surface: the GLB's skin mesh (not individual muscles), tinted the app's muscle colour
# (GLBSkeleton: 0x9A4F49) and
# cut the app's way: the model's x >= 0 half solid, the other half see-through so bones show.
SURFACE_SRGB = (0x9A / 255, 0x4F / 255, 0x49 / 255)
SURFACE_SEE_THROUGH_ALPHA = 0.25
BODY_NAME = "GEO-body_male_realistic"
# Each surface bone follows one skeleton part, so the surface moves only as the sourced skeleton
# moves: (bone, part at its head, tail, part it follows). A tail is a part name, or
# (part to point toward, length in m), or (None, length) for straight up. Arm, chest and head
# bones never move; they exist so the hands and torso bind to them, not to the legs.
SURFACE_BONES = [
    ("pelvis", "hip", (None, 0.30), "hip"),
    ("chest", "ripcage", "skull", "ripcage"),
    ("head", "skull", (None, 0.22), "skull"),
] + [bone for side in ("L", "R") for bone in (
    (f"thigh.{side}", f"leg_femur.{side}", f"leg_tibula.{side}", f"leg_femur.{side}"),
    (f"shin.{side}", f"leg_tibula.{side}", f"foot_talus.{side}", f"leg_tibula.{side}"),
    (f"foot.{side}", f"foot_talus.{side}", f"metatarsal.3.{side}", f"foot_talus.{side}"),
    (f"upper_arm.{side}", f"arm_humerus.{side}", f"arm_radius.{side}", f"arm_humerus.{side}"),
    (f"forearm.{side}", f"arm_radius.{side}", f"hand_center.{side}", f"arm_radius.{side}"),
    (f"hand.{side}", f"hand_center.{side}", (f"metacarpal.middle.{side}", 0.12), f"hand_center.{side}"),
)]


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def surface_material(name, alpha):
    mat = make_material(name, tuple(srgb_to_linear(c) for c in SURFACE_SRGB), roughness=0.55)
    if alpha < 1.0:
        mat.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = alpha
        mat.surface_render_method = "BLENDED"
        mat.use_backface_culling = True
    return mat


def align_body_to_skeleton(body):
    """The GLB models the body 2.26 m to the side of the skeleton and 6% shorter. Scale it to
    the skeleton's height and centre it on the skeleton's floor, as the app's old _alignRig did,
    and bake that into the vertices so the surface starts in skeleton space."""
    skeleton = [o.matrix_world @ v.co for o in bpy.data.objects
                if o.name.startswith("GEO-skeletion.") and o.type == "MESH" for v in o.data.vertices]
    world = body.matrix_world.copy()
    surface = [world @ v.co for v in body.data.vertices]
    def bounds(points):
        return [(min(p[i] for p in points), max(p[i] for p in points)) for i in range(3)]
    sk, sh = bounds(skeleton), bounds(surface)
    scale = (sk[2][1] - sk[2][0]) / (sh[2][1] - sh[2][0])
    centre = lambda b, i: (b[i][0] + b[i][1]) / 2  # noqa: E731
    placed = [Vector((centre(sk, 0) + (p.x - centre(sh, 0)) * scale,
                      centre(sk, 1) + (p.y - centre(sh, 1)) * scale,
                      sk[2][0] + (p.z - sh[2][0]) * scale)) for p in surface]
    body.parent = None
    body.matrix_world.identity()
    body.data.vertices.foreach_set("co", [c for p in placed for c in p])
    body.data.update()


def build_body_surface(body, parts):
    """Rebind the body to bones that follow the posed skeleton. The GLB's own rig is unusable:
    every body vertex is weighted to one right finger bone."""
    align_body_to_skeleton(body)
    weld_seams(body)
    body.modifiers.clear()
    body.vertex_groups.clear()
    body.data.materials.clear()
    body.data.materials.append(surface_material("BodySurface", 1.0))
    body.data.materials.append(surface_material("BodySurfaceSeeThrough", SURFACE_SEE_THROUGH_ALPHA))
    body.data.polygons.foreach_set("material_index", [0 if f.center.x >= 0 else 1 for f in body.data.polygons])
    body.data.polygons.foreach_set("use_smooth", [True] * len(body.data.polygons))
    bpy.context.view_layer.update()
    joint = lambda name: parts[name].matrix_world.translation.copy()  # noqa: E731
    arm_data = bpy.data.armatures.new("ARM_BodySurface")
    arm = bpy.data.objects.new("ARM_BodySurface", arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for bone, head, tail, _ in SURFACE_BONES:
        eb = arm_data.edit_bones.new(bone)
        eb.head = joint(head)
        if isinstance(tail, str):
            eb.tail = joint(tail)
        else:
            toward, length = tail
            direction = (joint(toward) - eb.head) if toward else Vector((0.0, 0.0, 1.0))
            eb.tail = eb.head + direction.normalized() * length
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone, _, _, follows in SURFACE_BONES:
        con = arm.pose.bones[bone].constraints.new("CHILD_OF")
        con.target = parts[follows]
        con.inverse_matrix = parts[follows].matrix_world.inverted()
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    bind_unweighted_to_nearest_bone(body, arm)
    fit_surface_arms_to_skeleton(body, arm, parts)
    return body


def weld_seams(body):
    """The export split the surface at every texture seam, so heat weighting saw separate
    pieces and the skin tore apart at the waist and hips once the thigh moved. Weld them."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(body.data)
    before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0001)
    print("BODY_SURFACE welded", before - len(bm.verts), "seam vertices")
    bm.to_mesh(body.data)
    bm.free()


def weighted_centroid(body, group, minimum=0.6):
    index = body.vertex_groups[group].index
    points = [v.co for v in body.data.vertices
              if any(e.group == index and e.weight > minimum for e in v.groups)]
    return sum(points, Vector()) / len(points)


def mesh_centroid(objects):
    points = [o.matrix_world @ v.co for o in objects if o.type == "MESH" for v in o.data.vertices]
    return sum(points, Vector()) / len(points)


def swing_about(pivot, from_point, to_point):
    """Rigid rotation about pivot that turns the pivot->from_point direction onto pivot->to_point."""
    from mathutils import Matrix
    turn = (from_point - pivot).rotation_difference(to_point - pivot).to_matrix().to_4x4()
    return Matrix.Translation(pivot) @ turn @ Matrix.Translation(-pivot)


def fit_surface_arms_to_skeleton(body, arm, parts):
    """The surface's arms hang 4 cm inside and 7-10 cm below the skeleton's. At rest, swing the
    upper arm about the shoulder onto the skeleton's elbow, then forearm and hand about that
    elbow onto the skeleton's hand; the Child Of bones then carry that fit as the arms swing."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for side in ("L", "R"):
        shoulder = parts[f"arm_humerus.{side}"].matrix_world.translation
        elbow = parts[f"arm_radius.{side}"].matrix_world.translation
        hand = mesh_centroid([parts[f"hand_center.{side}"], *parts[f"hand_center.{side}"].children_recursive])
        surface_elbow = (weighted_centroid(body, f"upper_arm.{side}", 0.25)
                       + weighted_centroid(body, f"forearm.{side}", 0.25)) / 2
        upper = swing_about(shoulder, surface_elbow, elbow)
        moved_elbow = upper @ surface_elbow
        lower = swing_about(moved_elbow, upper @ weighted_centroid(body, f"hand.{side}"), hand) @ upper
        for bone, fit in ((f"upper_arm.{side}", upper), (f"forearm.{side}", lower), (f"hand.{side}", lower)):
            arm.pose.bones[bone].matrix = fit @ arm.data.bones[bone].matrix_local
        bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="OBJECT")


def bind_unweighted_to_nearest_bone(body, arm):
    """Heat weighting skips detached parts; give each skipped vertex fully to its nearest bone."""
    from mathutils.geometry import intersect_point_line
    segments = [(b.name, b.head_local, b.tail_local) for b in arm.data.bones]
    def distance(co, head, tail):
        point, t = intersect_point_line(co, head, tail)
        return (co - (head if t < 0 else tail if t > 1 else point)).length
    groups = {g.name: g for g in body.vertex_groups}
    skipped = [v for v in body.data.vertices if not any(g.weight > 0 for g in v.groups)]
    for v in skipped:
        co = body.matrix_world @ v.co
        name = min(segments, key=lambda seg: distance(co, seg[1], seg[2]))[0]
        groups[name].add([v.index], 1.0, "REPLACE")
    print("BODY_SURFACE vertices", len(body.data.vertices), "bound to nearest bone", len(skipped))


def import_runner(glb_path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    new = [o for o in bpy.data.objects if o not in before]
    body = bpy.data.objects[BODY_NAME]
    glb_rigs = [o for o in new if o.type == "ARMATURE"]
    for o in new:
        if not o.name.startswith("GEO-skeletion.") and o is not body and o.type != "ARMATURE":
            bpy.data.objects.remove(o, do_unlink=True)
    mat = bone_material()
    parts = {o.name.replace("GEO-skeletion.", ""): o for o in bpy.data.objects
             if o.name.startswith("GEO-skeletion.")}
    for o in parts.values():
        REST[o.name] = o.rotation_quaternion.copy()
        if o.type == "MESH":
            o.data.materials.clear()
            o.data.materials.append(mat)
            o.data.polygons.foreach_set("use_smooth", [True] * len(o.data.polygons))
    mirror_roots = mirror_axial_bones(parts)
    bind_arms(parts)
    build_body_surface(body, parts)
    for o in glb_rigs:
        bpy.data.objects.remove(o, do_unlink=True)
    runner = bpy.data.objects.new("Runner", None)
    bpy.context.scene.collection.objects.link(runner)
    runner.rotation_euler = (0, 0, math.radians(90))
    for root in [parts["hip"], *mirror_roots]:
        root.parent = runner
    return runner, parts


def foot_subtree(root):
    out, stack = [], list(root.children)
    while stack:
        o = stack.pop()
        out.append(o)
        stack.extend(o.children)
    return [o for o in out if o.type == "MESH"]


def lowest_z(objs):
    low = 1e9
    for o in objs:
        mw = o.matrix_world
        for c in o.bound_box:
            low = min(low, (mw @ Vector(c)).z)
    return low


def bend(part, degrees):
    """Rotate a bone about its local X (the lateral axis) on top of its rest rotation."""
    part.rotation_quaternion = REST[part.name] @ Quaternion((1.0, 0.0, 0.0), math.radians(degrees))


ARM_BIND = {}


def bind_arms(parts):
    """At rest, before the runner turns: per side, the rest side-view angles and each arm bone's
    local copy of the body's side-to-side (hip) axis. Turning about that axis changes the
    side-view angle by exactly the turn, whatever the arm's sideways tilt (the GLB's arms hang
    out). The model faces -Y, so forward is -Y and up is +Z."""
    bpy.context.view_layer.update()
    at = lambda name: parts[name].matrix_world.translation.copy()  # noqa: E731
    lateral = (at("leg_femur.R") - at("leg_femur.L")).normalized()
    forward, up = Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0))
    def side_angle(a, b):
        v = at(b) - at(a)
        return math.degrees(math.atan2(v.dot(forward), -v.dot(up)))
    turn_sign = 1.0 if (Quaternion(lateral, 0.1) @ -up).dot(forward) > 0 else -1.0
    for side in ("L", "R"):
        bones = [f"arm_humerus.{side}", f"arm_radius.{side}", f"arm_ulna.{side}"]
        ARM_BIND[side] = {
            "rest_upper": side_angle(f"arm_humerus.{side}", f"arm_radius.{side}"),
            "rest_forearm": side_angle(f"arm_radius.{side}", f"hand_center.{side}"),
            "axes": {b: rotation_frame_axis(parts[b], lateral) for b in bones},
            "sign": turn_sign,
        }


def rotation_frame_axis(part, world_axis):
    """A turn composed onto rotation_quaternion acts in the frame parent x parent-inverse x
    rest rotation. The right scapula is mirrored (scale -1): take the axis through that full
    frame and reverse the turn where the frame is mirrored. Returns (axis, sense)."""
    frame = part.matrix_world @ part.matrix_basis.inverted() @ REST[part.name].to_matrix().to_4x4()
    linear = frame.to_3x3()
    return (linear.inverted() @ world_axis).normalized(), (1.0 if linear.determinant() > 0 else -1.0)


def turn_arm_bone(part, axis_sense, degrees):
    axis, sense = axis_sense
    part.rotation_quaternion = REST[part.name] @ Quaternion(axis, math.radians(sense * degrees))


def pose_arm(parts, side, arm):
    bind = ARM_BIND[side]
    shoulder = bind["sign"] * (arm["upper"] - bind["rest_upper"])
    elbow = bind["sign"] * (arm["forearm"] - bind["rest_forearm"]) - shoulder
    turn_arm_bone(parts[f"arm_humerus.{side}"], bind["axes"][f"arm_humerus.{side}"], shoulder)
    for bone in (f"arm_radius.{side}", f"arm_ulna.{side}"):
        turn_arm_bone(parts[bone], bind["axes"][bone], elbow)


def pose_at(parts, p):
    """Sourced leg pose for cycle phase p; the right leg runs half a cycle behind the left.
    Signs measured on this model in Blender 5.1: +bend on the femur tips the thigh back,
    on the tibula flexes the knee, on the talus plantarflexes the ankle."""
    rest = CYCLE.rest
    for side, shift in (("L", 0.0), ("R", CYCLE.opposite_leg_offset)):
        leg = CYCLE.leg_at(p + shift)
        bend(parts[f"leg_femur.{side}"], -(leg["thigh"] - rest["thigh"]))
        bend(parts[f"leg_tibula.{side}"], rest["knee"] - leg["knee"])
        bend(parts[f"foot_talus.{side}"], leg["ankle"] - rest["ankle"])
        pose_arm(parts, side, CYCLE.arm_at(p + shift))


def animate_runner(runner, parts, seconds, fps):
    scene = bpy.context.scene
    feet = foot_subtree(parts["leg_tibula.L"]) + foot_subtree(parts["leg_tibula.R"])
    frames = int(seconds * fps)
    for f in range(frames + 1):
        t = f / fps
        scene.frame_set(f + 1)
        pose_at(parts, (t * RUN_CYCLES_PER_S) % 1.0)
        runner.location = (RUN_START_X + RUN_SPEED_MS * t, RUN_LANE_Y, 0.0)
        bpy.context.view_layer.update()
        runner.location.z -= lowest_z(feet)      # keep the lowest foot exactly on the track
        runner.keyframe_insert("location", frame=f + 1)
        for o in parts.values():
            o.keyframe_insert("rotation_quaternion", frame=f + 1)


def burn_in_note():
    r = bpy.context.scene.render
    r.use_stamp = True
    for flag in ("use_stamp_date", "use_stamp_time", "use_stamp_render_time", "use_stamp_frame",
                 "use_stamp_frame_range", "use_stamp_memory", "use_stamp_hostname", "use_stamp_camera",
                 "use_stamp_lens", "use_stamp_scene", "use_stamp_marker", "use_stamp_filename",
                 "use_stamp_sequencer_strip"):
        if hasattr(r, flag):
            setattr(r, flag, False)
    r.use_stamp_note = True
    r.stamp_note_text = ILLUSTRATION_NOTE
    r.stamp_font_size = 22
    r.use_stamp_labels = False


RUNNER_CAMS = {
    # name: (offset from runner, aim offset from runner, lens)
    "runner_side":  ((0.0, 5.2, 1.0),  (0.0, 0.0, 0.9), 50),
    "runner_chase": ((-4.5, 0.6, 1.5), (2.0, 0.0, 0.9), 40),
    "runner_front": ((7.0, -0.4, 1.0), (0.0, 0.0, 0.95), 45),
}


def render_runner(name, out_path, w, h, samples, seconds, glb_path, fps=24, still_frame=None):
    scene = bpy.context.scene
    configure_render(w, h, samples)
    scene.render.fps = fps
    runner, parts = import_runner(glb_path)
    animate_runner(runner, parts, seconds, fps)
    scene.frame_start, scene.frame_end = 1, int(seconds * fps) + 1
    off, aim_off, lens = RUNNER_CAMS[name]
    bpy.ops.object.camera_add()
    cam = bpy.context.active_object
    cam.data.lens, cam.data.sensor_width = lens, 36
    scene.camera = cam
    target = bpy.data.objects.new("CamTarget", None)
    scene.collection.objects.link(target)
    # Key every frame like the runner: two Bezier keys ease the camera, and at 9.89 m/s the
    # eased camera loses the runner mid-clip (Python keyframe_insert ignores the user default).
    for f in range(scene.frame_start, scene.frame_end + 1):
        t = (f - 1) / fps
        x = RUN_START_X + RUN_SPEED_MS * t
        cam.location = (x + off[0], RUN_LANE_Y + off[1], off[2])
        target.location = (x + aim_off[0], RUN_LANE_Y + aim_off[1], aim_off[2])
        cam.keyframe_insert("location", frame=f)
        target.keyframe_insert("location", frame=f)
    con = cam.constraints.new("TRACK_TO")
    con.target, con.track_axis, con.up_axis = target, "TRACK_NEGATIVE_Z", "UP_Y"
    burn_in_note()
    if still_frame is not None:
        scene.frame_set(int(still_frame))
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        return
    scene.render.image_settings.media_type = "VIDEO"
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "HIGH"
    scene.render.filepath = out_path
    bpy.ops.render.render(animation=True)


def main():
    args = argv_after_dashes()
    glb_path = Path(pop_option(args, "--glb", DEFAULT_GLB_PATH))
    mode = args[0]
    if mode == "build":
        build_scene()
        bpy.ops.wm.save_as_mainfile(filepath=args[1])
        print("BUILD_OK", args[1])
    elif mode == "still":
        w, h, s = (int(x) for x in args[3:6]) if len(args) >= 6 else (1920, 1080, 64)
        render_still(args[1], args[2], w, h, s)
        print("STILL_OK", args[2])
    elif mode == "runner-still":      # runner-still CAM OUT.png W H SAMPLES FRAME
        w, h, s2, frame = (int(x) for x in args[3:7])
        render_runner(args[1], args[2], w, h, s2, 3, glb_path, still_frame=frame)
        print("RUNNER_STILL_OK", args[2])
    elif mode == "runner-video":      # runner-video CAM OUT.mp4 W H SAMPLES SECONDS
        w, h, s2, secs = (int(x) for x in args[3:7])
        render_runner(args[1], args[2], w, h, s2, secs, glb_path)
        print("RUNNER_VIDEO_OK", args[2])
    elif mode == "video":
        w, h, s = (int(x) for x in args[3:6]) if len(args) >= 6 else (1280, 720, 24)
        render_video(args[1], args[2], w, h, s, *(args[6:7] or [8]))
        print("VIDEO_OK", args[2])


main()
