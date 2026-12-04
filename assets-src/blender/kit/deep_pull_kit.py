"""Deep Pull asset kit: the shared half of every scripted model (Blender 5.x).

An asset script describes only its own model (parts, colors, motion) and ends with
kit.main(asset). This module does the rest the same way for every asset: mesh helpers,
detail materials, UV unwrap, texture baking, levels of detail, glTF export, the re-import
check, the renders that compare the model with its reference sheet, and the final renders.

Run an asset script in the background; several agents can each run their own Blender:
  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background
      --factory-startup --python-exit-code 1 --python <asset>.py -- --stages compare
Stages (build, and anim when the asset has one, always run first):
  compare   orthographic renders laid next to and over the reference views
  bake      UVs, detail materials, the texture set, vertex color occlusion
  lod       LOD1 and LOD2 from LOD0, sized to the budget
  export    the .glb, then a re-import check written to report.json
  render    final renders
  all       bake, lod, export, compare, render
The rules behind every number here are in docs/style-guide-3d.md and
docs/adr/0007-art-direction-grounded-realism.md.
"""

import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------------------------
# The asset description
# ---------------------------------------------------------------------------------------------

BUDGETS = {
    # LOD0, LOD1, LOD2 triangles (0 = no level), texture size (docs/style-guide-3d.md)
    "item": (2500, 800, 0, 512),
    "container": (4000, 1200, 0, 512),
    "magnet": (3000, 1000, 0, 512),
    "vehicle": (25000, 8000, 2500, 1024),
    "character": (15000, 5000, 1500, 1024),
    "animal": (8000, 2500, 800, 512),
    "building": (20000, 6000, 1500, 1024),
    "tree": (3000, 800, 0, 512),
    "prop": (4000, 1200, 0, 512),
}


class Asset:
    """Everything the kit needs to know about one model.

    slot: file name stem, e.g. "crane-truck".
    out: folder that receives the outputs (normally the asset script's own folder).
    kind: a key of BUDGETS.
    palette: {material name: (hex sRGB, roughness, metalness, recipe[, options])}; recipe is
      one of RECIPES, options a dict (for example {"stripes": ("D0372A", "E6E2DB", 2.2)}).
    build(coll, mats, root): creates the objects (use make_empty and make_mesh).
    animate(scene): optional; keys the actions (use new_action, key, stash).
    compare_views: {view: (meters per pixel, (px, py) in the reference crop, (x, y, z) world
      point at that pixel)} for any of front, back, right, left, top.
    detail_hook(b, name, s): optional; may change the sockets dict s of a detail material.
    bake_frame: frame of the pose used for baking (open lids and raised booms show more).
    shots: extra final renders [(name, camera location, target, frame)].
    dirt: strength of the road and lake dirt low on the model (0 to 1).
    texture_size: overrides the size of the kind.
    """

    def __init__(self, slot, out, kind, palette, build, **kw):
        self.slot = slot
        self.out = out
        self.kind = kind
        self.palette = {k: tuple(v) + ({},) if len(v) == 4 else tuple(v) for k, v in palette.items()}
        self.build = build
        self.animate = kw.get("animate")
        self.compare_views = kw.get("compare_views", {})
        self.detail_hook = kw.get("detail_hook")
        self.bake_frame = kw.get("bake_frame", 0)
        self.shots = kw.get("shots", [])
        self.dirt = kw.get("dirt", 0.3)
        b = BUDGETS[kind]
        self.budgets = b[:3]
        self.texture_size = kw.get("texture_size", b[3])


# ---------------------------------------------------------------------------------------------
# Colors
# ---------------------------------------------------------------------------------------------


def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba(hexcode):
    hexcode = hexcode.lstrip("#")
    return tuple(lin(int(hexcode[i : i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


# ---------------------------------------------------------------------------------------------
# Mesh building
# ---------------------------------------------------------------------------------------------


class Part:
    """Geometry that ends up in one mesh object, with its material slots by name."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []

    def mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def take(self, bm, mat, bevel=0.0, seg=1, mat_fn=None, offset=(0.0, 0.0, 0.0)):
        """Adds a temporary bmesh, beveled first if asked; mat_fn(face) may pick per face."""
        if bevel > 0:
            bmesh.ops.bevel(
                bm,
                geom=list(bm.edges),
                offset=bevel,
                offset_type="OFFSET",
                segments=seg,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
        bm.normal_update()
        off = Vector(offset)
        vmap = {v: self.bm.verts.new(v.co + off) for v in bm.verts}
        for f in bm.faces:
            try:
                nf = self.bm.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                continue
            nf.material_index = self.mi(mat_fn(f) if mat_fn else mat)
            nf.smooth = True
        bm.free()


def bm_box(x0, x1, y0, y1, z0, z1):
    bm = bmesh.new()
    xs, ys, zs = sorted((x0, x1)), sorted((y0, y1)), sorted((z0, z1))
    v = {}
    for i in (0, 1):
        for j in (0, 1):
            for k in (0, 1):
                v[i, j, k] = bm.verts.new((xs[i], ys[j], zs[k]))
    for q in (
        ((0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)),
        ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)),
        ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)),
        ((0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)),
        ((0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)),
        ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)),
    ):
        bm.faces.new([v[k] for k in q])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def bm_prism(points_yz, x0, x1):
    """A side profile of (Y, Z) points extruded across X."""
    bm = bmesh.new()
    x0, x1 = sorted((x0, x1))
    a = [bm.verts.new((x0, y, z)) for y, z in points_yz]
    b = [bm.verts.new((x1, y, z)) for y, z in points_yz]
    n = len(points_yz)
    bm.faces.new(a)
    bm.faces.new(b[::-1])
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def bm_prism_xz(points_xz, y0, y1):
    """A front profile of (X, Z) points extruded along Y."""
    bm = bm_prism(points_xz, y0, y1)
    swap = Matrix(((0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    bmesh.ops.transform(bm, matrix=swap, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def bm_cyl(p0, p1, r, seg=16, r1=None):
    """A capped cylinder (or a cone when r1 is given) from p0 to p1."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r1 is None else r1, depth=d.length
    )
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((p0 + p1) / 2) @ rot, verts=bm.verts)
    return bm


def bm_sphere(center, radius, seg=16, rings=8, scale=(1.0, 1.0, 1.0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=radius)
    m = Matrix.Translation(center) @ Matrix.Diagonal(Vector(scale)).to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def bm_lathe(profile, seg, axis="X"):
    """Spins a (radius, along) profile around an axis through the origin. Points on the axis
    are shared by every ring; other open ends stay open."""
    bm = bmesh.new()
    shared = {}
    rings = []
    for i in range(seg):
        t = 2 * math.pi * i / seg
        c, s = math.cos(t), math.sin(t)
        ring = []
        for j, (r, a) in enumerate(profile):
            if r < 1e-6:
                if j not in shared:
                    shared[j] = bm.verts.new({"X": (a, 0, 0), "Y": (0, a, 0), "Z": (0, 0, a)}[axis])
                ring.append(shared[j])
                continue
            co = {"X": (a, r * c, r * s), "Y": (r * c, a, r * s), "Z": (r * c, r * s, a)}[axis]
            ring.append(bm.verts.new(co))
        rings.append(ring)
    for i in range(seg):
        r0, r1 = rings[i], rings[(i + 1) % seg]
        for j in range(len(profile) - 1):
            a0, b0, b1, a1 = r0[j], r1[j], r1[j + 1], r0[j + 1]
            if a0 is b0 and a1 is b1:
                continue
            if a0 is b0:
                bm.faces.new((a0, b1, a1))
            elif a1 is b1:
                bm.faces.new((a0, b0, b1))
            else:
                bm.faces.new((a0, b0, b1, a1))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def bm_loft(sections, closed=True):
    """Skins rings of 3D points (all with the same count): bodies, tails, trunks, necks.
    Both ends get a fan cap when closed."""
    bm = bmesh.new()
    rings = [[bm.verts.new(p) for p in ring] for ring in sections]
    n = len(rings[0])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if closed:
        for ring in (rings[0], rings[-1]):
            c = bm.verts.new(sum((v.co for v in ring), Vector()) / n)
            for i in range(n):
                bm.faces.new((ring[i], ring[(i + 1) % n], c))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def ring_points(center, rx, rz, n, axis="Y"):
    """n points on an ellipse around `center`, in the plane across `axis` (for bm_loft)."""
    c = Vector(center)
    out = []
    for i in range(n):
        t = 2 * math.pi * i / n
        u, w = rx * math.cos(t), rz * math.sin(t)
        out.append(c + {"X": Vector((0, u, w)), "Y": Vector((u, 0, w)), "Z": Vector((u, w, 0))}[axis])
    return out


def bm_torus(center, direction, up, R, r, seg_major=8, seg_minor=5, squash=0.62):
    """An oval ring in the plane of `direction` and `up`, long along `direction` (chain links)."""
    bm = bmesh.new()
    rings = []
    for i in range(seg_major):
        t = 2 * math.pi * i / seg_major
        ring = []
        for j in range(seg_minor):
            u = 2 * math.pi * j / seg_minor
            co = ((R + r * math.cos(u)) * math.cos(t), (R * squash + r * math.cos(u)) * math.sin(t), r * math.sin(u))
            ring.append(bm.verts.new(co))
        rings.append(ring)
    for i in range(seg_major):
        a, b = rings[i], rings[(i + 1) % seg_major]
        for j in range(seg_minor):
            k = (j + 1) % seg_minor
            bm.faces.new((a[j], b[j], b[k], a[k]))
    d = Vector(direction).normalized()
    side_v = d.cross(Vector(up)).normalized()
    upv = side_v.cross(d).normalized()
    m = Matrix((d, upv, side_v)).transposed().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(center) @ m, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def arc(cx, cy, rpx, a0, a1, n):
    """Pixel points on a circle in a reference view (y down), angles in degrees."""
    out = []
    for i in range(n + 1):
        t = math.radians(a0 + (a1 - a0) * i / n)
        out.append((cx + rpx * math.cos(t), cy - rpx * math.sin(t)))
    return out


def lr(s, a, b):
    """The X range from a to b on side s (+1 left, -1 right), sorted."""
    return tuple(sorted((s * a, s * b)))


# ---------------------------------------------------------------------------------------------
# Scene, objects, animation
# ---------------------------------------------------------------------------------------------

ASSET = None  # the asset being built, set by build_scene()
ASSET_HEIGHT = 1.0


def scene_and_collection(slot):
    """A clean scene for the asset. In the background the fresh file's scene is emptied; in a
    live Blender (MCP) a separate scene named after the slot is used and nothing else changes."""
    if bpy.context.window is None:
        sc = bpy.context.scene
        for ob in list(sc.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
    else:
        sc = bpy.data.scenes.get(slot) or bpy.data.scenes.new(slot)
        bpy.context.window.scene = sc
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0
    sc.render.fps = 30
    old = bpy.data.collections.get(slot)
    if old is not None:
        for ob in list(old.all_objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.collections.remove(old)
    for me in list(bpy.data.meshes):
        if me.users == 0 and me.name.startswith("ct_"):
            bpy.data.meshes.remove(me)
    coll = bpy.data.collections.new(slot)
    sc.collection.children.link(coll)
    return sc, coll


def make_empty(coll, name, world, parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.3
    coll.objects.link(e)
    if parent is not None:
        e.parent = parent
        e.location = Vector(world) - parent.matrix_world.translation
    else:
        e.location = world
    bpy.context.view_layer.update()
    return e


def make_mesh(coll, mats, part, parent, name=None, mesh=None, relative=True):
    """A mesh object named <name>_LOD0 under `parent`. Parts built in world space are moved
    into the parent's space (relative=True); pass mesh= to share one mesh (wheels)."""
    if mesh is None:
        ngons = [f for f in part.bm.faces if len(f.verts) > 4]
        if ngons:  # tangents for normal maps need triangles or quads
            bmesh.ops.triangulate(part.bm, faces=ngons, quad_method="BEAUTY", ngon_method="BEAUTY")
        if relative:
            bmesh.ops.translate(part.bm, verts=part.bm.verts, vec=-parent.matrix_world.translation)
        mesh = bpy.data.meshes.new("ct_" + part.name)
        part.bm.to_mesh(mesh)
        part.bm.free()
        for m in part.mats:
            mesh.materials.append(mats[m])
    ob = bpy.data.objects.new((name or part.name) + "_LOD0", mesh)
    coll.objects.link(ob)
    ob.parent = parent
    mod = ob.modifiers.new("weighted", "WEIGHTED_NORMAL")
    mod.keep_sharp = True
    mod.weight = 80
    return ob


def new_action(name):
    old = bpy.data.actions.get(name)
    if old is not None:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    return act


def key(ob, action, path, index, frames):
    """Keys one channel of an object (or pose bone) into `action`. frames: [(frame, value)].
    For a pose bone pass the bone and set ob to the armature's pose bone."""
    owner = ob.id_data if hasattr(ob, "id_data") and ob.id_data is not ob else ob
    owner.animation_data_create()
    if owner.animation_data.action is None:
        owner.animation_data.action = action
    for frame, value in frames:
        getattr(ob, path)[index] = value
        ob.keyframe_insert(path, index=index, frame=frame)


def stash(ob, action):
    """Keeps another action on an object in a muted NLA track so the export carries it too.
    Call it after keying the action, then clear ob.animation_data.action."""
    ob.animation_data_create()
    track = ob.animation_data.nla_tracks.new()
    track.name = action.name
    track.strips.new(action.name, int(action.frame_range[0]), action)
    track.mute = True


# ---------------------------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------------------------


class NB:
    """Small helper to write shader node graphs in code."""

    def __init__(self, nt):
        self.nt = nt

    def node(self, kind, **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.nt.links.new(value, socket)
        elif value is not None:
            if socket.type == "RGBA" and isinstance(value, (int, float)):
                value = (value, value, value, 1.0)
            socket.default_value = value

    def math(self, op, a, b=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.link(n.inputs[0], a)
        if b is not None:
            self.link(n.inputs[1], b)
        return n.outputs[0]

    def rgb(self, hexcode):
        n = self.node("ShaderNodeRGB")
        n.outputs[0].default_value = rgba(hexcode)
        return n.outputs[0]

    def mix(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend, clamp_result=True)
        self.link(n.inputs[0], fac)
        self.link(next(s for s in n.inputs if s.name == "A" and s.type == "RGBA"), a)
        self.link(next(s for s in n.inputs if s.name == "B" and s.type == "RGBA"), b)
        return next(s for s in n.outputs if s.type == "RGBA")

    def noise(self, vec, scale, detail=2.0, rough=0.5):
        n = self.node("ShaderNodeTexNoise")
        self.link(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs["Fac"]

    def voronoi(self, vec, scale, feature="F1", out="Distance"):
        n = self.node("ShaderNodeTexVoronoi", feature=feature)
        self.link(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        return n.outputs[out]

    def maprange(self, x, a, b, c=0.0, d=1.0):
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
        self.link(n.inputs["Value"], x)
        n.inputs["From Min"].default_value = a
        n.inputs["From Max"].default_value = b
        n.inputs["To Min"].default_value = c
        n.inputs["To Max"].default_value = d
        return n.outputs["Result"]

    def sep(self, vec):
        n = self.node("ShaderNodeSeparateXYZ")
        self.link(n.inputs[0], vec)
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def scale(self, vec, s):
        n = self.node("ShaderNodeMapping")
        self.link(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = s
        return n.outputs[0]

    def wave(self, vec, scale, direction="X", distortion=0.0, detail=2.0):
        n = self.node("ShaderNodeTexWave", wave_type="BANDS", bands_direction=direction)
        self.link(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Distortion"].default_value = distortion
        n.inputs["Detail"].default_value = detail
        return n.outputs["Fac"]

    def stripes(self, vec, hex_a, hex_b, scale):
        wave = self.node("ShaderNodeTexWave", wave_type="BANDS", bands_direction="DIAGONAL", wave_profile="SAW")
        self.link(wave.inputs["Vector"], vec)
        wave.inputs["Scale"].default_value = scale
        wave.inputs["Distortion"].default_value = 0.0
        return self.mix(self.math("GREATER_THAN", wave.outputs["Fac"], 0.5), self.rgb(hex_a), self.rgb(hex_b))


def rect_border(b, u, v, u0, u1, v0, v1, w):
    """1 on a thin line along the border of a rectangle in two coordinates, else 0 (seams)."""

    def inside(grow):
        a = b.math("GREATER_THAN", u, min(u0, u1) - grow)
        a = b.math("MULTIPLY", a, b.math("LESS_THAN", u, max(u0, u1) + grow))
        a = b.math("MULTIPLY", a, b.math("GREATER_THAN", v, min(v0, v1) - grow))
        return b.math("MULTIPLY", a, b.math("LESS_THAN", v, max(v0, v1) + grow))

    return b.math("SUBTRACT", inside(w), inside(-w), clamp=True)


def preview_materials(palette):
    """Flat materials for the shape review; the bake stage replaces them."""
    mats = {}
    for name, (hexcode, rough, metal, recipe, opt) in palette.items():
        mat = bpy.data.materials.get("ct_" + name) or bpy.data.materials.new("ct_" + name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        b = NB(nt)
        out = b.node("ShaderNodeOutputMaterial")
        bsdf = b.node("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
        if "stripes" in opt:
            b.link(bsdf.inputs["Base Color"], b.stripes(b.node("ShaderNodeTexCoord").outputs["Object"], *opt["stripes"]))
        else:
            bsdf.inputs["Base Color"].default_value = rgba(hexcode)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        mats[name] = mat
    return mats


RECIPES = (
    "painted",  # painted metal or wood: streaks, chips and edge wear down to `worn`
    "bare_metal",  # brushed steel or aluminium; option brush axis "X", "Y" or "Z"
    "rusty",  # rusty iron: rust patches and pitting; options rust, rust_scale
    "gold",  # gold, brass, copper, silver: tarnish in patches
    "wood",  # wood grain along `grain` axis, weathering to grey
    "plastic",
    "rubber",
    "tread",  # tire: tread blocks; the axle runs along local X; option radius
    "rim",  # wheel rim: ring, dark hub, nuts; the axle runs along local X
    "plate",  # diamond plate steel
    "glass",
    "chrome",
    "lens",
    "fabric",
    "leather",
    "organic",  # skin, fur, feathers, scales: patches toward `alt` and fine strands
    "foliage",  # leaves: color varies toward `alt`
    "bark",
    "stone",  # stone, rock, concrete, brick; options crack_scale, alt
    "soil",  # soil, mud, sand, gravel; option wet
)


def detail_graph(b, name, hexcode, rough, metal, recipe, opt):
    """Albedo, roughness, metalness and height sockets for one material."""
    if recipe not in RECIPES:
        raise ValueError(f"{name}: unknown recipe {recipe}")
    coord = b.node("ShaderNodeTexCoord")
    geo = b.node("ShaderNodeNewGeometry")
    co = coord.outputs["Object"]
    px, py, pz = b.sep(geo.outputs["Position"])
    ox, oy, oz = b.sep(co)
    micro = b.math("MULTIPLY", b.noise(co, 140.0, 2.0), 0.12)
    base = b.stripes(co, *opt["stripes"]) if "stripes" in opt else b.rgb(hexcode)
    col = b.mix(1.0, base, b.maprange(b.noise(co, 2.5, 3.0), 0.3, 0.7, 0.92, 1.05), "MULTIPLY")
    rough_s, metal_s, height = rough, metal, micro
    pointy = b.maprange(geo.outputs["Pointiness"], 0.55, 0.62)
    edge = b.math("MULTIPLY", pointy, b.maprange(b.noise(co, 5.0, 3.0), 0.45, 0.58))

    if recipe == "painted":
        streak = b.maprange(b.noise(b.scale(co, (7.0, 7.0, 0.5)), 3.0, 4.0), 0.52, 0.72, 0.0, 0.08)
        col = b.mix(streak, col, b.rgb("3A332B"))
        more = opt.get("chips", 0.0)
        chips = b.math(
            "MULTIPLY",
            b.maprange(b.noise(co, 24.0, 6.0, 0.6), 0.705 - more, 0.725 - more),
            b.maprange(b.noise(co, 1.4, 2.0), 0.46, 0.62),
        )
        wear = b.math("MAXIMUM", b.math("MULTIPLY", chips, 0.9), b.math("MULTIPLY", edge, 0.8))
        col = b.mix(wear, col, b.rgb(opt.get("worn", "57524D")))
        rough_s = b.math("ADD", rough, b.math("MULTIPLY", wear, 0.2), clamp=True)
        metal_s = b.math("ADD", metal, b.math("MULTIPLY", wear, 0.45 if opt.get("on_metal", True) else 0.0), clamp=True)
        height = b.math("SUBTRACT", micro, b.math("MULTIPLY", wear, 0.6))
    elif recipe == "bare_metal":
        axis = {"X": (1.2, 30.0, 30.0), "Y": (30.0, 1.2, 30.0), "Z": (30.0, 30.0, 1.2)}[opt.get("brush", "Y")]
        brushed = b.noise(b.scale(co, axis), 4.0, 6.0)
        col = b.mix(1.0, col, b.maprange(brushed, 0.3, 0.7, 0.88, 1.08), "MULTIPLY")
        rough_s = b.math("ADD", rough, b.math("MULTIPLY", brushed, 0.15))
    elif recipe == "rusty":
        rust = b.maprange(b.noise(co, opt.get("rust_scale", 6.0), 6.0, 0.6), 0.42, 0.62)
        deep = b.maprange(b.noise(co, 18.0, 4.0), 0.55, 0.7)
        col = b.mix(rust, col, b.rgb(opt.get("rust", "8A4F2A")))
        col = b.mix(b.math("MULTIPLY", deep, rust), col, b.rgb("5A3420"))
        rough_s = b.math("ADD", rough, b.math("MULTIPLY", rust, 0.35), clamp=True)
        metal_s = b.math("SUBTRACT", metal, b.math("MULTIPLY", rust, 0.8), clamp=True)
        height = b.math("SUBTRACT", micro, b.math("MULTIPLY", deep, 0.5))
    elif recipe == "gold":
        tarnish = b.maprange(b.noise(co, 8.0, 4.0), 0.55, 0.7)
        col = b.mix(b.math("MULTIPLY", tarnish, 0.6), col, b.rgb(opt.get("tarnish", "4A3A22")))
        rough_s = b.math("ADD", rough, b.math("MULTIPLY", tarnish, 0.3), clamp=True)
    elif recipe == "wood":
        stretch = {"X": (0.4, 6.0, 6.0), "Y": (6.0, 0.4, 6.0), "Z": (6.0, 6.0, 0.4)}[opt.get("grain", "Y")]
        rings = b.maprange(b.noise(b.scale(co, stretch), 9.0, 8.0, 0.65), 0.45, 0.6)
        col = b.mix(b.math("MULTIPLY", rings, 0.35), col, b.rgb(opt.get("dark", "4A3522")))
        col = b.mix(b.maprange(b.noise(co, 1.5, 3.0), 0.45, 0.7, 0.0, opt.get("weathered", 0.3)), col, b.rgb("8C857A"))
        col = b.mix(b.math("MULTIPLY", edge, 0.5), col, b.rgb("B8A88A"))
        rough_s = b.math("ADD", rough, b.math("MULTIPLY", rings, 0.1))
        height = b.math("ADD", micro, b.math("MULTIPLY", rings, 0.35))
    elif recipe in {"tread", "rim"}:
        ang = b.math("ARCTAN2", oz, oy)
        rad = b.math("SQRT", b.math("ADD", b.math("MULTIPLY", oy, oy), b.math("MULTIPLY", oz, oz)))
        if recipe == "tread":
            lugs = opt.get("lugs", 36.0)
            lug = b.math("FRACT", b.math("ADD", b.math("MULTIPLY", ang, lugs / (2 * math.pi)), b.math("MULTIPLY", b.math("ABSOLUTE", ox), 2.8)))
            block = b.maprange(b.math("ABSOLUTE", b.math("SUBTRACT", lug, 0.5)), 0.30, 0.22)
            center = b.maprange(b.math("ABSOLUTE", ox), 0.025, 0.04)
            outer = opt.get("radius", 0.6)
            tread = b.math("MULTIPLY", b.maprange(rad, outer - 0.025, outer - 0.01), b.math("MULTIPLY", block, center))
            height = b.math("ADD", micro, tread)
            dust = b.maprange(b.noise(co, 3.0, 3.0), 0.5, 0.75, 0.0, 0.18)
            col = b.mix(b.math("ADD", dust, b.math("MULTIPLY", tread, 0.15)), col, b.rgb("5A544D"))
        else:
            r_nut = opt.get("nut_radius", 0.235)
            sector = 2 * math.pi / opt.get("nuts", 10)
            local = b.math("SUBTRACT", b.math("FLOORED_MODULO", ang, sector), sector / 2)
            chord = b.math("POWER", b.math("MULTIPLY", rad, local), 2.0)
            dist = b.math("SQRT", b.math("ADD", chord, b.math("POWER", b.math("SUBTRACT", rad, r_nut), 2.0)))
            nut = b.maprange(dist, 0.026, 0.018)
            ring = b.math("MULTIPLY", b.maprange(rad, 0.17, 0.19), b.maprange(rad, 0.33, 0.31))
            col = b.mix(ring, b.mix(b.maprange(rad, 0.15, 0.13), col, b.rgb("2E2C2A")), b.rgb(opt.get("ring", "78746E")))
            col = b.mix(nut, col, b.rgb("8C8882"))
            height = b.math("ADD", micro, nut)
    elif recipe == "plate":
        u = b.math("MULTIPLY", ox, 14.0)
        v = b.math("MULTIPLY", oy, 14.0)
        parity = b.math("FLOORED_MODULO", b.math("ADD", b.math("FLOOR", u), b.math("FLOOR", v)), 2.0)
        sgn = b.math("SUBTRACT", 1.0, b.math("MULTIPLY", parity, 2.0))
        fu = b.math("SUBTRACT", b.math("FRACT", u), 0.5)
        fv = b.math("SUBTRACT", b.math("FRACT", v), 0.5)
        ra = b.math("MULTIPLY", b.math("ADD", fu, b.math("MULTIPLY", sgn, fv)), 0.7071)
        rb = b.math("MULTIPLY", b.math("SUBTRACT", fv, b.math("MULTIPLY", sgn, fu)), 0.7071)
        d = b.math("ADD", b.math("POWER", b.math("DIVIDE", ra, 0.34), 2.0), b.math("POWER", b.math("DIVIDE", rb, 0.09), 2.0))
        bump = b.maprange(d, 1.0, 0.55)
        height = b.math("ADD", micro, bump)
        grime = b.math("MULTIPLY", b.math("SUBTRACT", 1.0, bump), b.maprange(b.noise(co, 3.0, 4.0), 0.35, 0.7, 0.3, 0.8))
        col = b.mix(grime, col, b.rgb("3E3730"))
        rough_s = b.math("SUBTRACT", rough, b.math("MULTIPLY", bump, 0.2))
    elif recipe == "fabric":
        weave = b.math("MULTIPLY", b.wave(co, 220.0, "X"), b.wave(co, 220.0, "Y"))
        col = b.mix(b.math("MULTIPLY", weave, 0.12), col, b.rgb("1E1C1A"))
        col = b.mix(b.maprange(b.noise(co, 2.0, 4.0), 0.55, 0.75, 0.0, 0.25), col, b.rgb("4B4136"))
        height = b.math("ADD", micro, b.math("MULTIPLY", weave, 0.3))
    elif recipe == "leather":
        col = b.mix(b.maprange(b.noise(co, 3.0, 4.0), 0.5, 0.75, 0.0, 0.25), col, b.rgb("2A1F17"))
        col = b.mix(b.math("MULTIPLY", edge, 0.5), col, b.rgb("B49A7A"))
        height = b.math("ADD", micro, b.math("MULTIPLY", b.voronoi(co, 120.0), 0.4))
    elif recipe == "organic":
        if "alt" in opt:
            patches = b.maprange(b.noise(co, opt.get("patch_scale", 3.0), 4.0), 0.35, 0.7)
            col = b.mix(b.math("MULTIPLY", patches, opt.get("alt_amount", 0.5)), col, b.rgb(opt["alt"]))
        strands = b.noise(b.scale(co, opt.get("strands", (60.0, 60.0, 6.0))), 6.0, 4.0)
        col = b.mix(1.0, col, b.maprange(strands, 0.3, 0.7, 0.9, 1.08), "MULTIPLY")
        height = b.math("ADD", micro, b.math("MULTIPLY", strands, 0.5))
    elif recipe == "foliage":
        col = b.mix(b.maprange(b.noise(co, opt.get("patch_scale", 2.0), 3.0), 0.35, 0.7), col, b.rgb(opt.get("alt", "6F8A3E")))
        veins = b.maprange(b.voronoi(co, 18.0), 0.0, 0.08)
        height = b.math("ADD", micro, b.math("MULTIPLY", veins, 0.2))
    elif recipe == "bark":
        crev = b.maprange(b.noise(b.scale(co, (14.0, 14.0, 1.6)), 5.0, 6.0, 0.6), 0.38, 0.55, 1.0, 0.0)
        col = b.mix(b.math("MULTIPLY", crev, 0.6), col, b.rgb(opt.get("dark", "2E2620")))
        if "alt" in opt:
            col = b.mix(b.maprange(b.noise(co, 1.2, 3.0), 0.5, 0.7), col, b.rgb(opt["alt"]))
        height = b.math("SUBTRACT", micro, crev)
    elif recipe == "stone":
        cracks = b.maprange(b.voronoi(co, opt.get("crack_scale", 4.0), "DISTANCE_TO_EDGE"), 0.0, 0.03, 1.0, 0.0)
        col = b.mix(1.0, col, b.maprange(b.noise(co, 6.0, 6.0), 0.35, 0.65, 0.85, 1.12), "MULTIPLY")
        col = b.mix(b.math("MULTIPLY", cracks, 0.6), col, b.rgb("2E2B28"))
        if "alt" in opt:
            col = b.mix(b.maprange(b.noise(co, 2.0, 3.0), 0.55, 0.7), col, b.rgb(opt["alt"]))
        height = b.math("SUBTRACT", b.math("ADD", micro, b.math("MULTIPLY", b.noise(co, 10.0, 6.0), 0.4)), cracks)
    elif recipe == "soil":
        wet = b.maprange(b.noise(co, 1.5, 3.0), 0.5, 0.7, 0.0, opt.get("wet", 0.4))
        col = b.mix(wet, col, b.rgb("2E241A"))
        rough_s = b.math("SUBTRACT", rough, b.math("MULTIPLY", wet, 0.5), clamp=True)
        height = b.math("ADD", micro, b.math("MULTIPLY", b.noise(co, 12.0, 8.0, 0.7), 0.8))

    # Dirt low on the model; corners get their darkening from the baked occlusion.
    if recipe not in {"glass", "chrome", "lens"} and ASSET is not None and ASSET.dirt > 0:
        h = max(ASSET_HEIGHT, 0.2)
        low = b.maprange(pz, 0.08 * h, 0.45 * h, ASSET.dirt, 0.0)
        dirt = b.math("MULTIPLY", low, b.maprange(b.noise(co, 4.0, 4.0), 0.35, 0.65, 0.5, 1.0))
        col = b.mix(dirt, col, b.rgb(opt.get("dirt_color", "4B4136")))
        rough_s = b.math("ADD", rough_s, b.math("MULTIPLY", dirt, 0.2), clamp=True)

    s = {"col": col, "rough": rough_s, "metal": metal_s, "height": height, "px": px, "py": py, "pz": pz, "ox": ox, "oy": oy, "oz": oz}
    if ASSET is not None and ASSET.detail_hook is not None:
        s = ASSET.detail_hook(b, name, s) or s
    return s["col"], s["rough"], s["metal"], s["height"]


MAT_NODES = {}


def detail_materials(palette):
    MAT_NODES.clear()
    for name, (hexcode, rough, metal, recipe, opt) in palette.items():
        mat = bpy.data.materials["ct_" + name]
        nt = mat.node_tree
        nt.nodes.clear()
        b = NB(nt)
        out = b.node("ShaderNodeOutputMaterial")
        col, rough_s, metal_s, height = detail_graph(b, name, hexcode, rough, metal, recipe, opt)
        bump = b.node("ShaderNodeBump")
        bump.inputs["Strength"].default_value = opt.get("bump", 0.8)
        deep = recipe in {"plate", "tread", "bark", "stone"}
        bump.inputs["Distance"].default_value = opt.get("bump_distance", 0.012 if deep else 0.004)
        b.link(bump.inputs["Height"], height)
        bsdf = b.node("ShaderNodeBsdfPrincipled")
        b.link(bsdf.inputs["Base Color"], col)
        b.link(bsdf.inputs["Roughness"], rough_s)
        b.link(bsdf.inputs["Metallic"], metal_s)
        b.link(bsdf.inputs["Normal"], bump.outputs["Normal"])
        emit = {}
        for key_name, sock in (("albedo", col), ("metal", metal_s), ("rough", rough_s)):
            e = b.node("ShaderNodeEmission")
            b.link(e.inputs["Color"], sock)
            emit[key_name] = e
        target = b.node("ShaderNodeTexImage")
        nt.nodes.active = target
        MAT_NODES[name] = dict(out=out, bsdf=bsdf, target=target, **emit)
        nt.links.new(bsdf.outputs[0], out.inputs["Surface"])


def set_bake_output(mode, image):
    for name, n in MAT_NODES.items():
        mat = bpy.data.materials["ct_" + name]
        shader = n["bsdf"] if mode in {"normal", "ao"} else n[mode]
        mat.node_tree.links.new(shader.outputs[0], n["out"].inputs["Surface"])
        n["target"].image = image
        mat.node_tree.nodes.active = n["target"]


# ---------------------------------------------------------------------------------------------
# Baking
# ---------------------------------------------------------------------------------------------


def set_engine(sc, wanted):
    for engine in wanted:
        try:
            sc.render.engine = engine
            return engine
        except TypeError:
            continue
    raise RuntimeError("no render engine of " + ", ".join(wanted))


def new_image(name, size, color_space):
    img = bpy.data.images.get(name)
    if img is not None:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = color_space
    return img


def lod0_meshes(coll):
    """One object per unique mesh, so a shared mesh (wheels) is baked once."""
    seen, out = set(), []
    for ob in coll.objects:
        if ob.type == "MESH" and ob.name.endswith("_LOD0") and ob.data.name not in seen:
            seen.add(ob.data.name)
            out.append(ob)
    return out


def select_only(objs):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def unwrap(objs):
    select_only(objs)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.002, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin=0.003)
    bpy.ops.object.mode_set(mode="OBJECT")


def np_pixels(img):
    import numpy as np

    a = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(-1, 4)


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return mn, mx


def bake_all(asset):
    import numpy as np

    global ASSET_HEIGHT
    sc = bpy.context.scene
    coll = bpy.data.collections[asset.slot]
    set_engine(sc, ("CYCLES",))
    sc.cycles.device = "CPU"
    sc.render.bake.margin = 8
    sc.render.bake.margin_type = "EXTEND"
    sc.frame_set(asset.bake_frame)
    objs = lod0_meshes(coll)
    ASSET_HEIGHT = bounds(objs)[1].z
    unwrap(objs)
    detail_materials(asset.palette)
    size = asset.texture_size
    imgs = {k: new_image(f"{asset.slot}_{k}", size, "sRGB" if k == "albedo" else "Non-Color") for k in ("albedo", "normal", "rough", "metal", "ao")}
    select_only(objs)
    for mode, kind, samples in (("albedo", "EMIT", 4), ("rough", "EMIT", 4), ("metal", "EMIT", 4), ("normal", "NORMAL", 4), ("ao", "AO", 64)):
        sc.cycles.samples = samples
        set_bake_output(mode, imgs[mode])
        kw = {"type": kind, "margin": 8, "use_clear": True, "target": "IMAGE_TEXTURES"}
        if kind == "NORMAL":
            kw["normal_space"] = "TANGENT"
        bpy.ops.object.bake(**kw)

    alb = np_pixels(imgs["albedo"])
    alb[:, :3] = np.clip(alb[:, :3], 30 / 255, 240 / 255)  # physical albedo range
    imgs["albedo"].pixels.foreach_set(alb.ravel())
    orm = new_image(f"{asset.slot}_orm", size, "Non-Color")
    a, r, m = np_pixels(imgs["ao"]), np_pixels(imgs["rough"]), np_pixels(imgs["metal"])
    packed = np.stack([np.clip(a[:, 0], 0.35, 1.0), r[:, 0], m[:, 0], np.ones(len(a), dtype=np.float32)], axis=1)
    orm.pixels.foreach_set(packed.ravel())
    os.makedirs(asset.out, exist_ok=True)
    for key_name, img in (("albedo", imgs["albedo"]), ("normal", imgs["normal"]), ("orm", orm)):
        img.filepath_raw = os.path.join(asset.out, f"{asset.slot}_{key_name}.png")
        img.file_format = "PNG"
        img.save()

    # Ambient occlusion in the vertex colors "Col", never darker than 0.6.
    for ob in objs:
        me = ob.data
        if "Col" not in me.color_attributes:
            me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        me.color_attributes.active_color = me.color_attributes["Col"]
    sc.cycles.samples = 32
    set_bake_output("ao", imgs["ao"])
    bpy.ops.object.bake(type="AO", use_clear=True, target="VERTEX_COLORS")
    for ob in objs:
        attr = ob.data.color_attributes["Col"]
        c = np.empty(len(attr.data) * 4, dtype=np.float32)
        attr.data.foreach_get("color", c)
        c = c.reshape(-1, 4)
        c[:, :3] = 0.6 + 0.4 * c[:, :3]
        c[:, 3] = 1.0
        attr.data.foreach_set("color", c.ravel())
    hero_material(asset, imgs["albedo"], imgs["normal"], orm)
    sc.frame_set(0)
    for k in ("rough", "metal", "ao"):
        bpy.data.images.remove(imgs[k])
    print("bake done:", size, "px")


def gltf_output_group():
    """The node group the glTF exporter reads ambient occlusion from, made by the glTF add-on
    itself so its importer finds every socket it expects."""
    from io_scene_gltf2.blender.com import material_helpers

    name = material_helpers.get_gltf_node_name()
    grp = bpy.data.node_groups.get(name)
    if grp is not None and "Iridescence Factor" not in grp.interface.items_tree:
        bpy.data.node_groups.remove(grp)
        grp = None
    return grp or material_helpers.create_settings_group(name)


def hero_material(asset, albedo, normal, orm):
    mat = bpy.data.materials.get(asset.slot + "_hero") or bpy.data.materials.new(asset.slot + "_hero")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    b = NB(nt)
    out = b.node("ShaderNodeOutputMaterial")
    bsdf = b.node("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    t_alb = b.node("ShaderNodeTexImage", image=albedo)
    t_orm = b.node("ShaderNodeTexImage", image=orm)
    t_nrm = b.node("ShaderNodeTexImage", image=normal)
    sep = b.node("ShaderNodeSeparateColor")
    nmap = b.node("ShaderNodeNormalMap")
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t_orm.outputs["Color"], sep.inputs[0])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nt.links.new(t_nrm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    grp = b.node("ShaderNodeGroup")
    grp.node_tree = gltf_output_group()
    nt.links.new(sep.outputs["Red"], grp.inputs["Occlusion"])
    seen = set()
    for ob in bpy.data.collections[asset.slot].objects:
        if ob.type != "MESH" or ob.data.name in seen:
            continue
        seen.add(ob.data.name)
        ob.data.materials.clear()
        ob.data.materials.append(mat)
        for poly in ob.data.polygons:
            poly.material_index = 0


# ---------------------------------------------------------------------------------------------
# Levels of detail
# ---------------------------------------------------------------------------------------------


def tri_counts(coll):
    tris = {0: 0, 1: 0, 2: 0}
    verts = {0: 0, 1: 0, 2: 0}
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in coll.objects:
        if ob.type != "MESH" or ob.name[-5:-1] != "_LOD":
            continue
        lvl = int(ob.name[-1])
        me = ob.evaluated_get(dg).data
        me.calc_loop_triangles()
        tris[lvl] += len(me.loop_triangles)
        verts[lvl] += len(me.vertices)
    return tris, verts


def make_lods(asset):
    coll = bpy.data.collections[asset.slot]
    for ob in [o for o in coll.objects if o.type == "MESH" and o.name[-5:] in ("_LOD1", "_LOD2")]:
        bpy.data.objects.remove(ob, do_unlink=True)
    t0 = tri_counts(coll)[0][0]
    levels = {lvl: min(1.0, 0.95 * asset.budgets[lvl] / max(t0, 1)) for lvl in (1, 2) if asset.budgets[lvl] > 0}
    done = {}
    for ob in [o for o in coll.objects if o.type == "MESH" and o.name.endswith("_LOD0")]:
        for lvl, ratio in levels.items():
            k = (ob.data.name, lvl)
            if k not in done:
                tmp = bpy.data.objects.new("ct_tmp", ob.data)
                coll.objects.link(tmp)
                mod = tmp.modifiers.new("decimate", "DECIMATE")
                mod.ratio = ratio
                mod.use_collapse_triangulate = True
                dg = bpy.context.evaluated_depsgraph_get()
                me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
                me.name = ob.data.name + f"_lod{lvl}"
                me.validate(clean_customdata=False)
                bpy.data.objects.remove(tmp, do_unlink=True)
                done[k] = me
            lod = bpy.data.objects.new(ob.name.replace("_LOD0", f"_LOD{lvl}"), done[k])
            coll.objects.link(lod)
            lod.parent = ob.parent
            lod.parent_type = ob.parent_type
            lod.matrix_parent_inverse = ob.matrix_parent_inverse.copy()
            for vg in ob.vertex_groups:
                if vg.name not in lod.vertex_groups:
                    lod.vertex_groups.new(name=vg.name)
            for m in ob.modifiers:
                if m.type == "ARMATURE":
                    lod.modifiers.new("armature", "ARMATURE").object = m.object
            mod = lod.modifiers.new("weighted", "WEIGHTED_NORMAL")
            mod.keep_sharp = True
            mod.weight = 80
    print("LOD triangles:", tri_counts(coll)[0], "budgets:", asset.budgets)


def show_lod(asset, level):
    """Shows one level of detail in the viewport and in renders, as the game does."""
    for ob in bpy.data.collections[asset.slot].objects:
        if ob.type == "MESH" and ob.name[-5:-1] == "_LOD":
            hidden = not ob.name.endswith(f"_LOD{level}")
            ob.hide_render = hidden
            ob.hide_set(hidden)


# ---------------------------------------------------------------------------------------------
# Export and check
# ---------------------------------------------------------------------------------------------


def export_glb(asset):
    sc = bpy.context.scene
    coll = bpy.data.collections[asset.slot]
    sc.frame_set(0)
    for ob in coll.objects:  # hidden objects cannot be selected; every level ships
        ob.hide_set(False)
        ob.hide_render = False
    select_only(list(coll.objects))
    path = os.path.join(asset.out, asset.slot + ".glb")
    props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    want = {
        "filepath": path,
        "export_format": "GLB",
        "use_selection": True,
        "use_active_scene": True,
        "export_apply": True,
        "export_yup": True,
        "export_normals": True,
        "export_tangents": True,
        "export_texcoords": True,
        "export_vertex_color": "ACTIVE",
        "export_all_vertex_colors": False,
        "export_materials": "EXPORT",
        "export_cameras": False,
        "export_lights": False,
        "export_skins": True,
        "export_animations": True,
        "export_animation_mode": "ACTIONS",
        "export_merge_animation": "ACTION",
        "export_force_sampling": True,
        "export_draco_mesh_compression_enable": False,
        "export_image_format": "AUTO",
    }
    bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k in props})
    print("exported", path, os.path.getsize(path) // 1024, "KB")
    return path


def check_glb(asset, path):
    """Imports the export into a separate collection, writes report.json, removes the import."""
    sc = bpy.context.scene
    coll = bpy.data.collections.new("ct_check")
    sc.collection.children.link(coll)
    layer = next(lc for lc in bpy.context.view_layer.layer_collection.children if lc.collection == coll)
    bpy.context.view_layer.active_layer_collection = layer
    before = {k: set(getattr(bpy.data, k)) for k in ("actions", "images", "materials", "meshes", "armatures")}
    bpy.ops.import_scene.gltf(filepath=path)
    objs = list(coll.all_objects)
    meshes = [o for o in objs if o.type == "MESH"]
    tris = {0: 0, 1: 0, 2: 0}
    for o in meshes:
        o.data.calc_loop_triangles()
        stem = o.name.split(".")[0]
        if stem[-5:-1] == "_LOD":
            tris[int(stem[-1])] += len(o.data.loop_triangles)
    lod0 = [o for o in meshes if o.name.split(".")[0].endswith("_LOD0")]
    mn, mx = bounds(lod0) if lod0 else (Vector(), Vector())
    new = {k: set(getattr(bpy.data, k)) - v for k, v in before.items()}
    report = {
        "slot": asset.slot,
        "kind": asset.kind,
        "objects": len(objs),
        "meshes": len(meshes),
        "bones": sum(len(o.data.bones) for o in objs if o.type == "ARMATURE"),
        "triangles_per_lod": tris,
        "budgets": list(asset.budgets),
        "within_budget": all(asset.budgets[i] == 0 or tris[i] <= asset.budgets[i] for i in (0, 1, 2)),
        "materials": sorted({m.name.split(".")[0] for m in new["materials"]}),
        "textures": sorted({i.name.split(".")[0] for i in new["images"]}),
        "actions": sorted({a.name.split(".")[0] for a in new["actions"]}),
        "vertex_colors": sorted({o.data.color_attributes.active_color.name for o in meshes if o.data.color_attributes.active_color}),
        "size_xyz_m": [round(v, 3) for v in (mx - mn)],
        "min_z_m": round(mn.z, 3),
        "glb_kb": os.path.getsize(path) // 1024,
        "texture_size": asset.texture_size,
    }
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for k, items in new.items():
        for item in items:
            getattr(bpy.data, k).remove(item)
    bpy.data.collections.remove(coll)
    report["vertices_per_lod"] = tri_counts(bpy.data.collections[asset.slot])[1]
    with open(os.path.join(asset.out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print("reimport:", json.dumps(report))
    return report


# ---------------------------------------------------------------------------------------------
# Renders: comparison with the reference, and final shots
# ---------------------------------------------------------------------------------------------

VIEW_AXES = {
    # camera rotation (degrees), screen right, screen up, camera forward
    "front": ((90, 0, 0), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0))),
    "back": ((90, 0, 180), Vector((-1, 0, 0)), Vector((0, 0, 1)), Vector((0, -1, 0))),
    "right": ((90, 0, -90), Vector((0, -1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))),
    "left": ((90, 0, 90), Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((-1, 0, 0))),
    "top": ((0, 0, 0), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, -1))),
}


def studio(sc):
    """A neutral light like the reference sheets: soft sky and one sun from the front left."""
    world = bpy.data.worlds.get("ct_world") or bpy.data.worlds.new("ct_world")
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.42, 0.45, 0.50, 1.0)
    bg.inputs["Strength"].default_value = 1.0
    sc.world = world
    sun = bpy.data.objects.get("ct_sun")
    if sun is None:
        sun = bpy.data.objects.new("ct_sun", bpy.data.lights.new("ct_sun", "SUN"))
        sc.collection.objects.link(sun)
    sun.data.energy = 3.5
    sun.data.angle = math.radians(8)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    names = [i.identifier for i in type(sc.view_settings).bl_rna.properties["view_transform"].enum_items]
    sc.view_settings.view_transform = "AgX" if "AgX" in names else "Filmic"


def camera(sc, name):
    cam = bpy.data.objects.get(name)
    if cam is None:
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        sc.collection.objects.link(cam)
    cam.data.clip_end = 1000
    return cam


def reference_measure(asset):
    path = os.path.join(asset.out, "reference", "measure.json")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return {p["view"]: p for p in json.load(f)["panels"]}


def render_compare(asset):
    sc = bpy.context.scene
    show_lod(asset, 0)
    set_engine(sc, ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"))
    studio(sc)
    sc.render.film_transparent = True
    g = bpy.data.objects.get("ct_ground")
    if g is not None:
        g.hide_render = True
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.resolution_percentage = 100
    measure = reference_measure(asset)
    folder = os.path.join(asset.out, "compare")
    os.makedirs(folder, exist_ok=True)
    cam = camera(sc, "ct_cam_compare")
    cam.data.type = "ORTHO"
    sc.camera = cam
    done = []
    for view, (mpp, anchor_px, anchor_world) in asset.compare_views.items():
        if view not in measure:
            print("compare: no reference crop for", view)
            continue
        w, h = measure[view]["size"]
        rot, right, up, fwd = VIEW_AXES[view]
        center = Vector(anchor_world) + right * ((w / 2 - anchor_px[0]) * mpp) + up * ((anchor_px[1] - h / 2) * mpp)
        cam.location = center - fwd * 200
        cam.rotation_euler = [math.radians(a) for a in rot]
        cam.data.ortho_scale = max(w, h) * mpp
        sc.render.resolution_x, sc.render.resolution_y = w, h
        sc.render.filepath = os.path.join(folder, f"model-{view}.png")
        bpy.ops.render.render(write_still=True)
        done.append(view)
    compose(asset, done)
    print("compare views:", done)


def load_rgba(path):
    """An image as a bottom-up numpy array (rows, columns, RGBA)."""
    import numpy as np

    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)


def save_rgba(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new("ct_out", w, h, alpha=True)
    img.pixels.foreach_set(arr.astype("float32").ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def compose(asset, views):
    """compare/side-by-side.png (reference left, model right, one row per view) and
    compare/overlay-<view>.png (model at half opacity over the reference)."""
    import numpy as np

    rows = []
    for view in views:
        ref = load_rgba(os.path.join(asset.out, "reference", f"ref-{view}.png"))
        mod = load_rgba(os.path.join(asset.out, "compare", f"model-{view}.png"))
        if mod.shape != ref.shape:
            continue
        bg = np.median(ref[-4:, :, :3].reshape(-1, 3), axis=0)
        alpha = mod[:, :, 3:4]
        flat = np.concatenate([mod[:, :, :3] * alpha + bg * (1 - alpha), np.ones_like(alpha)], axis=2)
        over = ref.copy()
        over[:, :, :3] = ref[:, :, :3] * (1 - 0.5 * alpha) + mod[:, :, :3] * 0.5 * alpha
        save_rgba(over, os.path.join(asset.out, "compare", f"overlay-{view}.png"))
        gap = np.full((ref.shape[0], 6, 4), (0.24, 0.24, 0.24, 1.0), dtype=np.float32)
        rows.append(np.concatenate([ref, gap, flat], axis=1))
    if rows:
        width = max(r.shape[1] for r in rows)
        rows = [np.pad(r, ((0, 0), (0, width - r.shape[1]), (0, 0)), constant_values=0.24) for r in rows]
        sep = np.full((6, width, 4), (0.24, 0.24, 0.24, 1.0), dtype=np.float32)
        sheet = rows[0]
        for r in rows[1:]:
            sheet = np.concatenate([r, sep, sheet], axis=0)  # arrays are bottom up: first view on top
        save_rgba(sheet, os.path.join(asset.out, "compare", "side-by-side.png"))


def aim(cam, target):
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()


def ground(sc):
    g = bpy.data.objects.get("ct_ground")
    if g is None:
        bm = bm_box(-80, 80, -80, 80, -0.02, 0.0)
        me = bpy.data.meshes.new("ct_ground_mesh")
        bm.to_mesh(me)
        bm.free()
        mat = bpy.data.materials.get("ct_ground_mat") or bpy.data.materials.new("ct_ground_mat")
        mat.use_nodes = True
        principled(mat).inputs["Base Color"].default_value = rgba("8C8A86")
        principled(mat).inputs["Roughness"].default_value = 0.9
        me.materials.append(mat)
        g = bpy.data.objects.new("ct_ground", me)
        sc.collection.objects.link(g)
    return g


def principled(mat):
    return next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


GAME_DISTANCE = {"animal": 15, "building": 40, "vehicle": 30, "tree": 30, "character": 12, "prop": 12, "item": 4, "container": 4, "magnet": 4}


def render_final(asset):
    sc = bpy.context.scene
    coll = bpy.data.collections[asset.slot]
    show_lod(asset, 0)
    set_engine(sc, ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"))
    studio(sc)
    sc.render.film_transparent = False
    sc.render.image_settings.color_mode = "RGB"
    g = ground(sc)
    g.hide_render = False
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    folder = os.path.join(asset.out, "renders")
    os.makedirs(folder, exist_ok=True)
    mn, mx = bounds([o for o in coll.objects if o.type == "MESH" and o.name.endswith("_LOD0")])
    c = (mn + mx) / 2
    d = max((mx - mn).length / 2, 0.1) * 2.9
    view = Vector((0.75, -0.9, 0.45)).normalized()
    shots = [
        ("three_quarter", c + view * d, c, 0),
        ("front", c + Vector((0, -1, 0.12)).normalized() * d, c, 0),
        ("left", c + Vector((1, 0, 0.12)).normalized() * d, c, 0),
        ("right", c + Vector((-1, 0, 0.12)).normalized() * d, c, 0),
        ("back_three_quarter", c + Vector((-0.75, 0.9, 0.45)).normalized() * d, c, 0),
        ("top", c + Vector((0.001, 0, 1)) * d, c, 0),
        ("closeup", c + Vector((0.6, -0.8, 0.3)).normalized() * d * 0.45, c, 0),
        ("game_distance", c + Vector((0.75, -0.9, 0.3)).normalized() * GAME_DISTANCE.get(asset.kind, 12), c, 0),
    ]
    for act in bpy.data.actions:
        if act.users:
            start, end = act.frame_range
            shots.append((f"{act.name}_mid", c + view * d * 1.25, c, int((start + end) / 2)))
            shots.append((f"{act.name}_end", c + view * d * 1.25, c, int(end)))
    shots += asset.shots
    cam = camera(sc, "ct_cam_final")
    cam.data.type = "PERSP"
    cam.data.lens = 50
    sc.camera = cam
    for name, loc, target, frame in shots:
        sc.frame_set(frame)
        cam.location = loc
        aim(cam, target)
        sc.render.filepath = os.path.join(folder, name + ".png")
        bpy.ops.render.render(write_still=True)
    sc.frame_set(0)
    g.hide_render = True
    print("renders:", [s[0] for s in shots])


# ---------------------------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------------------------


def parse_stages(stages=None):
    if stages is None:
        argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
        stages = set(argv[argv.index("--stages") + 1].split(",")) if "--stages" in argv else set()
    stages = set(stages)
    if "all" in stages:
        stages |= {"compare", "bake", "lod", "export", "render"}
    return stages


def build_scene(asset):
    global ASSET
    ASSET = asset
    sc, coll = scene_and_collection(asset.slot)
    mats = preview_materials(asset.palette)
    root = make_empty(coll, asset.slot, (0, 0, 0))
    asset.build(coll, mats, root)
    if asset.animate is not None:
        asset.animate(sc)
    sc.frame_set(0)
    print("LOD0 triangles:", tri_counts(coll)[0][0], "budget:", asset.budgets[0])
    return sc, coll


def main(asset, stages=None):
    stages = parse_stages(stages)
    build_scene(asset)
    if "bake" in stages:
        bake_all(asset)
    if "lod" in stages:
        make_lods(asset)
    if "export" in stages:
        check_glb(asset, export_glb(asset))
    if "compare" in stages:
        render_compare(asset)
    if "render" in stages:
        render_final(asset)
