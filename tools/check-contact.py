"""Check the website pinch and approach against the original URDF colliders."""

import argparse
import json
from pathlib import Path
from xml.etree import ElementTree as ET

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation


def frame(origin):
    xyz = origin.get("xyz", "0 0 0") if origin is not None else "0 0 0"
    rpy = origin.get("rpy", "0 0 0") if origin is not None else "0 0 0"
    x, y, z, w = Rotation.from_euler("xyz", np.fromstring(rpy, sep=" ")).as_quat()
    return {"pos": xyz, "quat": f"{w} {x} {y} {z}"}


def build_fixture(urdf, tube):
    source = ET.parse(urdf)
    links = {link.get("name"): link for link in source.findall("link")}
    children = {}
    for joint in source.findall("joint"):
        children.setdefault(joint.find("parent").get("link"), []).append(joint)

    xml = ET.Element("mujoco")
    ET.SubElement(xml, "compiler", angle="radian")
    ET.SubElement(xml, "option", gravity="0 0 0")
    assets = ET.SubElement(xml, "asset")
    scene = ET.SubElement(xml, "worldbody")

    def add_link(name, parent, joint=None):
        origin = joint.find("origin") if joint is not None else None
        body = ET.SubElement(parent, "body", name=name, **frame(origin))
        if joint is not None and joint.get("type") == "revolute":
            limit = joint.find("limit")
            ET.SubElement(
                body, "joint", name=joint.get("name"), type="hinge",
                axis=joint.find("axis").get("xyz"),
                range=f"{limit.get('lower')} {limit.get('upper')}",
            )
            ET.SubElement(
                body, "inertial", pos="0 0 0", mass="0.01", diaginertia="0.000002 0.000002 0.000002"
            )

        for index, collider in enumerate(links[name].findall("collision")):
            mesh = collider.find("geometry/mesh")
            if mesh is None:
                continue
            label = f"{name}-{index}"
            ET.SubElement(
                assets, "mesh", name=label, file=str(urdf.parent / mesh.get("filename")),
                scale=mesh.get("scale", "1 1 1"),
            )
            ET.SubElement(body, "geom", name=label, type="mesh", mesh=label, **frame(collider.find("origin")))

        for child in children.get(name, []):
            child_name = child.find("child").get("link")
            # The tip meshes duplicate the terminal phalanges in the supplied URDF.
            if not child_name.endswith("_tip_link") and "camera" not in child_name:
                add_link(child_name, body, child)

    add_link("right_hand_palm_link", scene)
    cylinder = ET.SubElement(scene, "body", name="tube")
    ET.SubElement(cylinder, "freejoint", name="tube_free")
    ET.SubElement(
        cylinder, "geom", name="tube", type="cylinder",
        size=f"{tube['radius']} {tube['length'] / 2}",
        quat="0.707106781 0.707106781 0 0",
    )
    return mujoco.MjModel.from_xml_string(ET.tostring(xml, encoding="unicode"))


def check_fixture(model, calibration):
    data = mujoco.MjData(model)
    tube = model.geom("tube").id
    pads = [model.geom(f"right_hand_finger{i}_link4-0").id for i in (1, 2)]
    other_links = [i for i in range(model.ngeom) if i not in (*pads, tube)]
    tube_address = model.joint("tube_free").qposadr[0]
    joints = [model.joint(f"right_hand_finger{i}_joint{j}") for i in range(1, 6) for j in range(1, 5)]
    addresses = [joint.qposadr[0] for joint in joints]
    bounds = model.jnt_range[[joint.id for joint in joints]]
    center = np.array(calibration["tube"]["center"])
    approach = np.array(calibration["approach"])
    opened = np.array(calibration["openPose"]).ravel()
    state = np.array(calibration["pose"]).ravel()
    command = np.array(calibration["commandPose"]).ravel()

    def place(angles, position):
        data.qpos[addresses] = angles
        data.qpos[tube_address:tube_address + 7] = [*position, 1, 0, 0, 0]
        mujoco.mj_forward(model, data)

    def distance(link, points=None):
        return mujoco.mj_geomDistance(model, data, link, tube, .3, points)

    for pose in (opened, state, command):
        assert np.all((pose >= bounds[:, 0]) & (pose <= bounds[:, 1])), "Joint limits exceeded"

    place(state, center)
    pad_distances = []
    witnesses = []
    for pad in pads:
        points = np.zeros(6)
        pad_distances.append(distance(pad, points))
        witnesses.append(points[3:])
    assert np.allclose(pad_distances, -.0001, atol=.000025), "Thumb and index must both meet the tube"
    assert np.allclose(witnesses, calibration["contacts"], atol=.00005), "Website markers differ from collision points"
    radial = (np.array(witnesses) - center)[:, [0, 2]]
    radial /= np.linalg.norm(radial, axis=1, keepdims=True)
    assert radial[0] @ radial[1] < -.85, "The pads should meet opposite sides of the tube"
    side_clearance = min(distance(link) for link in other_links)
    assert side_clearance > 0, "An unrelated link touches the tube"

    precontact_clearance = float("inf")
    for fraction in np.linspace(0, .99, 100):
        # Moving the tube relative to the wrist is equivalent to the browser moving the wrist.
        place(opened + fraction * (state - opened), center - (1 - fraction) * approach)
        precontact_clearance = min(precontact_clearance, *(distance(link) for link in [*pads, *other_links]))
    assert precontact_clearance > 0, "The tube intersects the hand before the pinch"

    place(command, center)
    command_depths = [distance(pad) for pad in pads]
    assert all(depth < -.002 for depth in command_depths), "Command targets should close beyond the blocked state"

    print("Thumb and index distances (mm)", np.round(np.array(pad_distances) * 1000, 3))
    print("Other hand links at contact (min mm)", round(side_clearance * 1000, 3))
    print("Approach at 100 sample poses (min mm)", round(precontact_clearance * 1000, 3))
    print("Command target distances (mm)", np.round(np.array(command_depths) * 1000, 3))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("urdf", type=Path)
    parser.add_argument("calibration", type=Path)
    args = parser.parse_args()
    calibration = json.loads(args.calibration.read_text())
    check_fixture(build_fixture(args.urdf.resolve(), calibration["tube"]), calibration)
