"""Renders the UI thumbnails of decal designs in Blender (run by `src/icons/run.ts`, never by hand).

Usage: blender --background --factory-startup --python render-decals.py -- <jobs.json> <result.json>

A decal sheet (the sticker sheet, C-191) holds several die-cut designs in one texture set. Every
`decal` job draws one design: a flat plane with the design's aspect, its UVs on the design's
rectangle of the sheet, and the sheet's albedo (alpha is the die cut), normal (the raised vinyl
edge), and ORM maps. It stands in the same studio as the models of `render-icons.py`: transparent
background, a soft key light, a fill and a rim, the camera at the job's azimuth, elevation and
focal length, framed on the plane with a fixed margin. The view transform is Filmic with a medium
high contrast look, like the asset previews (ADR 0007). The largest size is rendered, written as
WebP, and the smaller sizes are scaled from the same pixels.

This script is separate from `render-icons.py` so that each script keys only its own pictures:
a change here never draws the models again. Nothing here is random: the same inputs give the
same pixels.
"""

import json
import math
import os
import sys
import traceback

import bpy
from mathutils import Vector

# The design's height in meters: a car sticker about the size of a hand.
DECAL_HEIGHT = 0.3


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

    world = bpy.data.worlds.new("icon_world")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.62, 0.64, 0.66, 1.0)
    background.inputs[1].default_value = 0.55
    scene.world = world
    return scene


def load_image(path, color):
    image = bpy.data.images.load(path, check_existing=True)
    image.colorspace_settings.name = "sRGB" if color else "Non-Color"
    return image


def decal_material(textures):
    material = bpy.data.materials.new("decal")
    material.use_nodes = True
    if hasattr(material, "surface_render_method"):
        material.surface_render_method = "DITHERED"
    elif hasattr(material, "blend_method"):
        material.blend_method = "HASHED"
    tree = material.node_tree
    principled = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    albedo = tree.nodes.new("ShaderNodeTexImage")
    albedo.image = load_image(textures["albedo"], True)
    albedo.extension = "CLIP"
    tree.links.new(albedo.outputs["Color"], principled.inputs["Base Color"])
    tree.links.new(albedo.outputs["Alpha"], principled.inputs["Alpha"])

    orm = tree.nodes.new("ShaderNodeTexImage")
    orm.image = load_image(textures["orm"], False)
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(orm.outputs["Color"], split.inputs["Color"])
    tree.links.new(split.outputs[1], principled.inputs["Roughness"])
    tree.links.new(split.outputs[2], principled.inputs["Metallic"])

    normal = tree.nodes.new("ShaderNodeTexImage")
    normal.image = load_image(textures["normal"], False)
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(normal.outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], principled.inputs["Normal"])
    return material


def decal_plane(job):
    """The design as an upright plane facing the front (-Y), UVs on its rectangle of the sheet."""
    u0, v0, u1, v1 = job["uv"]
    height = DECAL_HEIGHT
    width = height * job["aspect"]
    corners = [
        (-width / 2.0, 0.0, 0.0),
        (width / 2.0, 0.0, 0.0),
        (width / 2.0, 0.0, height),
        (-width / 2.0, 0.0, height),
    ]
    mesh = bpy.data.meshes.new("decal")
    mesh.from_pydata(corners, [], [(0, 1, 2, 3)])
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for loop, uv in zip(mesh.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        uv_layer.data[loop.index].uv = uv
    mesh.materials.append(decal_material(job["textures"]))
    plane = bpy.data.objects.new("decal", mesh)
    bpy.context.scene.collection.objects.link(plane)
    return [Vector(corner) for corner in corners]


def view_basis(azimuth_deg, elevation_deg):
    """Toward the eye from the subject, the eye's right, and its up (as in `render-icons.py`)."""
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
    return toward, right, up


def frame(camera, points, toward, right, up, aspect, margin):
    """Places the camera on `toward` so every point fits with `margin`, centered."""
    tan_x = (camera.data.sensor_width / 2.0) / camera.data.lens
    tan_y = tan_x / aspect
    usable = 1.0 - 2.0 * margin
    center = sum(points, Vector()) / len(points)
    distance = 0.0
    for _ in range(4):
        distance = max(
            max(
                abs((point - center).dot(right)) / (tan_x * usable) + (point - center).dot(toward),
                abs((point - center).dot(up)) / (tan_y * usable) + (point - center).dot(toward),
            )
            for point in points
        )
        eye = center + toward * distance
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
    camera.rotation_euler = (-toward).to_track_quat("-Z", "Y").to_euler()
    return center


def add_area(name, location, target, energy, size):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.size = size
    light = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(light)
    light.location = location
    light.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler()


def studio_lights(center, radius, toward, right, up):
    """Key from the upper left of the eye, fill from the right, rim from behind and above."""
    reach = radius * 6.0

    def place(side, lift, back):
        return center + (right * side + up * lift + toward * back).normalized() * reach

    scale = reach * reach
    add_area("key", place(-0.9, 0.9, 0.7), center, 9.0 * scale, reach * 0.6)
    add_area("fill", place(1.0, 0.15, 0.8), center, 3.0 * scale, reach * 0.9)
    add_area("rim", place(0.3, 0.8, -1.0), center, 7.0 * scale, reach * 0.5)


def render_decal(job):
    scene = reset_scene()
    points = decal_plane(job)
    view = job["camera"]
    width, height = job["size"]
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    data = bpy.data.cameras.new("icon_camera")
    data.lens = view["lens"]
    data.sensor_fit = "HORIZONTAL"
    data.sensor_width = 36.0
    data.clip_start = 0.01
    data.clip_end = 100.0
    camera = bpy.data.objects.new("icon_camera", data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    toward, right, up = view_basis(view["azimuth"], view["elevation"])
    center = frame(camera, points, toward, right, up, width / height, view["margin"])
    radius = max((point - center).length for point in points)
    studio_lights(center, radius, toward, right, up)
    return scene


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
            if job["kind"] != "decal":
                raise RuntimeError(f"render-decals.py draws decal jobs only, not {job['kind']}.")
            files = write_sizes(render_decal(job), job, settings)
            results.append({"id": job["id"], "ok": True, "files": files})
            print(f"icon {job['id']}: done", flush=True)
        except Exception as error:  # noqa: BLE001 - one failed icon must not stop the others
            traceback.print_exc()
            results.append({"id": job["id"], "ok": False, "error": str(error)})
            print(f"icon {job['id']}: failed: {error}", flush=True)
        with open(result_file, "w", encoding="utf-8") as handle:
            json.dump({"results": results}, handle, indent=2)


main()
