"""Renders the UI thumbnails of Deep Pull in Blender (run by `src/icons/run.ts`, never by hand).

Usage: blender --background --factory-startup --python render-icons.py -- <jobs.json> <result.json>

The jobs file is written by the asset pipeline (`src/icons/subjects.ts` decides what is drawn and
with which camera). Every job renders one picture at the largest size, writes it as WebP, then
writes the smaller sizes from the same pixels, so the sizes always match.

- `model`: one source GLB in a studio: transparent background, a soft key light, a fill and a
  rim, the camera at a fixed azimuth, elevation and focal length per category, and the distance
  that frames the model's evaluated vertices with a fixed margin. Only LOD0 is drawn; objects
  named in `hide` (and their children) and loose objects outside the model's root are left out.
  `textures` swaps the hero texture set (paint finishes, magnet skins); `pose` picks an action
  of the armature at its first frame (animals stand in their idle pose); `light` lifts the
  exposure or scales the key, fill, and rim of one subject that would read too dark.
- `lake`: the location ground with every placement of its layout and its water outline, under a
  sky, seen from behind the fishing spot across the water.

The view transform is Filmic with a medium high contrast look, like the asset previews (ADR
0007), so a thumbnail reads like the model in the game. Nothing here is random: the same inputs
give the same pixels.
"""

import json
import math
import os
import re
import sys
import traceback

import bpy
import bmesh
from mathutils import Matrix, Vector

LOD_TAIL = re.compile(r"_LOD[1-9]$", re.IGNORECASE)

# The pale blue of the air at the horizon: the sky's lowest color and the far ground's haze.
HAZE = (0.66, 0.78, 0.90)


# Scene setup.


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    eevee = scene.eevee
    for name, value in (("taa_render_samples", 64), ("use_shadows", True)):
        if hasattr(eevee, name):
            setattr(eevee, name, value)
    if hasattr(eevee, "use_raytracing"):
        eevee.use_raytracing = False
    for view, look in (("Filmic", "Medium High Contrast"), ("Filmic", "Filmic - Medium High Contrast")):
        try:
            scene.view_settings.view_transform = view
            scene.view_settings.look = look
            break
        except TypeError:
            continue
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    return scene


def world_color(scene, color, strength):
    world = bpy.data.worlds.new("icon_world")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (*color, 1.0)
    background.inputs[1].default_value = strength
    scene.world = world


def world_sky(scene, horizon, zenith, strength):
    """A sky that runs from the horizon color to the zenith color with the view height."""
    world = bpy.data.worlds.new("icon_sky")
    world.use_nodes = True
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == "BACKGROUND")
    coords = tree.nodes.new("ShaderNodeTexCoord")
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (*horizon, 1.0)
    ramp.color_ramp.elements[1].position = 0.3
    ramp.color_ramp.elements[1].color = (*zenith, 1.0)
    tree.links.new(coords.outputs["Generated"], split.inputs[0])
    tree.links.new(split.outputs["Z"], ramp.inputs[0])
    tree.links.new(ramp.outputs[0], background.inputs[0])
    background.inputs[1].default_value = strength
    scene.world = world


def add_light(kind, name, location, target, energy, size=None, color=(1.0, 1.0, 1.0)):
    data = bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = color
    if size is not None and kind == "AREA":
        data.size = size
    if kind == "SUN" and size is not None:
        data.angle = size
    light = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(light)
    light.location = location
    look_at(light, target)
    return light


def look_at(obj, target):
    direction = Vector(target) - Vector(obj.location)
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def new_camera(lens, sensor=36.0):
    data = bpy.data.cameras.new("icon_camera")
    data.lens = lens
    data.sensor_fit = "HORIZONTAL"
    data.sensor_width = sensor
    data.clip_start = 0.01
    data.clip_end = 2000.0
    camera = bpy.data.objects.new("icon_camera", data)
    bpy.context.scene.collection.objects.link(camera)
    bpy.context.scene.camera = camera
    return camera


# Models.


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [obj for obj in bpy.data.objects if obj not in before]


def ancestors(obj):
    chain = []
    parent = obj.parent
    while parent is not None:
        chain.append(parent)
        parent = parent.parent
    return chain


def keep_model(objects, hide):
    """Removes LOD1 and lower, hidden parts, and loose objects beside the model's root."""
    roots = [obj for obj in objects if obj.parent is None and obj.children]
    removed = []
    for obj in objects:
        family = [obj, *ancestors(obj)]
        top = family[-1]
        loose = bool(roots) and top not in roots
        lower_lod = any(LOD_TAIL.search(member.name) for member in family)
        hidden = any(member.name.endswith(tail) for member in family for tail in hide)
        if loose or lower_lod or hidden:
            removed.append(obj)
    for obj in removed:
        bpy.data.objects.remove(obj, do_unlink=True)
    return [obj for obj in objects if obj not in removed]


def solid_materials():
    """Blended materials draw dithered: the glTF importer's blend sorting shows interiors."""
    for material in bpy.data.materials:
        if hasattr(material, "surface_render_method"):
            material.surface_render_method = "DITHERED"
        elif hasattr(material, "blend_method") and material.blend_method == "BLEND":
            material.blend_method = "HASHED"


def apply_pose(objects, action_name):
    """Poses the armature at the first frame of the action; without it, the rest pose."""
    action = bpy.data.actions.get(action_name)
    if action is None:
        print(f"note: no action {action_name}, drawing the rest pose", flush=True)
        clear_animation(objects)
        return
    for obj in objects:
        if obj.type != "ARMATURE":
            continue
        if obj.animation_data is None:
            obj.animation_data_create()
        obj.animation_data.action = action
        if hasattr(obj.animation_data, "action_slot") and action.slots:
            obj.animation_data.action_slot = action.slots[0]
        bpy.context.scene.frame_set(int(action.frame_range[0]))
        return
    raise RuntimeError("The model has no armature to pose.")


def clear_animation(objects):
    for obj in objects:
        if obj.animation_data is not None:
            obj.animation_data.action = None
    bpy.context.scene.frame_set(0)


def swap_textures(textures):
    """Replaces the images of the hero texture set by suffix (`_albedo`, `_normal`, `_orm`)."""
    image_nodes = [
        node
        for material in bpy.data.materials
        if material.use_nodes
        for node in material.node_tree.nodes
        if node.type == "TEX_IMAGE" and node.image is not None
    ]
    for suffix in ("albedo", "normal", "orm"):
        path = textures.get(suffix)
        if path is None:
            continue
        # The GLB's images are packed: the nodes get a new image instead of a new file path.
        targets = [node for node in image_nodes if node.image.name.endswith(f"_{suffix}")]
        if not targets:
            raise RuntimeError(f"The model has no _{suffix} image to replace.")
        replacement = bpy.data.images.load(path, check_existing=True)
        replacement.colorspace_settings.name = targets[0].image.colorspace_settings.name
        for node in targets:
            node.image = replacement
    emissive = textures.get("emissive")
    if emissive is None:
        return
    image = bpy.data.images.load(emissive)
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        nodes = material.node_tree.nodes
        principled = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
        if principled is None:
            continue
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        material.node_tree.links.new(node.outputs["Color"], principled.inputs["Emission Color"])
        principled.inputs["Emission Strength"].default_value = 1.5


def evaluated_points(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        matrix = evaluated.matrix_world
        points.extend(matrix @ vertex.co for vertex in mesh.vertices)
        evaluated.to_mesh_clear()
    if not points:
        raise RuntimeError("The model has no mesh to draw.")
    return points


def view_basis(azimuth_deg, elevation_deg, roll_deg=0.0):
    """Unit vectors: toward the eye from the model, the eye's right, and its up.

    Azimuth 0 looks at the model's front (Blender -Y, the glTF +Z front); positive azimuths move
    the eye toward the model's left side (+X), as a three-quarter view of the front left. A roll
    turns the picture counterclockwise about the view axis, so a long subject seen from the side
    can lie across the diagonal of the square.
    """
    azimuth = math.radians(azimuth_deg)
    elevation = math.radians(elevation_deg)
    toward = Vector(
        (
            math.sin(azimuth) * math.cos(elevation),
            -math.cos(azimuth) * math.cos(elevation),
            math.sin(elevation),
        )
    )
    right = Vector((0.0, 0.0, 1.0)).cross(toward).normalized()
    up = toward.cross(right).normalized()
    if roll_deg != 0.0:
        roll = math.radians(roll_deg)
        right, up = (
            right * math.cos(roll) - up * math.sin(roll),
            up * math.cos(roll) + right * math.sin(roll),
        )
    return toward, right, up


def frame_points(camera, points, toward, right, up, aspect, margin):
    """Places the camera on `toward` so every point fits with `margin` and sits centered."""
    tan_x = (camera.data.sensor_width / 2.0) / camera.data.lens
    tan_y = tan_x / aspect
    usable = 1.0 - 2.0 * margin
    center = sum(points, Vector()) / len(points)
    for _ in range(4):
        distance = 0.0
        for point in points:
            offset = point - center
            depth = offset.dot(toward)
            distance = max(
                distance,
                abs(offset.dot(right)) / (tan_x * usable) + depth,
                abs(offset.dot(up)) / (tan_y * usable) + depth,
            )
        eye = center + toward * distance
        # Re-center on the projected extents, so a long model is not pushed to one side.
        xs, ys = [], []
        for point in points:
            offset = point - eye
            depth = -offset.dot(toward)
            xs.append(offset.dot(right) / depth)
            ys.append(offset.dot(up) / depth)
        mid_x = (min(xs) + max(xs)) / 2.0
        mid_y = (min(ys) + max(ys)) / 2.0
        if abs(mid_x) < 1e-4 and abs(mid_y) < 1e-4:
            break
        center = center + (right * mid_x + up * mid_y) * distance
    camera.location = center + toward * distance
    if abs(right.z) < 1e-9:
        camera.rotation_euler = (-toward).to_track_quat("-Z", "Y").to_euler()
    else:
        # A rolled view: the camera's own axes are the eye's right, up, and back (toward).
        camera.rotation_euler = Matrix((right, up, toward)).transposed().to_euler()
    return center, distance


def studio_lights(center, radius, toward, right, up, light):
    """Key from the upper left of the eye, fill from the right, rim from behind and above.

    `light` scales each lamp (`key`, `fill`, `rim`, default 1) for a subject that the shared
    studio draws too dark to read on the UI's dark panels (a black ore, a dark rusted wedge).
    """
    reach = radius * 6.0

    def place(side, lift, back):
        return center + (right * side + up * lift + toward * back).normalized() * reach

    scale = reach * reach
    key, fill, rim = (light.get(name, 1.0) for name in ("key", "fill", "rim"))
    add_light("AREA", "key", place(-0.9, 0.9, 0.7), center, 9.0 * key * scale, size=reach * 0.6)
    add_light("AREA", "fill", place(1.0, 0.15, 0.8), center, 3.0 * fill * scale, size=reach * 0.9)
    add_light("AREA", "rim", place(0.3, 0.8, -1.0), center, 7.0 * rim * scale, size=reach * 0.5)


def render_model(job, settings):
    scene = reset_scene()
    world_color(scene, (0.62, 0.64, 0.66), 0.55)
    objects = import_glb(job["source"])
    objects = keep_model(objects, job.get("hide", []))
    solid_materials()
    if job.get("textures"):
        swap_textures(job["textures"])
    if job.get("pose"):
        apply_pose(objects, job["pose"])
    else:
        clear_animation(objects)

    view = job["camera"]
    width, height = job["size"]
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    camera = new_camera(view["lens"])
    toward, right, up = view_basis(view["azimuth"], view["elevation"], view.get("roll", 0.0))
    points = evaluated_points(objects)
    center, _ = frame_points(camera, points, toward, right, up, width / height, view["margin"])
    radius = max((point - center).length for point in points)
    light = job.get("light", {})
    scene.view_settings.exposure = light.get("exposure", 0.0)
    studio_lights(center, radius, toward, right, up, light)
    return scene


# Lakes.


def import_into(collection_name, path):
    collection = bpy.data.collections.new(collection_name)
    bpy.context.scene.collection.children.link(collection)
    layer = bpy.context.view_layer.layer_collection.children[collection.name]
    bpy.context.view_layer.active_layer_collection = layer
    objects = import_glb(path)
    objects = keep_model(objects, [])
    clear_animation(objects)
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection
    return collection


def water_mesh(outline, level):
    mesh = bpy.data.meshes.new("water")
    shape = bmesh.new()
    verts = [shape.verts.new((-across, -toward, level)) for across, toward in outline]
    shape.faces.new(verts)
    bmesh.ops.triangulate(shape, faces=shape.faces[:])
    shape.to_mesh(mesh)
    shape.free()
    material = bpy.data.materials.new("water")
    material.use_nodes = True
    principled = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    principled.inputs["Base Color"].default_value = (0.020, 0.075, 0.080, 1.0)
    principled.inputs["Roughness"].default_value = 0.06
    principled.inputs["IOR"].default_value = 1.33
    mesh.materials.append(material)
    water = bpy.data.objects.new("water", mesh)
    bpy.context.scene.collection.objects.link(water)


def outer_ground(radius, color, haze):
    """Ground beyond the location disc, so the far edge never shows the sky below the horizon.

    It fades into the haze color with distance, like air over open country.
    """
    mesh = bpy.data.meshes.new("outer_ground")
    shape = bmesh.new()
    segments = 128
    inner, outer = [], []
    for index in range(segments):
        angle = 2.0 * math.pi * index / segments
        direction = Vector((math.cos(angle), math.sin(angle), 0.0))
        # A little inside the disc's flat rim, a little under it: no gap and no z fighting.
        inner.append(shape.verts.new(direction * (radius - 0.5) + Vector((0.0, 0.0, -0.03))))
        outer.append(shape.verts.new(direction * radius * 14.0 + Vector((0.0, 0.0, -0.03))))
    for index in range(segments):
        following = (index + 1) % segments
        shape.faces.new((inner[index], inner[following], outer[following], outer[index]))
    shape.to_mesh(mesh)
    shape.free()
    plane = bpy.data.objects.new("outer_ground", mesh)
    bpy.context.scene.collection.objects.link(plane)
    material = bpy.data.materials.new("outer_ground")
    material.use_nodes = True
    principled = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    tree = material.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    reach = tree.nodes.new("ShaderNodeVectorMath")
    reach.operation = "LENGTH"
    fade = tree.nodes.new("ShaderNodeMapRange")
    fade.inputs["From Min"].default_value = radius * 1.2
    fade.inputs["From Max"].default_value = radius * 6.0
    mix = tree.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (*color, 1.0)
    mix.inputs["B"].default_value = (*haze, 1.0)
    tree.links.new(coords.outputs["Object"], reach.inputs[0])
    tree.links.new(reach.outputs["Value"], fade.inputs["Value"])
    tree.links.new(fade.outputs["Result"], mix.inputs["Factor"])
    tree.links.new(mix.outputs["Result"], principled.inputs["Base Color"])
    principled.inputs["Roughness"].default_value = 0.95
    plane.data.materials.append(material)


def render_lake(job, settings):
    scene = reset_scene()
    scene.render.film_transparent = False
    world_sky(scene, HAZE, (0.22, 0.42, 0.78), 1.0)
    with open(job["layout"], encoding="utf-8") as handle:
        layout = json.load(handle)

    ground = import_into("ground", job["ground"])
    del ground
    parts = {}
    for asset, path in job["parts"].items():
        collection = import_into(f"part_{asset}", path)
        bpy.context.scene.collection.children.unlink(collection)
        parts[asset] = collection
    for index, placement in enumerate(layout["placements"]):
        collection = parts.get(placement["asset"])
        if collection is None:
            continue
        holder = bpy.data.objects.new(f"placement_{index}", None)
        holder.instance_type = "COLLECTION"
        holder.instance_collection = collection
        holder.location = (-placement["across"], -placement["toward"], placement.get("up", 0.0))
        holder.rotation_euler = (0.0, 0.0, placement.get("rotationY", 0.0) + math.pi)
        holder.scale = (placement.get("scale", 1.0),) * 3
        bpy.context.scene.collection.objects.link(holder)
    water_mesh(layout["water"]["outline"], layout["water"]["level"])
    outer_ground(75.0, job["outerGround"], HAZE)
    solid_materials()

    view = job["camera"]
    width, height = job["size"]
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    camera = new_camera(view["lens"])
    spot = layout["fishingSpot"]
    spot_at = Vector((-spot["across"], -spot["toward"], spot.get("up", 0.0)))
    # Eye and target are offsets from the fishing spot in the location frame (Blender axes):
    # +Y runs back toward the landing, -Y across the water to the far shore.
    camera.location = spot_at + Vector(view["eye"])
    look_at(camera, spot_at + Vector(view["target"]))

    sun = math.radians(view["sunAzimuth"])
    sun_at = Vector((math.sin(sun), math.cos(sun), math.tan(math.radians(view["sunElevation"]))))
    add_light("SUN", "sun", sun_at * 100.0, (0.0, 0.0, 0.0), 3.6, size=math.radians(2.0),
              color=(1.0, 0.96, 0.9))
    return scene


# Output.


def write_sizes(scene, job, settings):
    """Renders once at the largest size and writes every size as WebP from those pixels."""
    folder = os.path.join(settings["out"], job["group"])
    os.makedirs(folder, exist_ok=True)
    staging = os.path.join(settings["staging"], f"{job['id']}.png")
    scene.render.filepath = staging
    bpy.ops.render.render(write_still=True)
    written = []
    width, height = job["size"]
    for scale in settings["scales"]:
        image = bpy.data.images.load(staging, check_existing=False)
        target_w = round(width * scale)
        target_h = round(height * scale)
        if (target_w, target_h) != tuple(image.size):
            image.scale(target_w, target_h)
        path = os.path.join(folder, f"{job['id']}-{target_w}.webp")
        image.file_format = "WEBP"
        image.save(filepath=path, quality=settings["quality"])
        bpy.data.images.remove(image)
        written.append({"path": path, "width": target_w, "height": target_h})
    os.remove(staging)
    return written


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    jobs_file, result_file = argv[0], argv[1]
    with open(jobs_file, encoding="utf-8") as handle:
        plan = json.load(handle)
    settings = plan["settings"]
    os.makedirs(settings["staging"], exist_ok=True)
    results = []
    for job in plan["jobs"]:
        try:
            scene = render_lake(job, settings) if job["kind"] == "lake" else render_model(job, settings)
            files = write_sizes(scene, job, settings)
            results.append({"id": job["id"], "ok": True, "files": files})
            print(f"icon {job['id']}: done", flush=True)
        except Exception as error:  # noqa: BLE001 - one failed icon must not stop the others
            traceback.print_exc()
            results.append({"id": job["id"], "ok": False, "error": str(error)})
            print(f"icon {job['id']}: failed: {error}", flush=True)
        with open(result_file, "w", encoding="utf-8") as handle:
            json.dump({"results": results}, handle, indent=2)


main()
