"""
Blender 5.3.1 High-Precision CNC Modeling + Cycles Raytraced 2048px AO Bake Script.
Produces museum-grade GLB assets + public/textures/cabinet_ao.png:
- High-subdivision smooth machined curves (48-64 seg buttons/knobs, 24 seg pins, 240-sample coil spring)
- True physical machined knurling flutes on PlungerKnob
- Dedicated physical "投珠 / DROP" glowing hardware button mount right beside 1-5 bet buttons
- 14°-tilted 3-module top headboard facing straight toward the player's eyes (zero oblique blur)
- Real Cycles raytraced Ambient Occlusion baked to UVMap_AO (TEXCOORD_1) -> cabinet_ao.png
"""

import json
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
LAYOUT_PATH = os.path.join(SCRIPT_DIR, "board_layout.json")
MODELS_DIR = os.path.join(PROJECT_DIR, "public", "models")
TEXTURES_DIR = os.path.join(PROJECT_DIR, "public", "textures")

os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(TEXTURES_DIR, exist_ok=True)

with open(LAYOUT_PATH, "r", encoding="utf-8") as f:
    DATA = json.load(f)

CFG = DATA["config"]
LAYOUT = DATA["layout"]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(
    name,
    base_color=(0.8, 0.8, 0.8, 1.0),
    metallic=0.0,
    roughness=0.4,
    coat_weight=0.0,
    coat_roughness=0.08,
    emission_color=None,
    emission_strength=0.0,
    alpha=1.0,
    ior=1.45,
):
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = ior
    if emission_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0 and "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    return mat


def set_smooth(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True


def apply_box_uv0(obj, scale=0.08):
    """Creates clean uniform world-scale UVMap (channel 0) for brushed-metal bump/roughness maps."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers[0].data
    verts = mesh.vertices
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            v = verts[mesh.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer[loop_idx].uv = (v.x * scale, v.y * scale)
            elif ax >= ay:
                uv_layer[loop_idx].uv = (v.y * scale, v.z * scale)
            else:
                uv_layer[loop_idx].uv = (v.x * scale, v.z * scale)


def add_box(name, size, center, mat, bevel=0.10, segments=4):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()

    obj.location = Vector(center)
    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def add_box_with_rect_hole(name, ox0, ox1, oy0, oy1, hx0, hx1, hy0, hy1, z0, z1, mat, bevel=0.0, segments=3):
    """
    Builds ONE single watertight CNC slab with a real punched rectangular pocket —
    ZERO vertical seam cracks on the front rounded bullnose or metal control plates!
    """
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    xs = [ox0, hx0, hx1, ox1]
    ys = [oy0, hy0, hy1, oy1]
    bm = bmesh.new()

    bot = [[bm.verts.new((x, y, z0)) for x in xs] for y in ys]
    top = [[bm.verts.new((x, y, z1)) for x in xs] for y in ys]

    for iy in range(3):
        for ix in range(3):
            if ix == 1 and iy == 1:
                continue
            bm.faces.new((top[iy][ix], top[iy][ix + 1], top[iy + 1][ix + 1], top[iy + 1][ix]))
            bm.faces.new((bot[iy][ix], bot[iy + 1][ix], bot[iy + 1][ix + 1], bot[iy][ix + 1]))

    for ix in range(3):
        bm.faces.new((bot[0][ix], bot[0][ix + 1], top[0][ix + 1], top[0][ix]))
        bm.faces.new((bot[3][ix + 1], bot[3][ix], top[3][ix], top[3][ix + 1]))
    for iy in range(3):
        bm.faces.new((bot[iy + 1][0], bot[iy][0], top[iy][0], top[iy + 1][0]))
        bm.faces.new((bot[iy][3], bot[iy + 1][3], top[iy + 1][3], top[iy][3]))

    bm.faces.new((bot[1][2], bot[1][1], top[1][1], top[1][2]))
    bm.faces.new((bot[2][1], bot[2][2], top[2][2], top[2][1]))
    bm.faces.new((bot[1][1], bot[2][1], top[2][1], top[1][1]))
    bm.faces.new((bot[2][2], bot[1][2], top[1][2], top[2][2]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0:
        feature_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > 0.35
        ]
        if feature_edges:
            bmesh.ops.bevel(
                bm,
                geom=feature_edges,
                offset=bevel,
                offset_type="OFFSET",
                segments=segments,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )

    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def add_rounded_tray_dish(name, width, depth, height, corner_r, wall_t, floor_t, center_xyz, mat_outer, mat_inner):
    """
    Builds ONE single seamless molded rounded-corner U-dish payout basin (ZERO sharp shoebox corners or plank seams!):
    - Smooth rounded front corners + gently beveled upper lip
    - Separate satin-stainless recessed inner liner basin with smooth curved corners
    """
    def rounded_rect_ring(hw, hd, r, z, segs_per_corner=8):
        r = min(r, hw * 0.48, hd * 0.48)
        pts = []
        # Back-right -> Back-left (sharp/tiny radius against cabinet) -> Front-left (big round) -> Front-right (big round)
        corners = [
            (hw - 0.35, hd - 0.35, 0.35, 0.0, math.pi * 0.5),
            (-(hw - 0.35), hd - 0.35, 0.35, math.pi * 0.5, math.pi),
            (-(hw - r), -(hd - r), r, math.pi, math.pi * 1.5),
            (hw - r, -(hd - r), r, math.pi * 1.5, math.tau),
        ]
        for cx, cy, cr, a0, a1 in corners:
            for k in range(segs_per_corner):
                a = a0 + (a1 - a0) * (k / segs_per_corner)
                pts.append((cx + math.cos(a) * cr, cy + math.sin(a) * cr, z))
        return pts

    hw, hd = width * 0.5, depth * 0.5
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()

    # Outer molded shell rings (bottom bevel -> bottom -> outer wall -> top lip -> inner wall -> inner floor)
    rings_spec = [
        (hw - 0.35, hd - 0.35, corner_r - 0.2, 0.0),
        (hw, hd, corner_r, 0.35),
        (hw, hd, corner_r, height - 0.22),
        (hw - 0.14, hd - 0.14, corner_r - 0.10, height),
        (hw - wall_t + 0.12, hd - wall_t + 0.12, max(0.35, corner_r - wall_t + 0.10), height),
        (hw - wall_t, hd - wall_t, max(0.35, corner_r - wall_t), height - 0.18),
        (hw - wall_t - 0.25, hd - wall_t - 0.25, max(0.30, corner_r - wall_t - 0.20), floor_t),
    ]
    rings = []
    for rw, rd, rr, rz in rings_spec:
        pts = rounded_rect_ring(rw, rd, rr, rz, segs_per_corner=8)
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    # Cap bottom
    bm.faces.new(list(reversed(rings[0])))
    # Bridge consecutive rings
    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    # Cap inner floor
    bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.location = Vector(center_xyz)
    obj.data.materials.append(mat_outer)
    set_smooth(obj)
    apply_box_uv0(obj)

    # Matching rounded brushed-stainless inner tray pad sitting smoothly inside the molded dish!
    pad_mesh = bpy.data.meshes.new(name + "_PadMesh")
    pad_obj = bpy.data.objects.new(name + "_InnerPad", pad_mesh)
    bpy.context.scene.collection.objects.link(pad_obj)
    pbm = bmesh.new()
    pw = hw - wall_t - 0.30
    pd = hd - wall_t - 0.30
    pr = max(0.30, corner_r - wall_t - 0.25)
    p_bot = [pbm.verts.new(p) for p in rounded_rect_ring(pw, pd, pr, floor_t + 0.01, 8)]
    p_top = [pbm.verts.new(p) for p in rounded_rect_ring(pw - 0.08, pd - 0.08, pr, floor_t + 0.14, 8)]
    pbm.faces.new(p_top)
    for i in range(n):
        j = (i + 1) % n
        pbm.faces.new((p_bot[i], p_bot[j], p_top[j], p_top[i]))
    bmesh.ops.recalc_face_normals(pbm, faces=pbm.faces)
    pbm.to_mesh(pad_mesh)
    pbm.free()
    pad_obj.location = Vector(center_xyz)
    pad_obj.data.materials.append(mat_inner)
    set_smooth(pad_obj)
    apply_box_uv0(pad_obj)
    return obj


def add_sloped_cheek(name, x_center, thickness, yz_profile, mat, bevel=0.26):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    half_x = thickness * 0.5
    bm = bmesh.new()
    v_left = [bm.verts.new((x_center - half_x, y, z)) for (y, z) in yz_profile]
    v_right = [bm.verts.new((x_center + half_x, y, z)) for (y, z) in yz_profile]

    bm.faces.new(v_left)
    bm.faces.new(list(reversed(v_right)))
    n = len(yz_profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((v_left[i], v_left[j], v_right[j], v_right[i]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=4,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def add_lathe(name, profile_rz, segments, location, mat, axis="Z"):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        if r <= 1e-5:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            ring = []
            for i in range(segments):
                ang = (i / segments) * math.tau
                ring.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z)))
            rings.append(ring)

    for idx in range(len(rings) - 1):
        r0 = rings[idx]
        r1 = rings[idx + 1]
        if len(r0) == 1 and len(r1) > 1:
            c = r0[0]
            for i in range(segments):
                bm.faces.new((c, r1[(i + 1) % segments], r1[i]))
        elif len(r0) > 1 and len(r1) == 1:
            c = r1[0]
            for i in range(segments):
                bm.faces.new((r0[i], r0[(i + 1) % segments], c))
        elif len(r0) > 1 and len(r1) > 1:
            for i in range(segments):
                j = (i + 1) % segments
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj.location = Vector(location)
    if axis == "Y":
        obj.rotation_euler = (math.radians(-90), 0.0, 0.0)
    elif axis == "X":
        obj.rotation_euler = (0.0, math.radians(90), 0.0)
    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def add_extruded_strip(name, pts_2d, thickness, z_bottom, z_top, mat, bevel=0.06):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    n = len(pts_2d)
    half_t = thickness * 0.5
    left_pts = []
    right_pts = []

    for i in range(n):
        p = Vector((pts_2d[i]["x"], pts_2d[i]["y"]))
        if i == 0:
            tangent = Vector((pts_2d[1]["x"] - pts_2d[0]["x"], pts_2d[1]["y"] - pts_2d[0]["y"])).normalized()
        elif i == n - 1:
            tangent = Vector((pts_2d[n - 1]["x"] - pts_2d[n - 2]["x"], pts_2d[n - 1]["y"] - pts_2d[n - 2]["y"])).normalized()
        else:
            t1 = Vector((pts_2d[i]["x"] - pts_2d[i - 1]["x"], pts_2d[i]["y"] - pts_2d[i - 1]["y"])).normalized()
            t2 = Vector((pts_2d[i + 1]["x"] - pts_2d[i]["x"], pts_2d[i + 1]["y"] - pts_2d[i]["y"])).normalized()
            tangent = t1 + t2
            tangent = t1 if tangent.length < 1e-4 else tangent.normalized()
        normal = Vector((-tangent.y, tangent.x))
        left_pts.append(p + normal * half_t)
        right_pts.append(p - normal * half_t)

    bm = bmesh.new()
    lb = [bm.verts.new((pt.x, pt.y, z_bottom)) for pt in left_pts]
    rb = [bm.verts.new((pt.x, pt.y, z_bottom)) for pt in right_pts]
    lt = [bm.verts.new((pt.x, pt.y, z_top)) for pt in left_pts]
    rt = [bm.verts.new((pt.x, pt.y, z_top)) for pt in right_pts]

    for i in range(n - 1):
        bm.faces.new((lt[i], lt[i + 1], rt[i + 1], rt[i]))
        bm.faces.new((rb[i], rb[i + 1], lb[i + 1], lb[i]))
        bm.faces.new((lb[i], lb[i + 1], lt[i + 1], lt[i]))
        bm.faces.new((rt[i], rt[i + 1], rb[i + 1], rb[i]))

    bm.faces.new((lb[0], lt[0], rt[0], rb[0]))
    bm.faces.new((rb[-1], rt[-1], lt[-1], lb[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=3,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def add_u_handle(name, width, depth, tube_r, center_xyz, mat):
    curve_data = bpy.data.curves.new(f"{name}_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = tube_r
    curve_data.bevel_resolution = 10
    spline = curve_data.splines.new("POLY")

    hw = width * 0.5
    r = min(depth * 0.72, 1.9)
    pts = [(-hw, 0.0, 0.0), (-hw, -(depth - r), 0.0)]
    for i in range(1, 13):
        a = math.pi + (i / 12) * (math.pi * 0.5)
        pts.append((-(hw - r) + math.cos(a) * r, -(depth - r) + math.sin(a) * r, 0.0))
    for i in range(0, 13):
        a = -math.pi * 0.5 + (i / 12) * (math.pi * 0.5)
        pts.append(((hw - r) + math.cos(a) * r, -(depth - r) + math.sin(a) * r, 0.0))
    pts.append((hw, 0.0, 0.0))

    spline.points.add(len(pts) - 1)
    for idx, (px, py, pz) in enumerate(pts):
        spline.points[idx].co = (px, py, pz, 1.0)

    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = Vector(center_xyz)
    obj.data.materials.append(mat)
    return obj


def add_hex_bolt(name, x, y, z, radius, mat, axis="Z", extra_rot_x=0.0):
    profile = [
        (0.0, 0.0),
        (radius * 1.15, 0.0),
        (radius * 1.15, 0.06),
        (radius * 0.96, 0.14),
        (radius * 0.62, 0.21),
        (radius * 0.34, 0.21),
        (radius * 0.28, 0.08),
        (0.0, 0.08),
    ]
    obj = add_lathe(name, profile, 24, (x, y, z), mat, axis=axis)
    if axis == "Y":
        obj.rotation_euler = (math.radians(90) + extra_rot_x, 0.0, 0.0)
    return obj


def bake_cycles_ao_for_cabinet(ao_filepath, resolution=2048):
    """
    Unwraps all opaque static cabinet meshes into a shared non-overlapping UVMap_AO (channel 1)
    and bakes genuine Cycles Raytraced Ambient Occlusion into cabinet_ao.png!
    """
    # Convert any curve objects (like FrontCenterHandle) to mesh first
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.context.scene.objects):
        if obj.type == "CURVE":
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.convert(target="MESH")
            apply_box_uv0(obj)
            obj.select_set(False)

    # Skip emissive spout/feeder/neon LEDs & translucent glasses during opaque AO bake
    skip_prefixes = (
        "HopperFrontGlass",
        "HopperLeftGlass",
        "HopperRightGlass",
        "LaunchExitGate",
        "LEDTube",
        "StatusJewel",
        "CanopyUnderLamp",
        "PayoutSpoutLED",
        "FeederIntakeLED",
        "Neon",
    )
    ao_targets = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH" and not o.name.startswith(skip_prefixes)
    ]

    # Apply transforms so UV island scaling & Cycles ray distances are 1:1 world-accurate
    bpy.ops.object.select_all(action="DESELECT")
    for obj in ao_targets:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = ao_targets[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # Add second UV layer UVMap_AO to every target mesh
    for obj in ao_targets:
        mesh = obj.data
        if not mesh.uv_layers:
            apply_box_uv0(obj)
        ao_uv = mesh.uv_layers.new(name="UVMap_AO")
        mesh.uv_layers.active = ao_uv
        ao_uv.active_render = True

    # Multi-object Edit Mode Smart UV Project -> single unified non-overlapping 2048x2048 AO atlas!
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.008, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Configure Blender Cycles CPU AO bake
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.world = bpy.data.worlds.new("AOWorld")
    scene.world.light_settings.distance = 8.5 if hasattr(scene.world, "light_settings") else None

    ao_img = bpy.data.images.new("CabinetAO", width=resolution, height=resolution, alpha=False)
    ao_img.colorspace_settings.name = "Non-Color"

    # Temporarily attach an active Image Texture node pointing to ao_img on every used material
    temp_nodes = []
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        nodes = mat.node_tree.nodes
        img_node = nodes.new("ShaderNodeTexImage")
        img_node.image = ao_img
        img_node.select = True
        nodes.active = img_node
        temp_nodes.append((nodes, img_node))

    print(f"[Blender Cycles] Baking {resolution}x{resolution} Raytraced AO across {len(ao_targets)} CNC meshes...")
    bpy.ops.object.bake(
        type="AO",
        use_clear=True,
        margin=8,
        margin_type="EXTEND",
    )

    ao_img.filepath_raw = ao_filepath
    ao_img.file_format = "PNG"
    ao_img.save()
    print(f"[Blender Cycles] Saved AO map: {ao_filepath} ({os.path.getsize(ao_filepath) / 1024:.1f} KB)")

    # Clean up temporary bake nodes and restore UVMap (channel 0) as primary UV before glTF export
    for nodes, img_node in temp_nodes:
        nodes.remove(img_node)
    for obj in ao_targets:
        obj.data.uv_layers.active_index = 0
        obj.data.uv_layers[0].active_render = True


def export_all_to_glb(filepath):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    print(f"[Blender] Exported {filepath} ({os.path.getsize(filepath) / 1024:.1f} KB)")


# ---------------------------------------------------------------------------
# 1. Build High-Precision Scheme-D2 Wide-Body CNC Cabinet (cabinet.glb + cabinet_ao.png)
# ---------------------------------------------------------------------------

def build_cabinet():
    clear_scene()

    mat_warm_white = make_pbr_mat(
        "CNCWarmWhiteAlum",
        base_color=(0.74, 0.71, 0.65, 1.0),
        metallic=0.05,
        roughness=0.40,
        coat_weight=0.14,
        coat_roughness=0.26,
    )
    mat_inner_cream = make_pbr_mat(
        "InnerBayWarmCream",
        base_color=(0.62, 0.58, 0.51, 1.0),
        metallic=0.04,
        roughness=0.50,
    )
    mat_burnt_orange = make_pbr_mat(
        "AnodizedBurntOrange",
        base_color=(0.62, 0.19, 0.05, 1.0),
        metallic=0.74,
        roughness=0.23,
        coat_weight=0.45,
        coat_roughness=0.14,
    )
    mat_obsidian = make_pbr_mat(
        "AnodizedObsidianBlack",
        base_color=(0.055, 0.058, 0.064, 1.0),
        metallic=0.35,
        roughness=0.32,
    )
    mat_brushed_alum = make_pbr_mat(
        "BrushedMachinedAlum",
        base_color=(0.78, 0.80, 0.83, 1.0),
        metallic=0.90,
        roughness=0.22,
    )
    mat_satin_silver = make_pbr_mat(
        "SatinSlotAluminum",
        base_color=(0.70, 0.72, 0.75, 1.0),
        metallic=0.80,
        roughness=0.26,
    )
    mat_chrome = make_pbr_mat(
        "PolishedChrome",
        base_color=(0.95, 0.96, 0.98, 1.0),
        metallic=0.99,
        roughness=0.06,
    )
    mat_brass = make_pbr_mat(
        "MachinedBrass",
        base_color=(0.92, 0.74, 0.35, 1.0),
        metallic=0.94,
        roughness=0.15,
    )
    mat_hopper_amber = make_pbr_mat(
        "TranslucentYellowHopper",
        base_color=(0.98, 0.74, 0.06, 1.0),
        metallic=0.0,
        roughness=0.10,
        coat_weight=0.92,
        coat_roughness=0.05,
        alpha=0.42,
        ior=1.49,
    )
    mat_hopper_cavity = make_pbr_mat(
        "HopperAmberCavity",
        base_color=(0.45, 0.30, 0.05, 1.0),
        metallic=0.18,
        roughness=0.46,
    )
    mat_spout_led = make_pbr_mat(
        "PayoutSpoutLEDMat",
        base_color=(1.0, 0.85, 0.45, 1.0),
        roughness=0.14,
        emission_color=(1.0, 0.72, 0.16, 1.0),
        emission_strength=0.45,
    )
    mat_feeder_led = make_pbr_mat(
        "FeederIntakeLEDMat",
        base_color=(0.70, 0.95, 1.0, 1.0),
        roughness=0.14,
        emission_color=(1.0, 0.76, 0.24, 1.0),
        emission_strength=0.75,
    )
    mat_clear_guide = make_pbr_mat(
        "ClearAcrylicGuide",
        base_color=(0.94, 0.97, 1.0, 1.0),
        metallic=0.0,
        roughness=0.08,
        coat_weight=0.95,
        coat_roughness=0.04,
        alpha=0.28,
        ior=1.49,
    )
    mat_tray_liner = make_pbr_mat(
        "PayoutTrayLiner",
        base_color=(0.10, 0.11, 0.13, 1.0),
        metallic=0.24,
        roughness=0.56,
    )
    mat_gunmetal_slope = make_pbr_mat(
        "BrushedFeederSlope",
        base_color=(0.62, 0.64, 0.68, 1.0),
        metallic=0.58,
        roughness=0.30,
    )
    mat_dark_collar = make_pbr_mat(
        "DarkChromeCollar",
        base_color=(0.16, 0.18, 0.21, 1.0),
        metallic=0.88,
        roughness=0.22,
    )
    mat_neon_tube = make_pbr_mat(
        "PerimeterNeonTube",
        base_color=(1.0, 0.96, 0.90, 1.0),
        roughness=0.14,
        emission_color=(1.0, 0.78, 0.36, 1.0),
        emission_strength=1.8,
    )
    mat_led_l = make_pbr_mat("SideLEDTubeLeft", base_color=(1.0, 0.96, 0.88, 1.0), roughness=0.16, emission_color=(1.0, 0.88, 0.68, 1.0), emission_strength=1.5)
    mat_led_r = make_pbr_mat("SideLEDTubeRight", base_color=(1.0, 0.96, 0.88, 1.0), roughness=0.16, emission_color=(1.0, 0.88, 0.68, 1.0), emission_strength=1.5)
    mat_canopy_lamp = make_pbr_mat("CanopyOverheadLamp", base_color=(1.0, 0.97, 0.90, 1.0), roughness=0.15, emission_color=(1.0, 0.91, 0.74, 1.0), emission_strength=2.2)
    mat_led_green = make_pbr_mat("IndicatorGreen", base_color=(0.2, 0.95, 0.45, 1.0), roughness=0.12, emission_color=(0.25, 1.0, 0.5, 1.0), emission_strength=3.2)
    mat_led_amber = make_pbr_mat("IndicatorAmber", base_color=(1.0, 0.72, 0.14, 1.0), roughness=0.12, emission_color=(1.0, 0.76, 0.2, 1.0), emission_strength=3.0)
    mat_led_red = make_pbr_mat("IndicatorRed", base_color=(1.0, 0.24, 0.16, 1.0), roughness=0.12, emission_color=(1.0, 0.26, 0.18, 1.0), emission_strength=3.2)
    mat_gate_amber = make_pbr_mat("AmberExitFlap", base_color=(1.0, 0.64, 0.15, 1.0), roughness=0.18, alpha=0.45)

    left_x = LAYOUT["leftWallX"]        # -20.0 (V3 Slim Tall Upright)
    right_x = LAYOUT["rightOuterWallX"] # +20.0
    bottom_y = LAYOUT["bottomY"]        # -28.0
    top_y = LAYOUT["topApexY"]          # +28.0
    board_w = right_x - left_x          # 40.0
    board_h = top_y - bottom_y          # 56.0

    apron_h = 8.4
    apron_front_y = bottom_y - apron_h  # -36.4
    apron_cy = bottom_y - apron_h * 0.5 # -32.2

    # 1. Playfield Sub-Base & Solid Pedestal
    add_box("PlayfieldSubFloor", (board_w + 5.2, board_h + 11.4, 3.6), (0.0, 2.0, -1.85), mat_obsidian, bevel=0.18)
    add_box("CabinetUnderBody", (board_w + 4.8, board_h + apron_h + 9.0, 12.0), (0.0, -1.0, -9.6), mat_obsidian, bevel=0.25)

    # 2. V3 Tall Slim Upright CNC Warm-White Side Cheeks (sweeping UP into the 18.2cm upright scoreboard tower!)
    cheek_profile = [
        (apron_front_y - 0.3, -3.8),
        (apron_front_y - 0.3, 3.25),
        (bottom_y - 0.2, 3.45),
        (top_y + 0.5, 5.85),
        (top_y + 5.2, 23.45),
        (top_y + 11.2, 23.45),
        (top_y + 11.2, -3.8),
    ]
    add_sloped_cheek("SideCheekLeft", left_x - 1.35, 2.7, cheek_profile, mat_warm_white, bevel=0.28)
    add_sloped_cheek("SideCheekRight", right_x + 1.35, 2.7, cheek_profile, mat_warm_white, bevel=0.28)

    inner_wall_profile = [
        (bottom_y, 0.0),
        (bottom_y, 3.2),
        (top_y + 0.5, 5.65),
        (top_y + 0.5, 0.0),
    ]
    add_sloped_cheek("InnerBayWallLeft", left_x - 0.14, 0.28, inner_wall_profile, mat_inner_cream, bevel=0.04)
    add_sloped_cheek("InnerBayWallRight", right_x + 0.14, 0.28, inner_wall_profile, mat_inner_cream, bevel=0.04)

    for side, sx in [("Left", left_x + 0.05), ("Right", right_x - 0.05)]:
        rail_prof = [(bottom_y, 2.85), (bottom_y, 3.25), (top_y + 0.5, 5.55), (top_y + 0.5, 5.15)]
        add_sloped_cheek(f"GlassTrimRail_{side}", sx, 0.26, rail_prof, mat_obsidian, bevel=0.03)

    for side, sx, led_mat in [("Left", left_x + 0.16, mat_led_l), ("Right", right_x - 0.16, mat_led_r)]:
        add_box(f"LEDTube{side}", (0.22, board_h - 3.6, 0.34), (sx, 0.0, 2.45), led_mat, bevel=0.05)

    # 3. V3 Flush Tall Upright Scoreboard Tower (18.2cm tall, +15° ergonomic backward lean!)
    tower_dy = 4.7
    tower_dz = 17.6
    tilt_rad = -math.atan2(tower_dy, tower_dz)  # ~ -14.95 deg around X
    face_h = math.hypot(tower_dy, tower_dz)     # ~ 18.22 cm
    canopy_center_y = top_y + 2.95              # +30.95
    canopy_center_z = 14.40

    # Solid CNC white crown roof + rear tower chassis + lower canopy shelf
    add_box("TopCanopyRoof", (board_w + 5.4, 6.8, 2.2), (0.0, top_y + 8.0, 23.85), mat_warm_white, bevel=0.30)
    add_box("TopCanopyBackWall", (board_w + 0.4, 6.4, 24.0), (0.0, top_y + 8.0, 11.40), mat_obsidian, bevel=0.18)
    add_box("TopCanopyLowerShelf", (board_w + 0.4, 2.8, 1.05), (0.0, top_y + 1.2, 5.15), mat_warm_white, bevel=0.14)
    add_box("CanopyUnderLamp", (board_w * 0.62, 1.1, 0.24), (0.0, top_y + 0.8, 4.55), mat_canopy_lamp, bevel=0.05)

    def place_on_headboard(obj, local_x, local_depth, local_z):
        c, s = math.cos(tilt_rad), math.sin(tilt_rad)
        wy = canopy_center_y + local_depth * c - local_z * s
        wz = canopy_center_z + local_depth * s + local_z * c
        obj.location = Vector((local_x, wy, wz))
        obj.rotation_euler.x += tilt_rad

    fp = add_box("TopFaceplate", (board_w + 0.2, 1.1, face_h + 0.4), (0, 0, 0), mat_obsidian, bevel=0.08)
    place_on_headboard(fp, 0.0, 0.62, 0.0)

    t_top = add_box("CanopyTrimTop", (board_w, 0.45, 0.28), (0, 0, 0), mat_brushed_alum, bevel=0.05)
    place_on_headboard(t_top, 0.0, 0.02, face_h * 0.5 - 0.12)
    t_bot = add_box("CanopyTrimBot", (board_w, 0.45, 0.28), (0, 0, 0), mat_brushed_alum, bevel=0.05)
    place_on_headboard(t_bot, 0.0, 0.02, -(face_h * 0.5 - 0.12))

    for idx, (sx, sz) in enumerate([
        (-(board_w * 0.5 - 0.85), face_h * 0.5 - 0.85),
        (-(board_w * 0.5 - 0.85), -(face_h * 0.5 - 0.85)),
        ((board_w * 0.5 - 0.85), face_h * 0.5 - 0.85),
        ((board_w * 0.5 - 0.85), -(face_h * 0.5 - 0.85)),
    ]):
        scr = add_hex_bolt(f"HeadboardScrew_{idx}", 0, 0, 0, 0.22, mat_chrome, axis="Y")
        place_on_headboard(scr, sx, -0.02, sz)

    # 4. Curved Brushed-Aluminum Outer Arch & Launch Lane + Playfield Relief Accents
    arch_pts = LAYOUT["outerBoundary"][1:-2]
    add_extruded_strip("OuterArchRail", arch_pts, 0.58, 0.0, 2.15, mat_brushed_alum, bevel=0.08)
    add_extruded_strip("InnerLaneWall", LAYOUT["innerLaneWall"], 0.48, 0.0, 2.00, mat_brushed_alum, bevel=0.07)

    gate = LAYOUT["exitGateSegment"]
    add_extruded_strip("LaunchExitGate", [gate["a"], gate["b"]], 0.14, 0.1, 1.45, mat_gate_amber, bevel=0.02)

    for sign, label in [(-1, "L"), (1, "R")]:
        accent = add_box(f"PlayfieldMetalAccent_{label}", (6.8, 1.15, 0.16), (sign * 9.5 - 1.1, -4.5, 0.08), mat_brushed_alum, bevel=0.04)
        accent.rotation_euler = (0.0, 0.0, math.radians(sign * 26))

    # 5. Satin Brushed-Silver 11 Bottom Channels + 10 High-Precision Aluminum Dividers
    play_right = LAYOUT["playfieldRightX"]
    slot_deck_w = play_right - left_x
    slot_deck_h = LAYOUT["slots"][0]["yTop"] - bottom_y
    add_box("SlotSilverDeckFloor", (slot_deck_w, slot_deck_h, 0.18), ((left_x + play_right) * 0.5, bottom_y + slot_deck_h * 0.5, 0.09), mat_satin_silver, bevel=0.03)

    for div in LAYOUT["dividers"]:
        blade_len = div["yTop"] - div["yBottom"]
        cy = (div["yTop"] + div["yBottom"]) * 0.5
        add_box(f"DividerBlade_{div['index']}", (div["thickness"], blade_len, 2.15), (div["x"], cy, 1.08), mat_brushed_alum, bevel=0.06, segments=4)
        r = div["capRadius"]
        cap_profile = [
            (0.0, 0.0), (r * 1.25, 0.0), (r * 1.25, 0.16), (r * 0.96, 0.26),
            (r * 0.96, 2.05), (r * 1.16, 2.16), (r * 0.85, 2.32), (0.0, 2.36),
        ]
        add_lathe(f"DividerCap_{div['index']}", cap_profile, 28, (div["x"], div["yTop"], 0.0), mat_brass)

    add_box("SlotThresholdBar", (slot_deck_w + 0.7, 0.82, 1.98), ((left_x + play_right) * 0.5, bottom_y - 0.15, 0.98), mat_brushed_alum, bevel=0.08)

    # 6. V3 Compact 40cm Brushed-Copper Front Control Deck with TRUE CARVED Sloped Feeder Pocket!
    hop_x0, hop_x1 = -19.5, -10.1
    hop_cx = (hop_x0 + hop_x1) * 0.5  # -14.8
    hop_w = hop_x1 - hop_x0           # 9.4
    hop_y0, hop_y1 = apron_front_y + 0.35, bottom_y - 1.05  # -36.05 .. -29.05
    hop_cy = (hop_y0 + hop_y1) * 0.5  # -32.55
    hop_d = hop_y1 - hop_y0           # 7.0

    feeder_cy = apron_cy + 0.15       # -32.05
    bx0, bx1 = -8.6, -0.4             # Sloped basin X bounds (w = 8.2, cx = -4.5)
    by0, by1 = feeder_cy - 2.1, feeder_cy + 2.1  # -34.15 .. -29.95
    basin_w = bx1 - bx0
    basin_d = by1 - by0
    basin_cx = (bx0 + bx1) * 0.5

    add_box("FrontConsoleUnderSlab", (board_w + 5.2, apron_h + 0.3, 3.75), (0.0, apron_cy, -1.52), mat_burnt_orange, bevel=0.32, segments=4)
    add_box("FrontConsoleLeftBlock", (3.1, apron_h + 0.3, 2.95), (left_x - 1.05, apron_cy, 1.82), mat_burnt_orange, bevel=0.40, segments=5)
    add_box("FrontConsoleHopperRear", (hop_w + 0.4, 1.1, 2.95), (hop_cx, bottom_y - 0.50, 1.82), mat_burnt_orange, bevel=0.18, segments=3)

    # ONE SEAMLESS unified burnt-orange FrontConsoleMainDeck with a real punched rectangular pocket!
    deck_y0 = apron_cy - (apron_h + 0.3) * 0.5
    deck_y1 = apron_cy + (apron_h + 0.3) * 0.5
    add_box_with_rect_hole(
        "FrontConsoleMainDeck",
        hop_x1, right_x + 2.6, deck_y0, deck_y1,
        bx0, bx1, by0, by1,
        0.34, 3.30,
        mat_burnt_orange,
        bevel=0.40,
        segments=5,
    )

    # ONE SEAMLESS unified brushed-titanium FeederModulePlate with a real punched rectangular pocket!
    plate_x0, plate_x1 = -9.4, 7.8
    plate_y0, plate_y1 = feeder_cy - 2.95, feeder_cy + 2.95
    add_box_with_rect_hole(
        "FeederModulePlate",
        plate_x0, plate_x1, plate_y0, plate_y1,
        bx0, bx1, by0, by1,
        3.15, 3.53,
        mat_satin_silver,
        bevel=0.09,
        segments=3,
    )

    for idx, (sx, sy) in enumerate([
        (plate_x0 + 0.45, plate_y1 - 0.45), (plate_x0 + 0.45, plate_y0 + 0.45),
        (plate_x1 - 0.45, plate_y1 - 0.45), (plate_x1 - 0.45, plate_y0 + 0.45),
    ]):
        add_hex_bolt(f"FeederPlateScrew_{idx}", sx, sy, 3.53, 0.20, mat_chrome)

    # Satin-anodized inner pocket liner walls cleanly meeting the sloped basin edges
    add_box("FeederCavityWallL", (0.18, basin_d, 1.28), (bx0 + 0.06, feeder_cy, 2.92), mat_dark_collar, bevel=0.02)
    add_box("FeederCavityWallR", (0.18, basin_d, 1.28), (bx1 - 0.06, feeder_cy, 2.92), mat_dark_collar, bevel=0.02)
    add_box("FeederCavityWallB", (basin_w, 0.18, 1.28), (basin_cx, by1 - 0.06, 2.92), mat_dark_collar, bevel=0.02)
    add_box("FeederCavityWallF", (basin_w, 0.18, 1.28), (basin_cx, by0 + 0.06, 2.92), mat_dark_collar, bevel=0.02)

    # Smooth sculptural satin-aluminum sloped feeder basin
    hx, hy = -1.75, feeder_cy
    hole_r = 0.98

    def basin_z(px, py):
        dx = px - hx
        dy = py - hy
        sx = math.sqrt(dx * dx + 0.45) - math.sqrt(0.45)
        sy = math.sqrt(dy * dy + 0.35) - math.sqrt(0.35)
        return 2.40 + sx * 0.125 + sy * 0.155

    nx, ny = 36, 18
    basin_mesh = bpy.data.meshes.new("FeederBasinFloor_Mesh")
    basin_obj = bpy.data.objects.new("FeederBasinFloor", basin_mesh)
    bpy.context.scene.collection.objects.link(basin_obj)
    bm = bmesh.new()
    grid_v = []
    for iy in range(ny + 1):
        row = []
        py = by0 + (by1 - by0) * (iy / ny)
        for ix in range(nx + 1):
            px = bx0 + (bx1 - bx0) * (ix / nx)
            pz = basin_z(px, py)
            row.append(bm.verts.new((px, py, pz)))
        grid_v.append(row)
    for iy in range(ny):
        for ix in range(nx):
            v00 = grid_v[iy][ix]
            v10 = grid_v[iy][ix + 1]
            v11 = grid_v[iy + 1][ix + 1]
            v01 = grid_v[iy + 1][ix]
            fcx = (v00.co.x + v10.co.x + v11.co.x + v01.co.x) * 0.25
            fcy = (v00.co.y + v10.co.y + v11.co.y + v01.co.y) * 0.25
            if math.hypot(fcx - hx, fcy - hy) >= hole_r * 0.94:
                bm.faces.new((v00, v10, v11, v01))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(basin_mesh)
    bm.free()
    basin_obj.data.materials.append(mat_gunmetal_slope)
    set_smooth(basin_obj)
    apply_box_uv0(basin_obj)

    hole_collar_prof = [
        (hole_r * 0.94, 1.35), (hole_r * 1.56, 1.35),
        (hole_r * 1.56, 2.56), (hole_r * 1.34, 2.66),
        (hole_r * 1.06, 2.62), (hole_r * 0.94, 2.46),
        (hole_r * 0.94, 1.35),
    ]
    add_lathe("FeederHoleCollar", hole_collar_prof, 56, (hx, hy, 0.0), mat_dark_collar)

    hole_well_prof = [
        (0.0, 1.25), (hole_r * 0.94, 1.25), (hole_r * 0.94, 2.44),
        (hole_r * 0.88, 2.44), (hole_r * 0.88, 1.32), (0.0, 1.32),
    ]
    add_lathe("FeederHoleWell", hole_well_prof, 48, (hx, hy, 0.0), mat_obsidian)

    led_ring_prof = [
        (hole_r * 0.92, 2.44), (hole_r * 1.09, 2.44),
        (hole_r * 1.09, 2.64), (hole_r * 0.92, 2.64),
    ]
    add_lathe("FeederIntakeLED", led_ring_prof, 56, (hx, hy, 0.0), mat_feeder_led)

    # --- LEFT PLAYER STOCK BASKET (open amber-yellow tray — strictly player's own balls!) ---
    add_box("HopperInnerFloor", (hop_w - 0.3, hop_d - 0.2, 0.25), (hop_cx, hop_cy, 0.50), mat_hopper_cavity, bevel=0.04)
    add_box("HopperInnerBack", (hop_w - 0.3, 0.24, 2.65), (hop_cx, hop_y1 - 0.14, 1.85), mat_hopper_cavity, bevel=0.04)
    add_box("HopperRimTop", (hop_w + 0.55, 0.38, 0.36), (hop_cx, hop_y1 + 0.04, 3.34), mat_brushed_alum, bevel=0.06)
    add_box("HopperRimLeft", (0.38, hop_d + 0.55, 0.36), (hop_x0 - 0.04, hop_cy, 3.34), mat_brushed_alum, bevel=0.06)
    add_box("HopperRimRight", (0.38, hop_d + 0.55, 0.36), (hop_x1 + 0.04, hop_cy, 3.34), mat_brushed_alum, bevel=0.06)

    add_box("HopperFrontGlass", (hop_w, 0.34, 2.55), (hop_cx, hop_y0 - 0.05, 1.72), mat_hopper_amber, bevel=0.08)
    add_box("HopperLeftGlass", (0.28, hop_d, 2.45), (hop_x0 + 0.14, hop_cy, 1.72), mat_hopper_amber, bevel=0.05)
    add_box("HopperRightGlass", (0.28, hop_d, 2.45), (hop_x1 - 0.14, hop_cy, 1.72), mat_hopper_amber, bevel=0.05)

    # --- SEPARATE LOWER PROTRUDING PAYOUT CATCH BASIN (ONE Seamless Molded Rounded-Corner Dish!) ---
    tray_cx = 0.0
    tray_w = 17.6
    tray_d = 7.0
    tray_front_y = apron_front_y - tray_d   # -43.4
    tray_cy = apron_front_y - tray_d * 0.5  # -39.9
    tray_floor_z = -2.45

    add_box("LowerSpoutFrame", (8.6, 1.15, 2.40), (tray_cx, apron_front_y - 0.30, 0.44), mat_brushed_alum, bevel=0.22, segments=5)
    add_box("LowerSpoutMouth", (7.2, 1.25, 1.50), (tray_cx, apron_front_y - 0.44, 0.34), mat_obsidian, bevel=0.08)
    add_box("PayoutSpoutLED", (6.8, 0.28, 0.22), (tray_cx, apron_front_y - 0.96, 1.20), mat_spout_led, bevel=0.05)

    add_rounded_tray_dish(
        "PayoutTrayDish",
        tray_w,
        tray_d,
        2.35,
        corner_r=1.75,
        wall_t=0.68,
        floor_t=0.58,
        center_xyz=(tray_cx, tray_cy, tray_floor_z),
        mat_outer=mat_warm_white,
        mat_inner=mat_tray_liner,
    )

    # 7. SEAMLESS FULL-HEIGHT 16-SEGMENT WRAP-AROUND DYNAMIC PERIMETER NEON TUBES!
    # Runs from front console -> up the 56cm tall playfield -> bends UP along the 18.2cm upright tower -> across the crown!
    pf_y0, pf_z0 = bottom_y - 0.2, 3.62
    pf_y1, pf_z1 = top_y + 0.5, 6.02
    tw_y0, tw_z0 = top_y + 0.5, 6.02
    tw_y1, tw_z1 = top_y + 5.2, 23.62
    for side_label, nx_ridge in [("Left", left_x - 1.35), ("Right", right_x + 1.35)]:
        add_box(f"NeonChannel{side_label}_0", (0.72, apron_h + 0.1, 0.24), (nx_ridge, apron_cy, 3.38), mat_obsidian, bevel=0.04)
        add_box(f"Neon{side_label}_0", (0.48, apron_h - 0.1, 0.32), (nx_ridge, apron_cy, 3.50), mat_neon_tube, bevel=0.10)

        # 3 segments along the tall 56cm playfield cheek
        for seg_i in range(3):
            tm = (seg_i + 0.5) / 3.0
            seg_dy = (pf_y1 - pf_y0) / 3.0
            seg_dz = (pf_z1 - pf_z0) / 3.0
            seg_len = math.hypot(seg_dy, seg_dz) + 0.08
            sy = pf_y0 + (pf_y1 - pf_y0) * tm
            sz = pf_z0 + (pf_z1 - pf_z0) * tm
            pitch = math.atan2(seg_dz, seg_dy)

            ch = add_box(f"NeonChannel{side_label}_{seg_i + 1}", (0.72, seg_len + 0.12, 0.24), (nx_ridge, sy, sz - 0.08), mat_obsidian, bevel=0.04)
            ch.rotation_euler = (pitch, 0.0, 0.0)
            tube = add_box(f"Neon{side_label}_{seg_i + 1}", (0.48, seg_len, 0.34), (nx_ridge, sy, sz + 0.05), mat_neon_tube, bevel=0.10)
            tube.rotation_euler = (pitch, 0.0, 0.0)

        # 2 tall upright tower cheek neon segments climbing to the top crown!
        for seg_i in range(2):
            tm = (seg_i + 0.5) / 2.0
            seg_dy = (tw_y1 - tw_y0) / 2.0
            seg_dz = (tw_z1 - tw_z0) / 2.0
            seg_len = math.hypot(seg_dy, seg_dz) + 0.08
            sy = tw_y0 + (tw_y1 - tw_y0) * tm
            sz = tw_z0 + (tw_z1 - tw_z0) * tm
            pitch = math.atan2(seg_dz, seg_dy)

            ch = add_box(f"NeonChannel{side_label}_{seg_i + 4}", (0.72, seg_len + 0.12, 0.24), (nx_ridge, sy + 0.06, sz), mat_obsidian, bevel=0.04)
            ch.rotation_euler = (pitch, 0.0, 0.0)
            tube = add_box(f"Neon{side_label}_{seg_i + 4}", (0.50, seg_len, 0.36), (nx_ridge, sy - 0.06, sz), mat_neon_tube, bevel=0.10)
            tube.rotation_euler = (pitch, 0.0, 0.0)

    # Top Upright Tower Crown horizontal neon bar cleanly joining Left & Right vertical towers!
    add_box("NeonChannelCrown", (board_w + 3.4, 0.72, 0.24), (0.0, top_y + 5.2, 24.88), mat_obsidian, bevel=0.04)
    add_box("NeonTopCrown", (board_w + 3.1, 0.48, 0.36), (0.0, top_y + 5.2, 25.00), mat_neon_tube, bevel=0.10)

    # Front burnt-orange console lower neon accent bars flanking the payout spout
    add_box("NeonFrontLeft", (11.4, 0.38, 0.38), (-14.8, apron_front_y - 0.16, -0.35), mat_neon_tube, bevel=0.10)
    add_box("NeonFrontRight", (11.4, 0.38, 0.38), (14.8, apron_front_y - 0.16, -0.35), mat_neon_tube, bevel=0.10)

    # Lower protruding rounded payout basin front accent neon strip
    add_box("NeonTrayGlow", (tray_w - 3.4, 0.36, 0.34), (tray_cx, tray_front_y - 0.06, tray_floor_z + 0.28), mat_neon_tube, bevel=0.10)

    # Bake real Cycles 2048x2048 Raytraced AO onto UVMap_AO (TEXCOORD_1)!
    bake_cycles_ao_for_cabinet(os.path.join(TEXTURES_DIR, "cabinet_ao.png"), resolution=2048)

    export_all_to_glb(os.path.join(MODELS_DIR, "cabinet.glb"))


# ---------------------------------------------------------------------------
# 2. Build High-Subdivision CNC Steel Pin Unit (pin_unit.glb)
# ---------------------------------------------------------------------------

def build_pin_unit():
    clear_scene()
    mat_shaft = make_pbr_mat("PinShaftStainless", base_color=(0.86, 0.88, 0.92, 1.0), metallic=0.96, roughness=0.12)
    mat_head = make_pbr_mat("PinHeadPolished", base_color=(0.98, 0.98, 1.0, 1.0), metallic=0.96, roughness=0.06)

    h = CFG["pinHeight3D"]
    r = CFG["pinRadius"]

    shaft_profile = [
        (0.0, 0.0), (r * 1.80, 0.0), (r * 1.80, 0.10), (r * 1.30, 0.18),
        (r * 1.02, 0.26), (r * 0.94, h - 0.26), (r * 0.86, h - 0.16), (0.0, h - 0.16),
    ]
    add_lathe("PinShaft", shaft_profile, 24, (0.0, 0.0, 0.0), mat_shaft)

    head_profile = [
        (0.0, h - 0.22), (r * 1.12, h - 0.18), (r * 1.54, h - 0.06), (r * 1.50, h + 0.08),
        (r * 1.06, h + 0.18), (r * 0.52, h + 0.24), (0.0, h + 0.26),
    ]
    add_lathe("PinHead", head_profile, 24, (0.0, 0.0, 0.0), mat_head)

    export_all_to_glb(os.path.join(MODELS_DIR, "pin_unit.glb"))


# ---------------------------------------------------------------------------
# 3. Build Machined Physically-Knurled Chrome Spring Plunger (plunger.glb)
# ---------------------------------------------------------------------------

def build_knurled_knob(name, z_start, z_end, r_outer, r_groove, flutes, mat):
    """Builds a true physical CNC knurled cylindrical aluminum grip knob with crisp grip ridges!"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    segs = flutes * 2
    bm = bmesh.new()
    # Profile rings along Z (before rotating to -Y):
    ring_specs = [
        (0.0, z_start - 0.5, False),
        (1.18, z_start - 0.5, False),
        (1.24, z_start - 0.18, False),
        (0.88, z_start + 0.12, False),
        (0.88, z_start + 0.55, False),
        (r_groove, z_start + 0.72, False),
        (r_outer, z_start + 0.88, True),
        (r_outer, z_end - 0.24, True),
        (r_groove, z_end - 0.06, False),
        (r_groove * 0.75, z_end + 0.06, False),
        (0.0, z_end + 0.10, False),
    ]

    rings = []
    for r, z, is_knurled in ring_specs:
        if r <= 1e-5:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            ring = []
            for i in range(segs):
                ang = (i / segs) * math.tau
                rad = (r_outer if i % 2 == 0 else r_groove) if is_knurled else r
                ring.append(bm.verts.new((math.cos(ang) * rad, math.sin(ang) * rad, z)))
            rings.append(ring)

    for idx in range(len(rings) - 1):
        r0, r1 = rings[idx], rings[idx + 1]
        if len(r0) == 1 and len(r1) > 1:
            for i in range(segs):
                bm.faces.new((r0[0], r1[(i + 1) % segs], r1[i]))
        elif len(r0) > 1 and len(r1) == 1:
            for i in range(segs):
                bm.faces.new((r0[i], r0[(i + 1) % segs], r1[0]))
        else:
            for i in range(segs):
                j = (i + 1) % segs
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj.data.materials.append(mat)
    set_smooth(obj)
    apply_box_uv0(obj)
    return obj


def build_plunger():
    clear_scene()
    mat_chrome = make_pbr_mat("PlungerChrome", base_color=(0.94, 0.96, 0.99, 1.0), metallic=0.99, roughness=0.06)
    mat_knurled = make_pbr_mat("PlungerKnurledAlum", base_color=(0.82, 0.84, 0.88, 1.0), metallic=0.94, roughness=0.20)
    mat_spring_steel = make_pbr_mat("SpringSteel", base_color=(0.78, 0.81, 0.86, 1.0), metallic=0.97, roughness=0.14)
    mat_rod = make_pbr_mat("RodSteel", base_color=(0.38, 0.41, 0.46, 1.0), metallic=0.94, roughness=0.20)
    mat_rubber = make_pbr_mat("PlungerRubber", base_color=(0.10, 0.10, 0.12, 1.0), roughness=0.72)

    collar_profile_pos = [
        (0.70, 0.0), (1.92, 0.0), (1.92, 0.40), (1.56, 0.60),
        (1.40, 1.40), (1.04, 1.50), (0.70, 1.50),
    ]
    collar = add_lathe("PlungerCollar", collar_profile_pos, 48, (0.0, 0.0, 0.0), mat_chrome, axis="Y")
    collar.rotation_euler = (math.radians(90), 0.0, 0.0)

    # High-resolution 240-sample smooth helical steel spring!
    curve_data = bpy.data.curves.new("SpringCurve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.22
    curve_data.bevel_resolution = 8
    spline = curve_data.splines.new("POLY")

    turns = 7.5
    spring_len = 4.6
    coil_r = 0.96
    samples = 240
    spline.points.add(samples)
    for i in range(samples + 1):
        t = i / samples
        ang = t * turns * math.tau
        y_t = t * 0.4 if t < 0.05 else (0.98 + (t - 0.95) * 0.4 if t > 0.95 else t)
        spline.points[i].co = (math.cos(ang) * coil_r, -y_t * spring_len, math.sin(ang) * coil_r, 1.0)

    spring_obj = bpy.data.objects.new("PlungerSpring", curve_data)
    bpy.context.scene.collection.objects.link(spring_obj)
    spring_obj.data.materials.append(mat_spring_steel)

    rod_parent = bpy.data.objects.new("PlungerRodGroup", None)
    bpy.context.scene.collection.objects.link(rod_parent)

    tip = add_lathe(
        "PlungerTip",
        [(0.0, 0.0), (0.72, 0.0), (0.78, 0.2), (0.78, 0.9), (0.64, 1.05), (0.0, 1.05)],
        32,
        (0.0, 0.0, 0.0),
        mat_rubber,
        axis="Y",
    )
    tip.rotation_euler = (math.radians(90), 0.0, 0.0)
    tip.parent = rod_parent

    shaft = add_lathe(
        "PlungerShaft",
        [(0.0, 1.0), (0.42, 1.0), (0.42, 16.5), (0.0, 16.5)],
        32,
        (0.0, 0.0, 0.0),
        mat_rod,
        axis="Y",
    )
    shaft.rotation_euler = (math.radians(90), 0.0, 0.0)
    shaft.parent = rod_parent

    # Real physically-fluted CNC knurled aluminum pull knob (28 crisp radial grip flutes!)
    knob = build_knurled_knob("PlungerKnob", 16.5, 19.35, 1.78, 1.62, 28, mat_knurled)
    knob.rotation_euler = (math.radians(90), 0.0, 0.0)
    knob.parent = rod_parent

    export_all_to_glb(os.path.join(MODELS_DIR, "plunger.glb"))


# ---------------------------------------------------------------------------
# 4. Build High-Subdivision Dark-Collared Tactile Button Unit (button_unit.glb)
# ---------------------------------------------------------------------------

def build_button_unit():
    clear_scene()
    mat_dark_collar = make_pbr_mat("ButtonObsidianCollar", base_color=(0.025, 0.025, 0.028, 1.0), metallic=0.14, roughness=0.26)
    mat_cap = make_pbr_mat("ButtonCapIvory", base_color=(0.82, 0.79, 0.73, 1.0), metallic=0.02, roughness=0.20, coat_weight=0.7)

    bezel_profile = [
        (1.42, 0.0), (1.96, 0.0), (1.96, 0.26), (1.82, 0.54),
        (1.56, 0.60), (1.42, 0.44), (1.42, 0.0),
    ]
    add_lathe("ButtonBezel", bezel_profile, 56, (0.0, 0.0, 0.0), mat_dark_collar)

    cap_profile = [
        (0.0, 0.0), (1.40, 0.0), (1.40, 0.60), (1.28, 0.76),
        (0.80, 0.86), (0.0, 0.89),
    ]
    add_lathe("ButtonCap", cap_profile, 56, (0.0, 0.0, 0.0), mat_cap)

    export_all_to_glb(os.path.join(MODELS_DIR, "button_unit.glb"))


# ---------------------------------------------------------------------------
# 5. Build High-Craft Catmull-Clark Sculpted First-Person Hands (hands.glb)
# ---------------------------------------------------------------------------

def add_lofted_tube(name, rings_specs, mat, segs=24, cap_start=True, cap_end=True, subsurf_levels=2, parent=None):
    """
    Creates an organic, smooth lofted anatomical mesh from cross-section ring specs:
    Each spec = (center_xyz, rx, rz, pitch_rad, yaw_rad) where ring lies perpendicular to local forward +Y.
    Applies real Blender Catmull-Clark Subdivision Surface for buttery-smooth game-ready hand silhouettes!
    """
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()

    ring_verts = []
    for (cx, cy, cz), rx, rz, pitch, yaw in rings_specs:
        rot = Matrix.Rotation(yaw, 3, "Z") @ Matrix.Rotation(pitch, 3, "X")
        cvec = Vector((cx, cy, cz))
        rv = []
        for i in range(segs):
            a = (i / segs) * math.tau
            local = Vector((math.cos(a) * rx, 0.0, math.sin(a) * rz))
            rv.append(bm.verts.new(cvec + (rot @ local)))
        ring_verts.append(rv)

    for r_idx in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[r_idx], ring_verts[r_idx + 1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    if cap_start:
        c0 = sum((v.co for v in ring_verts[0]), Vector()) / segs
        cv0 = bm.verts.new(c0)
        for i in range(segs):
            bm.faces.new((cv0, ring_verts[0][(i + 1) % segs], ring_verts[0][i]))
    if cap_end:
        c1 = sum((v.co for v in ring_verts[-1]), Vector()) / segs
        cv1 = bm.verts.new(c1)
        for i in range(segs):
            bm.faces.new((cv1, ring_verts[-1][i], ring_verts[-1][(i + 1) % segs]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj.data.materials.append(mat)
    set_smooth(obj)
    if subsurf_levels > 0:
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = subsurf_levels
        mod.render_levels = subsurf_levels
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)
    apply_box_uv0(obj)
    if parent:
        obj.parent = parent
    return obj


def build_curved_finger(prefix, origin_xyz, length_scale, radius_scale, splay_yaw_deg, mat_skin, mat_glove, mat_nail, parent):
    """
    Sculpts a realistic 3-phalanx gently curled, tapered stylized finger with:
    - Form-fitting dark half-finger glove proximal sleeve + subtle trim ring
    - Smooth organic bare skin middle & distal phalanges with natural downward resting arch
    - Subtle smooth nail plate on fingertip!
    """
    yaw = math.radians(splay_yaw_deg)
    cy, sy = math.cos(yaw), math.sin(yaw)

    def fp(local_y, local_z):
        ox, oy, oz = origin_xyz
        return (ox - local_y * sy, oy + local_y * cy, oz + local_z)

    L = length_scale
    R = radius_scale

    # 1. Proximal glove sleeve (knuckle -> middle joint, gentle -10° resting slope)
    glove_rings = [
        (fp(-0.20, 0.04), R * 1.04, R * 0.96, math.radians(-6), yaw),
        (fp(0.55 * L, -0.06 * L), R * 0.96, R * 0.90, math.radians(-10), yaw),
        (fp(1.38 * L, -0.24 * L), R * 0.92, R * 0.86, math.radians(-14), yaw),
        (fp(1.52 * L, -0.28 * L), R * 0.95, R * 0.89, math.radians(-16), yaw),
    ]
    add_lofted_tube(f"{prefix}_GloveSleeve", glove_rings, mat_glove, segs=18, subsurf_levels=1, parent=parent)

    # 2. Bare tapered middle + distal phalanges curving naturally downward (-18° -> -34° -> rounded tip!)
    skin_rings = [
        (fp(1.30 * L, -0.22 * L), R * 0.84, R * 0.78, math.radians(-14), yaw),
        (fp(2.10 * L, -0.50 * L), R * 0.82, R * 0.76, math.radians(-24), yaw),
        (fp(2.85 * L, -0.96 * L), R * 0.74, R * 0.68, math.radians(-34), yaw),
        (fp(3.45 * L, -1.46 * L), R * 0.58, R * 0.50, math.radians(-40), yaw),
        (fp(3.72 * L, -1.72 * L), R * 0.30, R * 0.24, math.radians(-44), yaw),
    ]
    add_lofted_tube(f"{prefix}_BareTip", skin_rings, mat_skin, segs=18, subsurf_levels=2, parent=parent)

    # Subtle fingernail sculpted flush onto distal tip top
    nail = add_box(f"{prefix}_Nail", (R * 0.76, 0.56 * L, 0.10), fp(3.26 * L, -1.12 * L), mat_nail, bevel=0.04, segments=2)
    nail.rotation_euler = (math.radians(-36), 0.0, yaw)
    nail.parent = parent


def build_single_hand(root_name, side_sign, mat_skin, mat_glove, mat_cuff, mat_nail, mat_clasp):
    """
    High-craft stylized half-finger gloved hand (Scheme-1 hero quality!):
    - Smooth Catmull-Clark lofted forearm -> slender tapered wrist -> anatomically arched palm
    - Curved cylindrical cream leather wrist strap with stitched overlap & brushed chrome buckle
    - Sculpted matte-charcoal glove shell with smooth oval back cutout + arched knuckle dome pads
    - 5 naturally curled, fanned, tapered 3-phalanx fingers with subtle nails!
    """
    root = bpy.data.objects.new(root_name, None)
    bpy.context.scene.collection.objects.link(root)
    t_sign = -side_sign  # +1 for Left (thumb on +X), -1 for Right (thumb on -X)

    # 1. Smooth organic forearm -> slender wrist -> warm skin under-palm (Catmull-Clark Level 2)
    arm_rings = [
        ((side_sign * 5.8, -18.5, -2.6), 2.30, 1.92, math.radians(10), math.radians(side_sign * 16)),
        ((side_sign * 3.4, -12.0, -1.4), 2.02, 1.65, math.radians(8), math.radians(side_sign * 14)),
        ((side_sign * 1.4, -6.2, -0.45), 1.72, 1.28, math.radians(5), math.radians(side_sign * 8)),
        ((side_sign * 0.5, -3.5, -0.10), 1.66, 1.08, math.radians(2), math.radians(side_sign * 3)),
        ((0.0, -1.2, 0.05), 2.15, 0.96, math.radians(-2), 0.0),
        ((0.0, 1.4, 0.00), 2.25, 0.88, math.radians(-5), 0.0),
    ]
    add_lofted_tube(f"{root_name}_OrganicArm", arm_rings, mat_skin, segs=24, subsurf_levels=2, parent=root)

    # 2. Tailored form-fitting matte-charcoal half-finger leather glove body wrapping palm + wrist base
    glove_rings = [
        ((side_sign * 0.45, -3.2, -0.06), 1.78, 1.18, math.radians(2), math.radians(side_sign * 3)),
        ((side_sign * 0.15, -1.6, 0.08), 2.26, 1.08, math.radians(-1), 0.0),
        ((t_sign * 0.12, 0.35, 0.10), 2.48, 1.04, math.radians(-3), 0.0),
        ((t_sign * 0.06, 2.05, -0.04), 2.38, 0.92, math.radians(-7), 0.0),
        ((0.0, 2.45, -0.12), 2.16, 0.78, math.radians(-9), 0.0),
    ]
    add_lofted_tube(f"{root_name}_GloveBody", glove_rings, mat_glove, segs=26, subsurf_levels=2, parent=root)

    # Sculpted rounded oval skin cutout medallion nestled organically into the back of the glove!
    cutout_rings = [
        ((side_sign * 0.10, -2.05, 0.96), 0.65, 0.14, 0.0, 0.0),
        ((side_sign * 0.10, -1.25, 1.06), 0.98, 0.16, 0.0, 0.0),
        ((side_sign * 0.10, -0.45, 1.02), 0.58, 0.12, 0.0, 0.0),
    ]
    add_lofted_tube(f"{root_name}_BackCutout", cutout_rings, mat_skin, segs=20, subsurf_levels=1, parent=root)

    # 3. Curved cylindrical warm-cream leather wrist strap cuff + sleek brushed-metal clasp (NOT a white brick!)
    cuff_rings = [
        ((side_sign * 0.72, -4.45, -0.22), 1.88, 1.38, math.radians(4), math.radians(side_sign * 5)),
        ((side_sign * 0.58, -3.75, -0.12), 1.94, 1.42, math.radians(3), math.radians(side_sign * 4)),
        ((side_sign * 0.44, -2.85, -0.04), 1.92, 1.38, math.radians(2), math.radians(side_sign * 3)),
    ]
    add_lofted_tube(f"{root_name}_WristStrap", cuff_rings, mat_cuff, segs=26, subsurf_levels=2, parent=root)

    # Tiny brushed-chrome strap clasp buckle on the outer wrist side
    clasp = add_box(f"{root_name}_StrapClasp", (0.52, 0.95, 0.45), (side_sign * 1.92, -3.65, 0.45), mat_clasp, bevel=0.12, segments=3)
    clasp.parent = root

    # 4. Sculpted subtle warm-skin oval knuckle vents matching Scheme-1 driving gloves (no protruding white beans!)
    knuckle_coords = [
        (t_sign * 1.48, 2.02, 0.80),
        (t_sign * 0.48, 2.18, 0.86),
        (-t_sign * 0.50, 2.00, 0.80),
        (-t_sign * 1.42, 1.68, 0.68),
    ]
    for k_idx, (kx, ky, kz) in enumerate(knuckle_coords):
        add_lofted_tube(
            f"{root_name}_Knuckle_{k_idx}",
            [
                ((kx, ky - 0.24, kz - 0.04), 0.24, 0.08, 0.0, 0.0),
                ((kx, ky, kz + 0.02), 0.30, 0.11, 0.0, 0.0),
                ((kx, ky + 0.24, kz - 0.05), 0.22, 0.07, 0.0, 0.0),
            ],
            mat_skin,
            segs=14,
            subsurf_levels=1,
            parent=root,
        )

    # 5. Articulated Sculpted Thumb Pivot (natural relaxed 23° inward opposition!)
    thumb_pivot = bpy.data.objects.new(f"{root_name}_ThumbPivot", None)
    bpy.context.scene.collection.objects.link(thumb_pivot)
    thumb_pivot.parent = root
    thumb_pivot.location = Vector((t_sign * 1.82, -0.75, -0.22))
    build_curved_finger(
        f"{root_name}_Thumb",
        (0.0, 0.0, 0.0),
        length_scale=0.86,
        radius_scale=0.65,
        splay_yaw_deg=-t_sign * 23.0,
        mat_skin=mat_skin,
        mat_glove=mat_glove,
        mat_nail=mat_nail,
        parent=thumb_pivot,
    )

    # 6. Articulated Sculpted Index Finger Pivot (relaxed natural parallel curve)
    idx_pivot = bpy.data.objects.new(f"{root_name}_IndexPivot", None)
    bpy.context.scene.collection.objects.link(idx_pivot)
    idx_pivot.parent = root
    idx_pivot.location = Vector((t_sign * 1.44, 2.08, 0.02))
    build_curved_finger(
        f"{root_name}_Index",
        (0.0, 0.0, 0.0),
        length_scale=1.00,
        radius_scale=0.55,
        splay_yaw_deg=-t_sign * 2.5,
        mat_skin=mat_skin,
        mat_glove=mat_glove,
        mat_nail=mat_nail,
        parent=idx_pivot,
    )

    # 7. Articulated Sculpted Middle / Ring / Pinky Pivot (natural cohesive relaxed hand posture!)
    fin_pivot = bpy.data.objects.new(f"{root_name}_FingersPivot", None)
    bpy.context.scene.collection.objects.link(fin_pivot)
    fin_pivot.parent = root
    fin_pivot.location = Vector((-t_sign * 0.45, 2.04, 0.0))

    finger_specs = [
        ("Mid", (t_sign * 0.90, 0.16, 0.06), 1.08, 0.55, 0.0),
        ("Rng", (-t_sign * 0.08, 0.00, 0.00), 0.98, 0.51, t_sign * 2.8),
        ("Pnk", (-t_sign * 1.00, -0.30, -0.10), 0.78, 0.44, t_sign * 6.5),
    ]
    for fname, forigin, flen, frad, fyaw in finger_specs:
        build_curved_finger(
            f"{root_name}_{fname}",
            forigin,
            length_scale=flen,
            radius_scale=frad,
            splay_yaw_deg=fyaw,
            mat_skin=mat_skin,
            mat_glove=mat_glove,
            mat_nail=mat_nail,
            parent=fin_pivot,
        )


def build_hands():
    clear_scene()
    mat_skin = make_pbr_mat(
        "StylizedHandSkin",
        base_color=(0.82, 0.60, 0.47, 1.0),
        metallic=0.0,
        roughness=0.62,
    )
    mat_nail = make_pbr_mat(
        "StylizedHandNail",
        base_color=(0.90, 0.74, 0.66, 1.0),
        metallic=0.0,
        roughness=0.32,
        coat_weight=0.25,
    )
    mat_glove = make_pbr_mat(
        "ArcadeGloveCharcoal",
        base_color=(0.09, 0.10, 0.12, 1.0),
        metallic=0.02,
        roughness=0.76,
        coat_weight=0.04,
    )
    mat_cuff = make_pbr_mat(
        "ArcadeGloveCreamCuff",
        base_color=(0.80, 0.76, 0.69, 1.0),
        metallic=0.0,
        roughness=0.68,
    )
    mat_clasp = make_pbr_mat(
        "GloveChromeClasp",
        base_color=(0.86, 0.88, 0.92, 1.0),
        metallic=0.95,
        roughness=0.16,
    )

    build_single_hand("LeftHandRoot", -1, mat_skin, mat_glove, mat_cuff, mat_nail, mat_clasp)
    build_single_hand("RightHandRoot", 1, mat_skin, mat_glove, mat_cuff, mat_nail, mat_clasp)

    export_all_to_glb(os.path.join(MODELS_DIR, "hands.glb"))


if __name__ == "__main__":
    build_cabinet()
    build_pin_unit()
    build_plunger()
    build_button_unit()
    build_hands()
    print("[Blender] All 5 High-Precision GLB assets (incl. hands.glb) + 2K Cycles AO baked successfully!")
