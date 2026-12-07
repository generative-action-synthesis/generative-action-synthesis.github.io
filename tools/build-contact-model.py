"""Export the Tianji right wrist and Wuji Hand v1 visuals from a local URDF."""
import argparse
import json
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree

import fast_simplification
import numpy as np
import trimesh


def vector(node, key, default):
    value = node.get(key, default) if node is not None else default
    return [float(part) for part in value.split()]


def transform(element):
    origin = element.find("origin")
    return {"xyz": vector(origin, "xyz", "0 0 0"), "rpy": vector(origin, "rpy", "0 0 0")}


def build(urdf, target):
    robot = ElementTree.parse(urdf)
    children = defaultdict(list)
    for joint in robot.findall("joint"):
        children[joint.find("parent").get("link")].append(joint)

    root = "Link5_R"
    stack = [root]
    links, joints, parts = {}, [], bytearray()
    triangle_count = 0
    xml_links = {link.get("name"): link for link in robot.findall("link")}
    while stack:
        name = stack.pop()
        link = xml_links[name]
        links[name] = []
        for visual in link.findall("visual"):
            # Each Wuji tip mesh duplicates its distal link in the tip frame.
            if name.endswith("_tip_link"):
                continue
            shape = visual.find("geometry/mesh")
            if shape is None:
                continue
            path = urdf.parent / shape.get("filename")
            mesh = trimesh.load_mesh(path, process=True)
            vertices = np.asarray(mesh.vertices)
            faces = np.asarray(mesh.faces)
            if name in {"right_hand_finger1_link4", "right_hand_finger2_link4"}:
                budget = len(faces)  # Preserve the calibrated pad surfaces.
            else:
                budget = 4600 if name.startswith("Link") else 1850
            if len(faces) > budget:
                vertices, faces = fast_simplification.simplify(vertices, faces, target_count=budget)
            scale = np.asarray(vector(shape, "scale", "1 1 1"))
            points = np.asarray(vertices * scale, dtype="<f4")
            indices = np.asarray(faces.reshape(-1), dtype="<u2")
            links[name].append({
                **transform(visual), "offset": len(parts), "vertices": len(points),
                "indices": len(indices),
            })
            parts.extend(points.tobytes())
            parts.extend(indices.tobytes())
            parts.extend(b"\0" * (-len(parts) % 4))
            triangle_count += len(faces)
        for joint in children[name]:
            child = joint.find("child").get("link")
            if "camera" in child:
                continue
            limits = joint.find("limit")
            joints.append({
                "name": joint.get("name"),
                "parent": name,
                "child": child,
                "type": joint.get("type"),
                "axis": vector(joint.find("axis"), "xyz", "0 0 1"),
                "limits": [float(limits.get(key)) for key in ("lower", "upper")] if limits is not None else None,
                **transform(joint),
            })
            stack.append(child)
    target.mkdir(parents=True, exist_ok=True)
    (target / "contact-model.json").write_text(
        json.dumps({"root": root, "links": links, "joints": joints}, separators=(",", ":"))
    )
    (target / "contact-mesh.bin").write_bytes(parts)
    print(f"Exported {len(links)} links and {triangle_count} triangles.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("urdf", type=Path)
    parser.add_argument("target", type=Path)
    arguments = parser.parse_args()
    build(arguments.urdf, arguments.target)
