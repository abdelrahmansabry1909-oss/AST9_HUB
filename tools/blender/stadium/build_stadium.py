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
from mathutils import Matrix, Quaternion, Vector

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
# The pelvis stays at rest and flight height is not drawn: the source has no data.
REPO_ROOT = Path(__file__).resolve().parents[3]
KINEMATICS_PATH = REPO_ROOT / "docs" / "data" / "sprint_kinematics.json"
DEFAULT_GLB_PATH = REPO_ROOT / "public" / "models" / "ecorche_humanoid.glb"
REST = {}      # rest quaternion per bone (the right femur is stored as a 180 degree flip)
ILLUSTRATION_NOTE = ('Reference cycle: mean of 79 sprinters at 9.9 m/s (Miyashiro 2019), not Bolt. 4x slower than real '
                     'time. Leg angles at foot strike, toe-off and the bend in contact are data; their timing and the '
                     'curves between are assumed. Trunk lean derived from hip and thigh angles. Pelvis and chest turn and '
                     'tilt read off a figure (Nagahara, late acceleration, +/-2 deg). Arm swing, steady head assumed. Foot planted in '
                     "contact, gravity in flight. Body surface: the model's skin, not muscles.")
# The stamp is drawn in a fixed band: a 614-character note was cut off mid-word, so fail instead.
NOTE_MAX_CHARS = 480
RUN_LANE_Y = -(R_INNER + LANE_W * 3.5)   # centre of lane 4
RUN_START_X = -30.0

# Mirrors SPRINT_LEG_KEYFRAMES in sprintViewHelpers.js.
LEG_KEYFRAMES = {
    "thigh": [("foot_strike", "top.foot_strike.thigh_segment"), ("toe_off", "top.toe_off.thigh_segment"),
              ("assumed.swing.thigh_lift_maximum_at", "top.swing.thigh_lift_maximum")],
    "knee": [("foot_strike", "top.foot_strike.knee"), ("assumed.support.minimum_at", "top.support.knee_minimum"),
             ("toe_off", "top.toe_off.knee"), ("assumed.swing.knee_minimum_at", "top.swing.knee_minimum")],
    "ankle": [("foot_strike", "top.foot_strike.ankle"), ("assumed.support.minimum_at", "top.support.ankle_minimum"),
              ("toe_off", "top.toe_off.ankle")],
}
# Mirrors SPRINT_ARM_KEYS: assumed stand-ins for gap.arm_swing.
# Mirrors SPRINT_TRUNK_KEYS: hip (greater trochanter) to suprasternal notch, derived.
TRUNK_KEYS = {"foot_strike": "top.trunk_lean_implied_foot_strike",
              "toe_off": "top.trunk_lean_implied_toe_off"}
ARM_KEYS = {"per_thigh": "assumed.arm.shoulder_per_opposite_thigh",
            "elbow_back": "assumed.arm.elbow_with_arm_back",
            "elbow_forward": "assumed.arm.elbow_with_arm_forward"}


# Mirrors SPRINT_AXIAL_KEYS: pelvis and thorax rotation/obliquity read off Nagahara's Figure 2
# (late acceleration, +/-2 deg), stance-side terms.
AXIAL_KEYS = {f"{segment}_{plane}": {"foot_strike": f"figure.{segment}.{plane}.foot_strike",
                                      "toe_off": f"figure.{segment}.{plane}.toe_off"}
              for segment in ("pelvis", "thorax") for plane in ("rotation", "obliquity")}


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
    if at.startswith("assumed.support."):
        return value(at) * support
    return support + value(at) * (1.0 - support)


def loop_slopes(points, period, support):
    """Slopes at each key of a closed loop. Foot strike (phase 0) and toe-off (phase = support)
    carry the joint's average rate inside contact, so the body keeps moving through both events
    (the table gives angles at the events, not turning points); a stop there stalled the planted
    body to 0.5 m/s at toe-off. With support None (the trunk) no key carries. Every other key gets a monotone (Fritsch-Carlson) slope: zero at
    a peak or trough, so the curve never passes a measured extreme."""
    n = len(points)
    gaps = [((points[(i + 1) % n][0] - points[i][0]) % period) or period for i in range(n)]
    rises = [(points[(i + 1) % n][1] - points[i][1]) / gaps[i] for i in range(n)]
    slopes = []
    for i in range(n):
        before, after = rises[i - 1], rises[i]
        if support is not None and points[i][0] == 0.0:
            slopes.append(after)
            continue
        if support is not None and points[i][0] == support:
            slopes.append(before)
            continue
        if before * after <= 0:
            slopes.append(0.0)
            continue
        w1, w2 = 2 * gaps[i] + gaps[i - 1], gaps[i] + 2 * gaps[i - 1]
        slopes.append((w1 + w2) / (w1 / before + w2 / after))
    return gaps, slopes


def interpolate_loop(points, p, support, period=1.0):
    """Smooth closed curve through keys sorted by phase, first at 0, repeating every period.
    Mirrors interpolateLoop in sprintViewHelpers.js. Straight lines turned corners at every key,
    which read as robotic; this keeps every key exact."""
    gaps, slopes = loop_slopes(points, period, support)
    p %= period
    i = max(k for k, (phase, _) in enumerate(points) if phase <= p)
    j = (i + 1) % len(points)
    gap = gaps[i]
    s = (p - points[i][0]) / gap
    return ((2 * s**3 - 3 * s**2 + 1) * points[i][1] + (s**3 - 2 * s**2 + s) * gap * slopes[i]
            + (3 * s**2 - 2 * s**3) * points[j][1] + (s**3 - s**2) * gap * slopes[j])


# Channels that keep their in-contact rate through foot strike and toe-off. The ankle is left
# out: its toe-off angle is its measured peak plantarflexion, and carrying its 850 deg/s push
# past toe-off pointed the foot 31 deg beyond it.
CARRY_THROUGH_EVENTS = ("thigh", "knee")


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
        self.trunk = {name: value(entry) for name, entry in TRUNK_KEYS.items()}
        self.support = value("top.support_fraction")
        half = self.opposite_leg_offset
        self.axial = {name: [(0.0, value(ids["foot_strike"])), (self.support, value(ids["toe_off"])),
                             (half, -value(ids["foot_strike"])), (half + self.support, -value(ids["toe_off"]))]
                      for name, ids in AXIAL_KEYS.items()}
        thighs = [angle for _, angle in self.channels["thigh"]]
        self.thigh_back, self.thigh_forward = min(thighs), max(thighs)

    def leg_at(self, phase):
        p = phase % 1.0
        thigh, knee, ankle = (interpolate_loop(self.channels[n], p, self.support if n in CARRY_THROUGH_EVENTS else None)
                              for n in ("thigh", "knee", "ankle"))
        return {"thigh": thigh, "shank": thigh - (180.0 - knee), "knee": knee, "ankle": ankle}

    def arm_at(self, phase):
        """The arm on the side whose leg is at phase follows the other leg's thigh. The elbow
        flexes forward, so the forearm sits ahead of the upper arm."""
        thigh = self.leg_at(phase + self.opposite_leg_offset)["thigh"]
        forwardness = min(1.0, max(0.0, (thigh - self.thigh_back) / (self.thigh_forward - self.thigh_back)))
        elbow = self.arm["elbow_back"] + (self.arm["elbow_forward"] - self.arm["elbow_back"]) * forwardness
        upper = self.arm["per_thigh"] * thigh
        return {"upper": upper, "elbow": elbow, "forearm": upper + (180.0 - elbow)}

    def axial_at(self, phase):
        """Mirrors axialAt: pelvis and thorax in the left side's terms (rotation positive when the
        left side is forward, obliquity when it is up)."""
        return {name: interpolate_loop(keys, phase % 1.0, None) for name, keys in self.axial.items()}

    def trunk_at(self, phase):
        """One trunk serves both legs, so it repeats every step (half a cycle): foot strike to
        toe-off from the table, then back to the next foot strike; the path between is assumed."""
        keys = [(0.0, self.trunk["foot_strike"]), (self.support, self.trunk["toe_off"])]
        return interpolate_loop(keys, phase, None, self.opposite_leg_offset)


def trunk_turn_for(lean, pivot, hip, notch):
    """Mirrors trunkTurnFor: the forward turn about the lumbosacral joint (pivot) that puts the
    hip-to-notch line `lean` degrees forward of vertical. Points are side-view (forward, up)."""
    f, u = notch[0] - pivot[0], notch[1] - pivot[1]
    def lean_after(turn):
        c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        return math.degrees(math.atan2(pivot[0] + f * c + u * s - hip[0], pivot[1] - f * s + u * c - hip[1]))
    low, high = -60.0, 60.0
    for _ in range(40):
        mid = (low + high) / 2
        low, high = (mid, high) if lean_after(mid) < lean else (low, mid)
    return (low + high) / 2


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


# Body surface: the GLB's skin mesh (not individual muscles), fitted over the bones and
# carried by them, in an opaque natural skin tone (owner's choice, 2026-12-14).
SKIN_SRGB = (0.80, 0.55, 0.42)
# Looks only, nothing measured: skin tone variation, hair and eyes. Positions are found on the
# model (nose tip, eye pockets); sizes are typical adult values.
SKIN_FLUSH_SRGB = (0.78, 0.47, 0.37)
SKIN_SHADOW_SRGB = (0.66, 0.43, 0.32)
HAIR_SRGB = (0.03, 0.022, 0.018)
HAIRLINE_SOFT_M = 0.004
# Hairline height above the eyes, by degrees round the head from the front: forehead, temple,
# above the ear, behind the ear, nape.
HAIRLINE_ABOVE_EYES_M = ((0.0, 0.07), (35.0, 0.068), (65.0, 0.052), (95.0, 0.035), (115.0, 0.02),
                         (145.0, -0.012), (165.0, -0.036), (180.0, -0.045))
EYE_RADIUS_M = 0.012              # adult eyeball, about 24 mm across
EYE_SET_BACK_M = 0.003            # front of the eye this far behind the lids
EYE_GAZE_DOWN_DEG = 10.0          # eyes on the track ahead, not the horizon (assumed)
FACE = {}
MOUTH_GAP_KEPT = 0.12             # the model's open lips close to this share of their gap (assumed)
LID_EDGE_DEG = (22.0, -28.0)      # upper and lower lid edge above the gaze line, at the eye's middle
LID_RADIUS_SCALE = 1.1            # lids ride 1.2 mm in front of the eyeball
MAX_PUSH_M = 0.03               # a bigger "need" is a mis-test, not a real miss
SKIN_CLEARANCE_M = 0.006          # skin kept at least this far outside every bone point
BODY_NAME = "GEO-body_male_realistic"
FORWARD = Vector((0.0, -1.0, 0.0))  # the GLB faces -Y before the runner is turned
# Each surface bone follows one skeleton part, so the surface moves only as the sourced skeleton
# moves: (bone, part at its head, tail, part it follows). A tail is a part name, or
# (part to point toward, length in m), or (None, length) for straight up.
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


def linear_rgba(srgb):
    return (*(srgb_to_linear(c) for c in srgb), 1.0)


def mix_colour(nodes, links, factor, a, b):
    """Colour a blended toward b by factor (a socket); a and b are sockets or RGBA tuples."""
    mix = nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    sockets = {s.name: s for s in mix.inputs if s.type in ("RGBA", "VALUE") and s.enabled}
    links.new(factor, sockets["Factor"])
    for name, colour in (("A", a), ("B", b)):
        if isinstance(colour, tuple):
            sockets[name].default_value = colour
        else:
            links.new(colour, sockets[name])
    return next(s for s in mix.outputs if s.type == "RGBA" and s.enabled)


def rest_noise(nodes, links, scale, detail=2.0):
    """Noise read at each vertex's rest position, so it stays on the skin as the body moves."""
    rest = nodes.new("ShaderNodeAttribute")
    rest.attribute_type, rest.attribute_name = "GEOMETRY", "rest_co"
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = detail
    links.new(rest.outputs["Vector"], noise.inputs["Vector"])
    return noise.outputs["Fac"]


def ramp(nodes, links, value, low, high, out_low=0.0, out_high=1.0):
    node = nodes.new("ShaderNodeMapRange")
    node.interpolation_type = "SMOOTHSTEP"
    for name, v in (("From Min", low), ("From Max", high), ("To Min", out_low), ("To Max", out_high)):
        node.inputs[name].default_value = v
    links.new(value, node.inputs["Value"])
    return node.outputs["Result"]


def maths(nodes, links, operation, *inputs):
    """A Math node's output; each input is a socket or a number."""
    node = nodes.new("ShaderNodeMath")
    node.operation = operation
    for socket, value in zip(node.inputs, inputs):
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            links.new(value, socket)
    return node.outputs["Value"]


def rest_from_face(nodes, links):
    """Per pixel, the rest position less the head's axis, as x, y and height above the eyes. The
    hairline and brows are drawn from it, not from vertex values: the head's faces are about
    1 cm across, which made both edges blocky."""
    rest = nodes.new("ShaderNodeAttribute")
    rest.attribute_type, rest.attribute_name = "GEOMETRY", "rest_co"
    axis = FACE["axis"]
    eye_z = sum(e.z for e in FACE["eyes"]) / 2
    offset = nodes.new("ShaderNodeVectorMath")
    offset.operation = "SUBTRACT"
    links.new(rest.outputs["Vector"], offset.inputs[0])
    offset.inputs[1].default_value = (axis.x, axis.y, eye_z)
    parts = nodes.new("ShaderNodeSeparateXYZ")
    links.new(offset.outputs["Vector"], parts.inputs[0])
    return parts.outputs["X"], parts.outputs["Y"], parts.outputs["Z"]


def hair_depth(nodes, links, x, y, height):
    """Metres inside the hairline (negative outside): it rises from the nape to the forehead as
    given round the head by HAIRLINE_ABOVE_EYES_M, eased between its rows."""
    degrees = maths(nodes, links, "DEGREES", maths(nodes, links, "ARCTAN2", maths(nodes, links, "ABSOLUTE", x),
                                                   maths(nodes, links, "MULTIPLY", y, -1.0)))
    table = HAIRLINE_ABOVE_EYES_M
    line = table[0][1]
    for (a0, h0), (a1, h1) in zip(table, table[1:]):
        line = maths(nodes, links, "ADD", line, ramp(nodes, links, degrees, a0, a1, 0.0, h1 - h0))
    return maths(nodes, links, "SUBTRACT", height, line)


def brow_depth(nodes, links, x, y, height):
    """Metres inside an eyebrow: an arch about 17 mm above each eye, 10 mm deep at the nose end
    and tapering smoothly to a point at the temple, on the front of the face only."""
    eye = FACE["eyes"][0]
    out = maths(nodes, links, "SUBTRACT", maths(nodes, links, "ABSOLUTE", x), abs(eye.x - FACE["axis"].x))
    bend = maths(nodes, links, "DIVIDE", maths(nodes, links, "SUBTRACT", out, 0.008), 0.022)
    arch = maths(nodes, links, "SUBTRACT", 0.020, maths(nodes, links, "MULTIPLY", maths(nodes, links, "MULTIPLY", bend, bend), 0.004))
    along = maths(nodes, links, "DIVIDE", maths(nodes, links, "ADD", out, 0.018), 0.044)
    half = maths(nodes, links, "SUBTRACT", 0.005, maths(nodes, links, "MULTIPLY", maths(nodes, links, "MULTIPLY", along, along), 0.0044))
    across = maths(nodes, links, "SUBTRACT", half, maths(nodes, links, "ABSOLUTE", maths(nodes, links, "SUBTRACT", height, arch)))
    front = maths(nodes, links, "MULTIPLY", maths(nodes, links, "SUBTRACT", eye.y - FACE["axis"].y - 0.004, y), 10.0)
    ends = maths(nodes, links, "MINIMUM", maths(nodes, links, "ADD", out, 0.018), maths(nodes, links, "SUBTRACT", 0.026, out))
    return maths(nodes, links, "MINIMUM", maths(nodes, links, "MINIMUM", across, ends), front)


def streaks(nodes, links, stretch):
    """Noise at the rest position squeezed along the hairs (stretch = per-axis scale), so the
    hair reads as strands, not grain."""
    rest = nodes.new("ShaderNodeAttribute")
    rest.attribute_type, rest.attribute_name = "GEOMETRY", "rest_co"
    mapping = nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = stretch
    links.new(rest.outputs["Vector"], mapping.inputs["Vector"])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.0
    noise.inputs["Detail"].default_value = 3.0
    links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
    return noise.outputs["Fac"]


def draw_hair(nodes, links, tone, region):
    """Tone darkened to hair inside region = (depth socket, soft edge m, texture socket)."""
    depth, soft_edge, texture = region
    cover = maths(nodes, links, "MULTIPLY", ramp(nodes, links, depth, 0.0, soft_edge), texture)
    return mix_colour(nodes, links, cover, tone, linear_rgba(HAIR_SRGB))


def skin_material():
    """Skin with blotchy tone and pores, plus buzz-cut hair and eyebrows drawn per pixel from
    each point's rest position (FACE must be filled first). No crease darkening of its own: an ambient-occlusion node changed
    1% of pixels, as the renderer's own occlusion already shades the model's folds."""
    mat = make_material("BodySkin", tuple(srgb_to_linear(c) for c in SKIN_SRGB), roughness=0.45)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    for name, value in (("Subsurface Weight", 0.3), ("Subsurface Scale", 0.006),
                        ("Subsurface Radius", (1.0, 0.4, 0.25))):
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = value
    tone = mix_colour(nodes, links, ramp(nodes, links, rest_noise(nodes, links, 22.0, 4.0), 0.35, 0.7, 0.0, 0.6),
                      tuple(bsdf.inputs["Base Color"].default_value), linear_rgba(SKIN_FLUSH_SRGB))
    tone = mix_colour(nodes, links, ramp(nodes, links, rest_noise(nodes, links, 260.0), 0.45, 0.7, 0.0, 0.25),
                      tone, linear_rgba(SKIN_SHADOW_SRGB))
    x, y, height = rest_from_face(nodes, links)
    scalp = hair_depth(nodes, links, x, y, height)
    stubble = ramp(nodes, links, rest_noise(nodes, links, 2400.0), 0.3, 0.6, 0.65, 0.95)
    brow_hairs = ramp(nodes, links, streaks(nodes, links, (250.0, 250.0, 2200.0)), 0.3, 0.65, 0.6, 1.0)
    tone = draw_hair(nodes, links, tone, (scalp, HAIRLINE_SOFT_M, stubble))
    tone = draw_hair(nodes, links, tone, (brow_depth(nodes, links, x, y, height), 0.002, brow_hairs))
    links.new(tone, bsdf.inputs["Base Color"])
    matte = nodes.new("ShaderNodeMath")
    matte.operation = "MAXIMUM"
    links.new(ramp(nodes, links, rest_noise(nodes, links, 60.0), 0.3, 0.7, 0.38, 0.55), matte.inputs[0])
    links.new(ramp(nodes, links, scalp, 0.0, HAIRLINE_SOFT_M, 0.0, 0.75), matte.inputs[1])
    links.new(matte.outputs["Value"], bsdf.inputs["Roughness"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.12
    bump.inputs["Distance"].default_value = 0.0004
    links.new(rest_noise(nodes, links, 900.0), bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mat.surface_render_method = "DITHERED"
    return mat


def align_body_to_skeleton(body):
    """The GLB models the body 2.26 m to the side of the skeleton and 6% shorter. Scale it to
    the skeleton's height and centre it on the skeleton's floor, and bake that into the
    vertices so the surface starts in skeleton space. Segments are fitted after this."""
    skeleton = skeleton_points(step=1)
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
    set_coords(body, placed)


def set_coords(body, points):
    body.data.vertices.foreach_set("co", [c for p in points for c in p])
    body.data.update()


def skeleton_points(step=1, parts_subset=None):
    objects = parts_subset or [o for o in bpy.data.objects
                               if o.name.startswith("GEO-skeletion.") and o.type == "MESH"]
    return [o.matrix_world @ v.co for o in objects if o.type == "MESH" for v in list(o.data.vertices)[::step]]


def centroid(points):
    return sum(points, Vector()) / len(points)


def slice_centroid(points, z, band=0.015):
    return centroid([p for p in points if abs(p.z - z) < band])


def front_centroid(points, share=0.2):
    """Centre of the most-forward share of the points (the toe end of a foot)."""
    ranked = sorted(points, key=lambda p: p.dot(FORWARD), reverse=True)
    return centroid(ranked[:max(1, int(len(ranked) * share))])


def along_arm(points, shoulder, distance, band=0.015):
    return centroid([p for p in points if abs((p - shoulder).length - distance) < band])


# Rough half-thickness of each body segment, so a vertex is labelled by the segment whose
# surface (line distance minus this) it is closest to, not just the nearest bone line.
SEGMENT_RADIUS = {"torso": 0.15, "head": 0.09, "thigh": 0.08, "shin": 0.05, "foot": 0.04,
                  "upper_arm": 0.045, "forearm": 0.035, "hand": 0.03}
TOES = ("proximal.1", "proximal.2", "proximal.3", "proximal.4", "proximal.5",
        "middle.2", "middle.3", "middle.4", "middle.5", "distal.1", "distal.2", "distal.3", "distal.4", "distal.5")


def subtree_points(parts, name):
    return skeleton_points(1, [parts[name], *parts[name].children_recursive])


def bone_landmarks(parts):
    """Joint points of the skeleton, plus the toe end of each foot and fingertip end of each
    hand (the most forward / farthest bone points), and the top of the skull."""
    joint = lambda name: parts[name].matrix_world.translation.copy()  # noqa: E731
    marks = {"neck": joint("skull"), "c7": joint("spine_cervical_c7"),
             "hips": (joint("leg_femur.L") + joint("leg_femur.R")) / 2}
    skull = subtree_points(parts, "skull")
    marks["head_top"] = Vector((*centroid(skull).xy, max(p.z for p in skull)))
    for side in ("L", "R"):
        for key, name in (("hip", "leg_femur"), ("knee", "leg_tibula"), ("ankle", "foot_talus"),
                          ("shoulder", "arm_humerus"), ("elbow", "arm_radius"), ("wrist", "hand_center")):
            marks[f"{key}.{side}"] = joint(f"{name}.{side}")
        foot = [p for p in subtree_points(parts, f"foot_talus.{side}") if p.z < 0.06]
        marks[f"toe.{side}"] = front_centroid(foot)
        shoulder = marks[f"shoulder.{side}"]
        marks[f"tip.{side}"] = max(subtree_points(parts, f"hand_center.{side}"), key=lambda p: (p - shoulder).length)
    return marks


def segment_lines(marks):
    lines = {"torso": (marks["hips"], marks["c7"]), "head": (marks["neck"], marks["head_top"])}
    for side in ("L", "R"):
        m = lambda key: marks[f"{key}.{side}"]  # noqa: E731
        lines.update({f"thigh.{side}": (m("hip"), m("knee")), f"shin.{side}": (m("knee"), m("ankle")),
                      f"foot.{side}": (m("ankle"), m("toe")), f"upper_arm.{side}": (m("shoulder"), m("elbow")),
                      f"forearm.{side}": (m("elbow"), m("wrist")), f"hand.{side}": (m("wrist"), m("tip"))})
    return lines


def label_vertices(points, lines):
    """Body segment of each skin point: the segment line it is nearest to, less that segment's
    half-thickness."""
    from mathutils.geometry import intersect_point_line
    def gap(p, name):
        head, tail = lines[name]
        q, t = intersect_point_line(p, head, tail)
        q = head if t < 0 else tail if t > 1 else q
        return (p - q).length - SEGMENT_RADIUS[name.split(".")[0]]
    return [min(lines, key=lambda name: gap(p, name)) for p in points]


def part_segments(name):
    """Which skin segments may cover a skeleton part (its own, plus neighbours at joints)."""
    if not name.endswith((".L", ".R")):
        # Pelvis, spine and ribs against torso skin only: tested against a thigh, a pubis
        # point reads as "outside" the inner thigh and the push folds the crotch.
        return {"head"} if name.startswith("skull") else {"torso", "head"}
    side, base = name[-1], name[:-2]
    s = lambda seg: f"{seg}.{side}"  # noqa: E731
    if base == "leg_femur":
        return {s("thigh"), "torso"}
    if base == "leg_patella":
        return {s("thigh"), s("shin")}
    if base in ("leg_tibula", "leg_fibula"):
        return {s("shin"), s("thigh"), s("foot")}
    if base.startswith("foot_") or base.startswith("metatarsal") or base in TOES:
        return {s("foot"), s("shin")}
    if base == "arm_humerus":
        return {s("upper_arm"), s("forearm"), "torso"}
    if base in ("arm_radius", "arm_ulna"):
        return {s("forearm"), s("upper_arm"), s("hand")}
    if base in ("shoulder_scapula", "clavicle"):
        return {"torso", s("upper_arm")}
    return {s("hand"), s("forearm")}


def outer_skin_vertices(body):
    """Index set of the largest connected piece: the outer skin, not the eyes or mouth."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    seen, best = set(), set()
    for start in bm.verts:
        if start.index in seen:
            continue
        piece, stack = set(), [start]
        while stack:
            v = stack.pop()
            if v.index in piece:
                continue
            piece.add(v.index)
            stack.extend(e.other_vert(v) for e in v.link_edges)
        seen |= piece
        best = max(best, piece, key=len)
    bm.free()
    return best


def fit_segments(body, parts):
    """Where each skin segment is and where its bone is: (name, skin head, skin tail, bone head,
    bone tail, uniform). The skin's joints are read from its own shape: knee and ankle from leg
    cross-sections, foot from its outline, elbow and wrist at the bone's proportions along the
    skin arm. Measured on this model the skin stood 7 cm wider at the ankles, its feet 5 cm back
    and its head smaller than the skull, so one global scale left 46% of bone points outside."""
    skin = [v.co.copy() for v in body.data.vertices]
    marks = bone_landmarks(parts)
    labels = label_vertices(skin, segment_lines(marks))
    region = lambda side, *segs: [p for p, lab in zip(skin, labels) if lab in {f"{x}.{side}" for x in segs}]  # noqa: E731
    segments = []
    for side in ("L", "R"):
        m = lambda key: marks[f"{key}.{side}"]  # noqa: E731
        leg = region(side, "thigh", "shin", "foot")
        skin_knee = slice_centroid(leg, m("knee").z)
        upper, lower = slice_centroid(leg, 0.35), slice_centroid(leg, 0.18)
        skin_ankle = lower + (upper - lower) * ((m("ankle").z - lower.z) / (upper.z - lower.z))
        skin_toe = front_centroid([p for p in leg if p.z < 0.06])
        segments += [
            (f"thigh.{side}", m("hip"), skin_knee, m("hip"), m("knee"), False),
            (f"shin.{side}", skin_knee, skin_ankle, m("knee"), m("ankle"), False),
            (f"foot.{side}", skin_ankle, skin_toe, m("ankle"), m("toe"), False),
        ]
        arm = region(side, "upper_arm", "forearm", "hand")
        shoulder = m("shoulder")
        skin_tip = max(arm, key=lambda p: (p - shoulder).length)
        scale = (skin_tip - shoulder).length / (m("tip") - shoulder).length
        skin_elbow = along_arm(arm, shoulder, (m("elbow") - shoulder).length * scale)
        skin_wrist = along_arm(arm, shoulder, (m("wrist") - shoulder).length * scale)
        segments += [
            (f"upper_arm.{side}", shoulder, skin_elbow, shoulder, m("elbow"), False),
            (f"forearm.{side}", skin_elbow, skin_wrist, m("elbow"), m("wrist"), False),
            (f"hand.{side}", skin_wrist, skin_tip, m("wrist"), m("tip"), False),
        ]
    head = [p for p, lab in zip(skin, labels) if lab == "head"]
    skin_top = Vector((*centroid(head).xy, max(p.z for p in head)))
    segments.append(("head", marks["neck"], skin_top, marks["neck"], marks["head_top"], True))
    return segments


REST_LABELS = {}


def skin_fit_report(body, parts, points=None, only=None):
    """Bone points outside the outer skin of the segments that should cover them:
    {part base name: [count, outside, deepest m]} and the per-face needs used for pushing.
    With no points, measures the rest mesh and records its labels; posed points (the same
    vertices, moved) reuse those rest labels, since a lifted foot has no floor landmarks."""
    from collections import defaultdict
    from mathutils.bvhtree import BVHTree
    outer = outer_skin_vertices(body)
    if points is None:
        points = [v.co.copy() for v in body.data.vertices]
        REST_LABELS[body.name] = label_vertices(points, segment_lines(bone_landmarks(parts)))
    labels = REST_LABELS[body.name]
    trees = {}
    def tree_for(allowed):
        key = frozenset(allowed)
        if key not in trees:
            faces = [list(f.vertices) for f in body.data.polygons
                     if all(i in outer and labels[i] in key for i in f.vertices)]
            trees[key] = (BVHTree.FromPolygons(points, faces), faces)
        return trees[key]
    whole_skin = tree_for(set(labels))[0]
    stats, needs = defaultdict(lambda: [0, 0, 0.0]), {}
    for o in bpy.data.objects:
        if not o.name.startswith("GEO-skeletion.") or o.type != "MESH":
            continue
        name = o.name.replace("GEO-skeletion.", "").replace("_mirror", "")
        if only is not None and name.split(".")[0] not in only:
            continue
        tree, faces = tree_for(part_segments(name))
        row = stats[name.split(".")[0]]
        for v in list(o.data.vertices)[::2]:
            q = o.matrix_world @ v.co
            location, normal, face, _ = tree.find_nearest(q)
            if location is None:
                continue
            depth = (q - location).dot(normal)
            if depth + SKIN_CLEARANCE_M > 0:
                # Inside the skin as a whole, it is not showing: its own segment's skin is just
                # far off (the skull's base against the ear's back, as the jaw is labelled torso).
                near, across, _, _ = whole_skin.find_nearest(q)
                depth = min(depth, (q - near).dot(across))
            row[0] += 1
            if depth > 0:
                row[1] += 1
                row[2] = max(row[2], depth)
            if depth + SKIN_CLEARANCE_M > 0:
                for i in faces[face]:
                    needs[i] = max(needs.get(i, 0.0), depth + SKIN_CLEARANCE_M)
    return stats, needs


def print_fit(stats, tag):
    total = sum(r[0] for r in stats.values())
    out = sum(r[1] for r in stats.values())
    print("SKIN_FIT %s: %d/%d bone points outside skin (%.1f%%)" % (tag, out, total, 100 * out / max(1, total)))
    for name, (n, k, deep) in sorted(stats.items(), key=lambda kv: -kv[1][1] / max(1, kv[1][0]))[:8]:
        if k:
            print("  %-22s %5.1f%% out, deepest %.1f cm" % (name, 100 * k / n, 100 * deep))


def retarget_skin_to_bones(body, parts):
    """Move each skin segment onto its bone with a temporary rig: bones at the skin's joints,
    automatic weights, then each bone posed onto the skeleton (limbs stretched along their
    length only, so their girth stays the model's; the head scaled evenly). Bake the result."""
    segments = fit_segments(body, parts)
    arm_data = bpy.data.armatures.new("ARM_SkinFit")
    rig = bpy.data.objects.new("ARM_SkinFit", arm_data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    torso = arm_data.edit_bones.new("torso")
    torso.head, torso.tail = parts["hip"].matrix_world.translation.copy(), parts["skull"].matrix_world.translation.copy()
    for name, skin_head, skin_tail, _, _, _ in segments:
        eb = arm_data.edit_bones.new(name)
        eb.head, eb.tail = skin_head, skin_tail
    bpy.ops.object.mode_set(mode="OBJECT")
    bind_with_automatic_weights(body, rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    for name, skin_head, skin_tail, bone_head, bone_tail, uniform in segments:
        stretch = (bone_tail - bone_head).length / (skin_tail - skin_head).length
        turn = (skin_tail - skin_head).rotation_difference(bone_tail - bone_head).to_matrix().to_4x4()
        rest = rig.data.bones[name].matrix_local.copy()
        rest.translation = Vector()
        size = Matrix.Diagonal((stretch if uniform else 1.0, stretch, stretch if uniform else 1.0, 1.0))
        rig.pose.bones[name].matrix = Matrix.Translation(bone_head) @ turn @ rest @ size
        print("SKIN_FIT %-12s moved %.3f m, turned %.1f deg, length x%.2f" % (
            name, (bone_head - skin_head).length + 0.0, math.degrees((skin_tail - skin_head).angle(bone_tail - bone_head)), stretch))
    bpy.ops.object.mode_set(mode="OBJECT")
    bake_deformation(body)
    bpy.data.objects.remove(rig, do_unlink=True)


def bind_with_automatic_weights(body, rig):
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    bind_unweighted_to_nearest_bone(body, rig)


def tie_face_to_skull(body, parts):
    """Automatic weights tie the face only 50-70% to the head (the chest bone ends at the skull's
    base, level with the mouth), so a head held still while the chest turns sheared the face
    off the skull. Share each vertex's head-plus-chest weight by which bone is nearer, the skull
    or the neck vertebrae, so the face follows the skull; fade back to the automatic weights
    between the jaw and C7, so the shoulders and chest keep theirs."""
    from mathutils.kdtree import KDTree
    def tree_of(points):
        tree = KDTree(len(points))
        for i, point in enumerate(points):
            tree.insert(point, i)
        tree.balance()
        return tree
    skull_points = skeleton_points(1, [parts["skull"]])
    skull = tree_of(skull_points)
    neck = tree_of(skeleton_points(1, [parts[f"spine_cervical_c{i}"] for i in range(1, 8)] + [parts["spine_thoracic_t1"]]))
    c7, jaw = parts["spine_cervical_c7"].matrix_world.translation.z, min(p.z for p in skull_points)
    head, chest = body.vertex_groups["head"], body.vertex_groups["chest"]
    for v in body.data.vertices:
        if v.co.z <= c7:
            continue
        weights = {body.vertex_groups[g.group].name: g.weight for g in v.groups}
        total = weights.get("head", 0.0) + weights.get("chest", 0.0)
        if total == 0.0:
            continue
        near_skull, near_neck = skull.find(v.co)[2], neck.find(v.co)[2]
        nearer = smoothstep((near_neck / (near_skull + near_neck) - 0.35) / 0.3)
        fade = smoothstep((v.co.z - c7) / (jaw - c7))
        share = weights.get("head", 0.0) / total + (nearer - weights.get("head", 0.0) / total) * fade
        head.add([v.index], total * share, "REPLACE")
        chest.add([v.index], total * (1.0 - share), "REPLACE")


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def bake_deformation(body):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    evaluated = body.evaluated_get(dg)
    mesh = evaluated.to_mesh()
    placed = [evaluated.matrix_world @ v.co for v in mesh.vertices]
    evaluated.to_mesh_clear()
    body.modifiers.clear()
    body.vertex_groups.clear()
    body.parent = None
    body.matrix_world.identity()
    set_coords(body, placed)


def push_skin_outside_bones(body, parts, rounds=4):
    """Wherever a bone point is outside the skin that should cover it, or closer than
    SKIN_CLEARANCE_M, push that skin face out along its vertex normals, then spread the push
    over neighbouring vertices so the skin stays smooth instead of tenting over single points."""
    best = None
    for round_ in range(rounds):
        stats, needs = skin_fit_report(body, parts)
        outside = sum(row[1] for row in stats.values())
        print_fit(stats, f"before push {round_ + 1}")
        if best is not None and outside >= best[0]:
            set_coords(body, best[1])      # this round made it worse: keep the best and stop
            break
        best = (outside, [v.co.copy() for v in body.data.vertices])
        if not needs:
            break
        push_vertices(body, needs)
    print_fit(skin_fit_report(body, parts)[0], "after push")


def push_vertices(body, needs):
    """Move vertices out along their normals by the needed amount, spread over neighbours."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    bm.normal_update()
    need = [min(MAX_PUSH_M, needs.get(v.index, 0.0)) for v in bm.verts]
    around = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    push = need[:]
    for _ in range(12):
        push = [max(need[i], 0.5 * push[i] + 0.5 * sum(push[j] for j in around[i]) / max(1, len(around[i])))
                for i in range(len(push))]
    for v in bm.verts:
        v.co += v.normal * push[v.index]
    bm.to_mesh(body.data)
    bm.free()
    body.data.update()


def build_body_surface(body, parts):
    """Fit the GLB's skin over the skeleton, then bind it to bones that follow the posed
    skeleton. The GLB's own rig is unusable: every body vertex is weighted to one finger bone."""
    align_body_to_skeleton(body)
    weld_seams(body)
    body.modifiers.clear()
    body.vertex_groups.clear()
    retarget_skin_to_bones(body, parts)
    push_skin_outside_bones(body, parts)
    dress_body(body, parts)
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
    bind_with_automatic_weights(body, arm)
    tie_face_to_skull(body, parts)
    # Dual-quaternion skinning keeps a bending knee or ankle from collapsing inward, which
    # is what let the kneecap and shin show through mid-stride with plain linear skinning.
    for modifier in body.modifiers:
        if modifier.type == "ARMATURE":
            modifier.use_deform_preserve_volume = True
    return body


# Sprint kit, close-fitting as race kit is: a T-shirt and shorts drawn on the skin itself and
# lifted a few millimetres so their hems read, so they move exactly as the body does. No cloth
# simulation: it would add flapping that nothing measured supports. Each vertex stores how far
# inside each garment it lies (metres, negative outside); the shader draws the hem where that
# crosses zero, so hems run straight through the triangles instead of zigzagging along them.
SHIRT_SRGB = (0.10, 0.28, 0.55)
SHORTS_SRGB = (0.07, 0.07, 0.08)
FABRIC_LIFT_M = 0.004
WAIST_ABOVE_HIP_M = 0.12        # waistband height above the hip joints
SLEEVE_SHARE = 0.45             # sleeves cover this share of the upper arm
SHORTS_LEG_SHARE = 0.45         # shorts cover this share of the thigh
COLLAR_DROP_M = (0.06, 0.01)    # crew neck below C7 at the front and at the back
NECK_OPENING_M = (0.075, 0.085)  # its half-width and half-depth round the neck, measured skin
NECK_CENTRE_AHEAD_M = 0.027      # the neck's middle is this far in front of C7
OUTSIDE_M = -1.0


def share_along(point, head, tail):
    """How far along head->tail the point lies, 0 at head and 1 at tail."""
    axis = tail - head
    return (point - head).dot(axis) / axis.length_squared


def inside_garments(point, label, marks):
    """(shirt, shorts): metres inside each garment's hems for one rest skin point; the shirt's
    neckline is left to collar_depth."""
    base, _, side = label.partition(".")
    waist = marks["hips"].z + WAIST_ABOVE_HIP_M
    if base == "torso":
        return point.z - waist, waist - point.z
    if base == "upper_arm":
        head, tail = marks[f"shoulder.{side}"], marks[f"elbow.{side}"]
        return (SLEEVE_SHARE - share_along(point, head, tail)) * (tail - head).length, OUTSIDE_M
    if base == "thigh":
        head, tail = marks[f"hip.{side}"], marks[f"knee.{side}"]
        return OUTSIDE_M, (SHORTS_LEG_SHARE - share_along(point, head, tail)) * (tail - head).length
    return OUTSIDE_M, OUTSIDE_M


def collar_depth(point, c7):
    """Metres inside the shirt's crew neck (negative in the opening): the shirt covers skin
    outside an ellipse round the neck, or below a neckline that falls from just under C7 at the
    back to COLLAR_DROP_M[0] at the front, and never above C7. kit_material draws the same
    neckline per pixel (collar_depth_nodes)."""
    half_x, half_y = NECK_OPENING_M
    middle_y = c7.y - NECK_CENTRE_AHEAD_M
    ring = math.hypot((point.x - c7.x) / half_x, (point.y - middle_y) / half_y)
    front, back = COLLAR_DROP_M
    line = c7.z - front + (front - back) * (point.y - middle_y + half_y) / (2 * half_y)
    return min(max((ring - 1.0) * half_x, line - point.z), c7.z - point.z)


def collar_depth_nodes(nodes, links, c7):
    """collar_depth per pixel, from the rest position."""
    rest = nodes.new("ShaderNodeAttribute")
    rest.attribute_type, rest.attribute_name = "GEOMETRY", "rest_co"
    half_x, half_y = NECK_OPENING_M
    middle_y = c7.y - NECK_CENTRE_AHEAD_M
    offset = nodes.new("ShaderNodeVectorMath")
    offset.operation = "SUBTRACT"
    links.new(rest.outputs["Vector"], offset.inputs[0])
    offset.inputs[1].default_value = (c7.x, middle_y, c7.z)
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(offset.outputs["Vector"], split.inputs[0])
    x, y, z = split.outputs["X"], split.outputs["Y"], split.outputs["Z"]
    ring = maths(nodes, links, "SQRT", maths(nodes, links, "ADD",
                 maths(nodes, links, "POWER", maths(nodes, links, "DIVIDE", x, half_x), 2.0),
                 maths(nodes, links, "POWER", maths(nodes, links, "DIVIDE", y, half_y), 2.0)))
    front, back = COLLAR_DROP_M
    line = maths(nodes, links, "ADD", -front, maths(nodes, links, "MULTIPLY", maths(nodes, links, "ADD", y, half_y),
                                                     (front - back) / (2 * half_y)))
    outside = maths(nodes, links, "MAXIMUM", maths(nodes, links, "MULTIPLY", maths(nodes, links, "SUBTRACT", ring, 1.0), half_x),
                    maths(nodes, links, "SUBTRACT", line, z))
    return maths(nodes, links, "MINIMUM", outside, maths(nodes, links, "MULTIPLY", z, -1.0))


def kit_material(c7):
    """Skin, shirt and shorts in one material, chosen per pixel by the 'shirt' and 'shorts'
    vertex attributes (positive inside), the shirt also cut per pixel at its neckline."""
    mat = skin_material()
    mat.name = "BodyKit"
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    output = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
    shader = output.inputs["Surface"].links[0].from_socket
    for garment, srgb in (("shirt", SHIRT_SRGB), ("shorts", SHORTS_SRGB)):
        fabric = nodes.new("ShaderNodeBsdfPrincipled")
        fabric.inputs["Base Color"].default_value = (*(srgb_to_linear(c) for c in srgb), 1.0)
        fabric.inputs["Roughness"].default_value = 0.8
        if "Sheen Weight" in fabric.inputs:
            fabric.inputs["Sheen Weight"].default_value = 0.4
        attribute = nodes.new("ShaderNodeAttribute")
        attribute.attribute_type = "GEOMETRY"
        attribute.attribute_name = garment
        depth = attribute.outputs["Fac"]
        if garment == "shirt":
            depth = maths(nodes, links, "MINIMUM", depth, collar_depth_nodes(nodes, links, c7))
        inside = nodes.new("ShaderNodeMath")
        inside.operation = "GREATER_THAN"
        inside.inputs[1].default_value = 0.0
        links.new(depth, inside.inputs[0])
        mix = nodes.new("ShaderNodeMixShader")
        links.new(inside.outputs[0], mix.inputs["Fac"])
        links.new(shader, mix.inputs[1])
        links.new(fabric.outputs["BSDF"], mix.inputs[2])
        shader = mix.outputs["Shader"]
    links.new(shader, output.inputs["Surface"])
    return mat


def find_face(points, labels):
    """On the rest skin (the model faces -Y): the head's vertical axis, and each eye's centre,
    placed EYE_SET_BACK_M behind the lids of its pocket. A pocket is the skin a few mm behind
    its surroundings, beside and above the nose tip."""
    from mathutils.kdtree import KDTree
    head = [p for p, lab in zip(points, labels) if lab == "head"]
    nose = max(head, key=lambda p: -p.y)
    axis = centroid(head)
    near_eyes = [p for p in head if nose.z + 0.008 < p.z < nose.z + 0.068 and 0.010 < abs(p.x - axis.x) < 0.055]
    tree = KDTree(len(near_eyes))
    for i, p in enumerate(near_eyes):
        tree.insert(Vector((p.x, 0.0, p.z)), i)
    tree.balance()
    eyes = []
    for side in (1.0, -1.0):
        pocket, lids = [], []
        for p in near_eyes:
            if side * (p.x - axis.x) < 0:
                continue
            front = max(-near_eyes[i].y for _, i, _ in tree.find_range(Vector((p.x, 0.0, p.z)), 0.008))
            if 0.004 < front + p.y < 0.03 and -nose.y - front < 0.05:
                pocket.append(p)
                lids.append(front)
        lids.sort()
        middle = centroid(pocket)
        eyes.append(Vector((middle.x, -(lids[len(lids) // 2] - EYE_SET_BACK_M - EYE_RADIUS_M), middle.z)))
    return {"axis": axis, "eyes": eyes, "nose": nose}


def close_mouth(body, points, face):
    """The model's lips part about 5 mm over a dark mouth. Pull the lips together towards the
    middle of the gap, and bring the mouth's inside forward behind them, so the lips meet
    (assumed: a sprinter's mouth can be open or closed)."""
    from mathutils.kdtree import KDTree
    nose = face["nose"]
    near = [i for i, p in enumerate(points)
            if abs(p.x - nose.x) < 0.03 and nose.z - 0.045 < p.z < nose.z - 0.012 and p.y < nose.y + 0.05]
    tree = KDTree(len(near))
    for k, i in enumerate(near):
        tree.insert(Vector((points[i].x, 0.0, points[i].z)), k)
    tree.balance()
    front = {i: max(-points[near[k]].y for _, k, _ in tree.find_range(Vector((points[i].x, 0.0, points[i].z)), 0.006))
             for i in near}
    inside = [i for i in near if front[i] + points[i].y > 0.004]
    middle = sorted(points[i].z for i in inside)[len(inside) // 2]
    half_width = max(abs(points[i].x - nose.x) for i in inside) + 0.002
    for i in near:
        point, across = points[i], abs(points[i].x - nose.x) / half_width
        if across >= 1.0:
            continue
        reach, off = 1.0 - across * across, point.z - middle
        if abs(off) < 0.008:
            gathered = off * MOUTH_GAP_KEPT if abs(off) < 0.003 else math.copysign(
                0.003 * MOUTH_GAP_KEPT + (abs(off) - 0.003) * (0.008 - 0.003 * MOUTH_GAP_KEPT) / 0.005, off)
            point.z = middle + off + (gathered - off) * reach
        if i in inside:
            point.y += (front[i] + point.y - 0.0012) * reach
        body.data.vertices[i].co = point
    face["mouth"] = Vector((nose.x, nose.y, middle))


def dress_head(body, parts, points, labels):
    """At rest: close the lips, then store each vertex's rest position (the skin material draws
    its noise, hair and brows from it) and where the face and eyes are."""
    face = find_face(points, labels)
    close_mouth(body, points, face)
    rest = body.data.attributes.new("rest_co", "FLOAT_VECTOR", "POINT")
    rest.data.foreach_set("vector", [c for p in points for c in p])
    FACE.update(face, skull_rest=parts["skull"].matrix_world.copy())


def eye_material():
    """White, a brown iris 12 mm across and a 4 mm pupil, laid out by the angle from the eye's
    own +Z, which points where the eye looks."""
    mat = make_material("Eye", (1.0, 1.0, 1.0), roughness=0.06)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    coords = nodes.new("ShaderNodeTexCoord")
    unit = nodes.new("ShaderNodeVectorMath")
    unit.operation = "NORMALIZE"
    links.new(coords.outputs["Object"], unit.inputs[0])
    along = nodes.new("ShaderNodeSeparateXYZ")
    links.new(unit.outputs["Vector"], along.inputs[0])
    colours = nodes.new("ShaderNodeValToRGB")
    stops = ((0.0, (0.72, 0.68, 0.64)), (0.850, (0.74, 0.70, 0.66)), (0.866, (0.06, 0.04, 0.03)),
             (0.880, (0.24, 0.13, 0.06)), (0.980, (0.16, 0.09, 0.04)), (0.986, (0.01, 0.01, 0.01)))
    elements = colours.color_ramp.elements
    while len(elements) < len(stops):
        elements.new(0.5)
    for element, (at, srgb) in zip(elements, stops):
        element.position, element.color = at, linear_rgba(srgb)
    links.new(along.outputs["Z"], colours.inputs["Fac"])
    links.new(colours.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
    return mat


def add_eyes(parts):
    """Eyes in the pockets found at rest, riding on the skull and looking down the track a little
    below the horizon (assumed: the model has no eyes)."""
    pose_at(parts, 0.0)
    bpy.context.view_layer.update()
    skull = parts["skull"]
    rest_to_now = skull.matrix_world @ FACE["skull_rest"].inverted()
    material = eye_material()
    for eye, side in zip(FACE["eyes"], ("L", "R")):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=EYE_RADIUS_M, segments=32, ring_count=16,
                                             location=rest_to_now @ eye)
        ball = bpy.context.active_object
        ball.name = f"Eye.{side}"
        ball.rotation_mode = "QUATERNION"
        gaze = Quaternion((1.0, 0.0, 0.0), math.radians(EYE_GAZE_DOWN_DEG)) @ FORWARD
        ball.rotation_quaternion = Vector((0.0, 0.0, 1.0)).rotation_difference(gaze)
        ball.data.materials.append(material)
        ball.data.polygons.foreach_set("use_smooth", [True] * len(ball.data.polygons))
        bpy.context.view_layer.update()
        world = ball.matrix_world.copy()
        ball.parent = skull
        ball.matrix_world = world
        add_lids(ball)


def lid_edge(across):
    """Degrees above the gaze line of the upper and lower lid edge, `across` from -1 to 1 from
    corner to corner: an almond whose edges meet at the corners."""
    upper, lower = LID_EDGE_DEG
    return upper - 25.0 * across * across, lower + 25.0 * across * across


def add_lids(ball):
    """Upper and lower lids: shells just in front of the eyeball, in the eyeball's own frame
    (+Z looks, +Y up), with a dark lash line along the upper edge (assumed: the model has none)."""
    radius, rows, columns = EYE_RADIUS_M * LID_RADIUS_SCALE, 10, 24
    verts, faces, lash = [], [], []
    for lid, sign in (("upper", 1.0), ("lower", -1.0)):
        start = len(verts)
        for c in range(columns + 1):
            across = -1.0 + 2.0 * c / columns
            edge = lid_edge(across)[0 if sign > 0 else 1]
            for r in range(rows + 1):
                up = math.radians(edge + (sign * 85.0 - edge) * (r / rows) ** 1.5)
                side = math.radians(100.0 * across)
                verts.append(Vector((math.cos(up) * math.sin(side), math.sin(up), math.cos(up) * math.cos(side))) * radius)
        for c in range(columns):
            for r in range(rows):
                a = start + c * (rows + 1) + r
                quad = (a, a + rows + 1, a + rows + 2, a + 1)
                faces.append(quad if sign > 0 else quad[::-1])
                lash.append(sign > 0 and r == 0)
    mesh = bpy.data.meshes.new(f"Lids.{ball.name}")
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(skin_material())
    mesh.materials.append(make_material("LashLine", linear_rgba(HAIR_SRGB)[:3], roughness=0.7))
    mesh.polygons.foreach_set("material_index", [1 if dark else 0 for dark in lash])
    mesh.polygons.foreach_set("use_smooth", [True] * len(faces))
    lids = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(lids)
    lids.parent = ball


def dress_body(body, parts):
    """At rest, after the fit: store each vertex's depth inside the shirt and the shorts, and
    lift garment vertices off the skin, easing from 0 at the hem to FABRIC_LIFT_M 1 cm in."""
    marks = bone_landmarks(parts)
    points = [v.co.copy() for v in body.data.vertices]
    labels = label_vertices(points, segment_lines(marks))
    depths = [inside_garments(p, lab, marks) for p, lab in zip(points, labels)]
    dress_head(body, parts, points, labels)
    for index, garment in enumerate(("shirt", "shorts")):
        attribute = body.data.attributes.new(garment, "FLOAT", "POINT")
        attribute.data.foreach_set("value", [d[index] for d in depths])
    body.data.materials.clear()
    body.data.materials.append(kit_material(marks["c7"]))
    body.data.update()
    normals = [v.normal.copy() for v in body.data.vertices]
    for v, point, depth, normal in zip(body.data.vertices, points, depths, normals):
        lift = max(min(depth[0], collar_depth(point, marks["c7"])), depth[1])
        v.co += normal * FABRIC_LIFT_M * min(1.0, max(0.0, lift / 0.01))
    print("BODY_SURFACE dressed: vertices in shirt", sum(d[0] > 0 for d in depths), "shorts", sum(d[1] > 0 for d in depths))


def weld_seams(body):
    """The export split the surface at every texture seam, so heat weighting saw separate
    pieces and the skin tore apart at the waist and hips once the thigh moved. Weld them."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(body.data)
    before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0001)
    bm.normal_update()
    original = {f.index: f.normal.copy() for f in bm.faces}
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    turned = sum(1 for f in bm.faces if f.normal.dot(original[f.index]) < 0)
    print("BODY_SURFACE welded", before - len(bm.verts), "seam vertices; turned", turned, "inward faces outward")
    bm.to_mesh(body.data)
    bm.free()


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
    # The skin is fitted to the model's own arm pose; the arms are then lowered like any other
    # pose, so the skin follows them through its binding. The lowered arms are the rest the arm
    # swing turns from.
    build_body_surface(body, parts)
    relax_arms_down(parts)
    for side in ("L", "R"):
        humerus = parts[f"arm_humerus.{side}"]
        REST[humerus.name] = humerus.rotation_quaternion.copy()
    bind_arms(parts)
    bind_trunk(parts)
    bind_axial(parts, mirror_roots)
    push_skin_for_turned_chest(body, parts)
    add_eyes(parts)
    for o in glb_rigs:
        bpy.data.objects.remove(o, do_unlink=True)
    runner = bpy.data.objects.new("Runner", None)
    bpy.context.scene.collection.objects.link(runner)
    runner.rotation_euler = (0, 0, math.radians(90))
    for root in [parts["hip"], *mirror_roots]:
        root.parent = runner
    return runner, parts


def relax_arms_down(parts):
    """Mirrors GLBSkeleton._relaxArmsDown in the app: the GLB's arms hang out sideways (hands
    43 cm from the midline), so point the left humerus's long axis (origin to bounding-box
    centre) at the app's direction, slightly out from straight down, and copy its local rotation
    to the right humerus, whose mirrored scapula makes the pose symmetric."""
    bpy.context.view_layer.update()
    left, right = parts["arm_humerus.L"], parts["arm_humerus.R"]
    target = Vector((0.14, 0.0, -0.99)).normalized()     # app (x, y up, z) = (0.14, -0.99, 0)
    centre = sum((Vector(corner) for corner in left.bound_box), Vector()) / 8
    world = left.matrix_world
    turn = (world.to_3x3() @ centre).normalized().rotation_difference(target).to_matrix().to_4x4()
    origin = Matrix.Translation(world.translation)
    left.matrix_world = origin @ turn @ origin.inverted() @ world
    bpy.context.view_layer.update()
    right.rotation_quaternion = left.rotation_quaternion.copy()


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


TRUNK = {}


def bind_trunk(parts):
    """At rest, before the runner turns. The study's trunk runs from the hip to the suprasternal
    notch: the top front of the rib cage on the midline. The rib cage and the lumbar spine, with
    their mirrored halves, are hung from one pivot at the lumbosacral joint, so the spine turns
    as one piece and does not part from the sacrum; the pelvis and legs stay put."""
    bpy.context.view_layer.update()
    at = lambda name: parts[name].matrix_world.translation.copy()  # noqa: E731
    lateral = (at("leg_femur.R") - at("leg_femur.L")).normalized()
    forward, up = Vector((0.0, -1.0, 0.0)), Vector((0.0, 0.0, 1.0))
    ribs = parts["ripcage"]
    centre = ribs.matrix_world.translation
    midline = [ribs.matrix_world @ v.co for v in ribs.data.vertices
               if abs((ribs.matrix_world @ v.co - centre).dot(lateral)) < 0.012]
    front = max(p.dot(forward) for p in midline)
    notch = max((p for p in midline if p.dot(forward) > front - 0.03), key=lambda p: p.dot(up))
    pivot_point = at("spine_lumbar_l5")
    side_view = lambda p: (p.dot(forward), p.dot(up))  # noqa: E731
    tipped = Quaternion(lateral, 0.1) @ (notch - pivot_point)
    pivot = bpy.data.objects.new("TrunkPivot", None)
    bpy.context.scene.collection.objects.link(pivot)
    pivot.rotation_mode = "QUATERNION"
    pivot.location = pivot_point
    pivot.parent = parts["hip"]
    pivot.matrix_parent_inverse = parts["hip"].matrix_world.inverted()
    bpy.context.view_layer.update()
    for name in ("ripcage", "spine_lumbar_l5"):
        for piece in (parts[name], bpy.data.objects.get(parts[name].name + "_mirror")):
            if piece is not None:
                world = piece.matrix_world.copy()
                piece.parent = pivot
                piece.matrix_world = world
    REST[pivot.name] = pivot.rotation_quaternion.copy()
    parts["trunk_pivot"] = pivot
    TRUNK.update(pivot=pivot, axis=rotation_frame_axis(pivot, lateral),
                 lean_sign=1.0 if tipped.dot(forward) > (notch - pivot_point).dot(forward) else -1.0,
                 side_view=(side_view(pivot_point), side_view(at("leg_femur.L") / 2 + at("leg_femur.R") / 2),
                            side_view(notch)))


def pose_trunk(lean):
    """Tip the trunk to `lean` (hip-to-notch, degrees forward); returns the turn applied."""
    turn = trunk_turn_for(lean, *TRUNK["side_view"])
    axis, sense = TRUNK["axis"]
    TRUNK["pivot"].rotation_quaternion = Quaternion(axis, math.radians(sense * TRUNK["lean_sign"] * turn))
    return turn


AXIAL = {}
# Bones whose world orientation is kept when the pelvis and chest turn, so the sourced thigh
# angles and the assumed arm angles stay as drawn; their children follow them.
# The skull too (assumed, not measured): the head keeps facing down the track while the chest
# turns under it, as sprinters' heads do. It still pitches with the trunk lean.
KEEP_ORIENTATION = ("leg_femur.L", "leg_femur.R", "arm_humerus.L", "arm_humerus.R", "skull")


def bind_axial(parts, mirror_roots):
    """At rest, before the runner turns. The pelvis (the model's root, `hip`, and its mirrored
    half) turns about the midpoint of the hip joints. The chest turns at the trunk pivot (the
    lumbosacral joint) by the thorax-minus-pelvis amount, since it already rides on the pelvis.
    Signs are found on the model: rotation positive moves the left hip forward, obliquity
    positive raises it."""
    bpy.context.view_layer.update()
    at = lambda name: parts[name].matrix_world.translation.copy()  # noqa: E731
    up, forward = Vector((0.0, 0.0, 1.0)), Vector((0.0, -1.0, 0.0))
    centre = (at("leg_femur.L") + at("leg_femur.R")) / 2
    left = at("leg_femur.L") - centre
    sign = lambda axis, probe: 1.0 if (Quaternion(axis, 0.1) @ left).dot(probe) > left.dot(probe) else -1.0  # noqa: E731
    pelvis = [parts["hip"]] + [o for o in mirror_roots if o.name == parts["hip"].name + "_mirror"]
    AXIAL.update(
        centre=centre, up=up, forward=forward,
        rotation_sign=sign(up, forward), obliquity_sign=sign(forward, up),
        pelvis=[(o, o.location.copy(), o.rotation_quaternion.copy()) for o in pelvis],
        kept={name: (parts[name].location.copy(), parts[name].scale.copy()) for name in KEEP_ORIENTATION},
    )


CHEST_FIT_SAMPLES = 12


def posed_skin_points(body):
    bpy.context.view_layer.update()
    evaluated = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    points = [evaluated.matrix_world @ v.co for v in mesh.vertices]
    evaluated.to_mesh_clear()
    return points


def push_skin_for_turned_chest(body, parts):
    """The chest turns against the pelvis, and at the ends of that turn the lower ribs reach
    the flank skin, which was fitted with the chest square; the shoulder blades' tips show
    through as the arms swing. Push the skin out by the most any
    sampled pose needs, once, on the rest mesh."""
    needs = {}
    for i in range(CHEST_FIT_SAMPLES):
        pose_at(parts, i / CHEST_FIT_SAMPLES)
        for vertex, need in skin_fit_report(body, parts, posed_skin_points(body), only={"ripcage", "shoulder_scapula"})[1].items():
            needs[vertex] = max(needs.get(vertex, 0.0), need)
    push_vertices(body, needs)
    print(f"SKIN_FIT chest turn: pushed {len(needs)} skin vertices, up to {max(needs.values(), default=0.0) * 100:.1f} cm")


def axial_turn(rotation, obliquity):
    return (Quaternion(AXIAL["up"], math.radians(AXIAL["rotation_sign"] * rotation))
            @ Quaternion(AXIAL["forward"], math.radians(AXIAL["obliquity_sign"] * obliquity)))


def pose_axial(parts, axial, lean_turn):
    """Turn the pelvis and the chest to the figure's angles; then put back the world
    orientation of the thighs, upper arms and head, as they were with the pelvis at rest."""
    for o, location, rotation in AXIAL["pelvis"]:
        o.rotation_quaternion, o.location = rotation, location
    bpy.context.view_layer.update()
    kept = {name: parts[name].matrix_world.copy() for name in KEEP_ORIENTATION}
    pelvis = axial_turn(axial["pelvis_rotation"], axial["pelvis_obliquity"])
    centre = AXIAL["centre"]
    for o, location, rotation in AXIAL["pelvis"]:
        o.rotation_quaternion = pelvis @ rotation
        o.location = centre + pelvis @ (location - centre)
    chest = axial_turn(axial["thorax_rotation"] - axial["pelvis_rotation"],
                       axial["thorax_obliquity"] - axial["pelvis_obliquity"])
    TRUNK["pivot"].rotation_quaternion = chest @ lean_turn
    bpy.context.view_layer.update()
    for name, world in kept.items():
        part = parts[name]
        world.translation = part.matrix_world.translation
        part.matrix_basis = (part.parent.matrix_world @ part.matrix_parent_inverse).inverted() @ world
        part.location, part.scale = AXIAL["kept"][name]   # orientation only: no drift builds up


def turn_arm_bone(part, axis_sense, degrees):
    axis, sense = axis_sense
    part.rotation_quaternion = REST[part.name] @ Quaternion(axis, math.radians(sense * degrees))


def pose_arm(parts, side, arm, trunk_turn):
    """The arms ride on the rib cage: tipping the trunk forward by trunk_turn swings them back
    by the same amount, so it is added back to keep the arm angles as drawn."""
    bind = ARM_BIND[side]
    shoulder = bind["sign"] * (arm["upper"] - bind["rest_upper"] + trunk_turn)
    elbow = bind["sign"] * (arm["forearm"] - bind["rest_forearm"] + trunk_turn) - shoulder
    turn_arm_bone(parts[f"arm_humerus.{side}"], bind["axes"][f"arm_humerus.{side}"], shoulder)
    for bone in (f"arm_radius.{side}", f"arm_ulna.{side}"):
        turn_arm_bone(parts[bone], bind["axes"][bone], elbow)


def pose_at(parts, p):
    """Sourced leg pose for cycle phase p; the right leg runs half a cycle behind the left.
    Signs measured on this model in Blender 5.1: +bend on the femur tips the thigh back,
    on the tibula flexes the knee, on the talus plantarflexes the ankle."""
    rest = CYCLE.rest
    # The turn of pose_axial keeps the world orientation these bones had before it; start them
    # from rest, or the head (which nothing else poses) would carry the last frame's turn on.
    for name in KEEP_ORIENTATION:
        parts[name].rotation_quaternion = REST[parts[name].name]
    trunk_turn = pose_trunk(CYCLE.trunk_at(p))
    for side, shift in (("L", 0.0), ("R", CYCLE.opposite_leg_offset)):
        leg = CYCLE.leg_at(p + shift)
        bend(parts[f"leg_femur.{side}"], -(leg["thigh"] - rest["thigh"]))
        bend(parts[f"leg_tibula.{side}"], rest["knee"] - leg["knee"])
        bend(parts[f"foot_talus.{side}"], leg["ankle"] - rest["ankle"])
        pose_arm(parts, side, CYCLE.arm_at(p + shift), trunk_turn)
    pose_axial(parts, CYCLE.axial_at(p), TRUNK["pivot"].rotation_quaternion.copy())


SLOW_MOTION = 4          # playback is this many times slower than the run; stamped in the note
GRAVITY_MS2 = 9.81
STEP_SAMPLES = 240


def step_body_path(parts):
    """Where the body is during one step (half a cycle, left foot down first), as
    (phase, forward m, height m) samples. Support: the ball of the stance foot (fifth metatarsal
    head) stays where it landed and the stance foot's lowest point stays on the track. Flight:
    the body moves at a constant forward speed and falls under gravity for the measured flight
    time, landing where the other foot's support begins. Forward speed averaged over the step is
    the table's step length x step rate."""
    step = CYCLE.opposite_leg_offset
    ball, sole = parts["proximal.5.L"], foot_subtree(parts["leg_tibula.L"])
    support = []
    for i in range(STEP_SAMPLES + 1):
        q = CYCLE.support * i / STEP_SAMPLES
        pose_at(parts, q)
        bpy.context.view_layer.update()
        support.append((q, -ball.matrix_world.translation.x, -lowest_z(sole)))
    support = [(q, x - support[0][1], z) for q, x, z in support]
    step_m, flight_s = RUN_SPEED_MS / (2 * RUN_CYCLES_PER_S), (step - CYCLE.support) / RUN_CYCLES_PER_S
    (_, x0, z0), z1 = support[-1], support[0][2]
    flight_speed = (step_m - x0) / flight_s
    rise = (z1 - z0) / flight_s + GRAVITY_MS2 * flight_s / 2
    flight = []
    for i in range(1, STEP_SAMPLES):
        t = flight_s * i / STEP_SAMPLES
        flight.append((CYCLE.support + t * RUN_CYCLES_PER_S, x0 + flight_speed * t,
                       z0 + rise * t - GRAVITY_MS2 * t * t / 2))
    print(f"BODY_PATH support {x0:.3f} m in {CYCLE.support / RUN_CYCLES_PER_S:.3f} s "
          f"({x0 * RUN_CYCLES_PER_S / CYCLE.support:.2f} m/s), flight {step_m - x0:.3f} m "
          f"({flight_speed:.2f} m/s), body height range {min(z for *_, z in support + flight) * 100:.1f}"
          f"..{max(z for *_, z in support + flight) * 100:.1f} cm")
    return support + flight, step_m


def body_at(path, step_m, p):
    """Forward and height of the body at cycle phase p, from the one-step path."""
    step = CYCLE.opposite_leg_offset
    steps, q = divmod(p, step)
    i = max(k for k, (phase, *_) in enumerate(path) if phase <= q)
    (q0, x0, z0) = path[i]
    (q1, x1, z1) = path[i + 1] if i + 1 < len(path) else (step, step_m, path[0][2])
    w = (q - q0) / (q1 - q0)
    return steps * step_m + x0 + (x1 - x0) * w, z0 + (z1 - z0) * w


def animate_runner(runner, parts, seconds, fps):
    """seconds of playback; the run inside it is SLOW_MOTION times shorter."""
    scene = bpy.context.scene
    runner.location = (0.0, 0.0, 0.0)
    path, step_m = step_body_path(parts)
    frames = int(seconds * fps)
    for f in range(frames + 1):
        p = f / fps / SLOW_MOTION * RUN_CYCLES_PER_S
        scene.frame_set(f + 1)
        pose_at(parts, p % 1.0)
        forward, height = body_at(path, step_m, p)
        runner.location = (RUN_START_X + forward, RUN_LANE_Y, height)
        runner.keyframe_insert("location", frame=f + 1)
        for o in [*parts.values(), *(o for o, _, _ in AXIAL["pelvis"])]:
            o.keyframe_insert("rotation_quaternion", frame=f + 1)
            o.keyframe_insert("location", frame=f + 1)


def burn_in_note():
    r = bpy.context.scene.render
    r.use_stamp = True
    for flag in ("use_stamp_date", "use_stamp_time", "use_stamp_render_time", "use_stamp_frame",
                 "use_stamp_frame_range", "use_stamp_memory", "use_stamp_hostname", "use_stamp_camera",
                 "use_stamp_lens", "use_stamp_scene", "use_stamp_marker", "use_stamp_filename",
                 "use_stamp_sequencer_strip"):
        if hasattr(r, flag):
            setattr(r, flag, False)
    if f"{SLOW_MOTION}x slower" not in ILLUSTRATION_NOTE:
        raise ValueError("burned-in note must state the slow-motion factor")
    if len(ILLUSTRATION_NOTE) > NOTE_MAX_CHARS:
        raise ValueError(f"burned-in note is {len(ILLUSTRATION_NOTE)} characters; over {NOTE_MAX_CHARS} it is cut off")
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
        x = RUN_START_X + RUN_SPEED_MS * (f - 1) / fps / SLOW_MOTION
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
