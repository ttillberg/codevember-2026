# A honeybee worker, built parametrically, with every pose baked into a morph target, for public/bee.glb.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py             # build and export
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py -- render   # and process/bee-*.png
#
# How it is made. Everything is written in the page's axes (centimetres, Y up, facing +Z, +X the bee's left,
# origin in the middle of the thorax) and turned into Blender's (Z up, facing -Y) on the way in.
#   1. The body is a pile of closed shells that overlap, as an insect's is: lofts along a path with an ellipse
#      at each point. Nothing is fused. Each shell is rigid on one bone of a small rig that lives only here.
#   2. A morph target is that rig posed (a rotation per bone, about its joint) and the difference to the rest
#      written down per vertex. The file has no skeleton: the page only mixes targets.
#   3. A target is linear, a rotation is not: halfway to a 60 degree target a limb is 13 % short. So anything
#      that swings both ways gets a target each way (fwd and back, up and down), never one driven negative,
#      and the one that may be (wing twist) is a shear and not a rotation.
#
# The rest pose: standing, wings spread flat, mouth shut, tongue folded away.
#
# In the file: one mesh, a primitive per material (body, wing, eye, all white, the tone is in COLOR_0, linear),
# `_FUR` a float per vertex (how much hair grows there, 1 on the thorax), and the targets, by name:
#   leg_{f,m,h}{l,r}_{fwd,back,lift}   a leg swung about its hip, or its foot picked up       legs_tuck  flight
#   wing_{l,r}_{up,down,twist,fold}    the stroke, the pitch of the blade, folded over the back
#   abdomen_{down,up,left,right,stretch}
#   head_{left,right,up,down,tilt_l,tilt_r}   antenna_{l,r}_{up,down,out}   mandibles_open   tongue_out

import bpy, json, math, os, struct, sys
import numpy as np
from types import SimpleNamespace
from mathutils import Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(os.path.join(HERE, '..', 'public', 'bee.glb'))
PROC = os.path.abspath(os.path.join(HERE, '..', 'process'))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
REF = 'ref' in ARGS                # only the two views that match the reference photographs
RENDER = 'render' in ARGS or REF
TAU = math.pi * 2
RAD = math.pi / 180
X, Y, Z = np.eye(3)
MIRROR = np.diag([-1.0, 1.0, 1.0])
BODY, WING, EYE = 0, 1, 2          # materials


def B(v):
    """page axes (x left, y up, z forward) to Blender's (x, -z, y)"""
    return Vector((v[0], -v[2], v[1]))


def V(*a):
    return np.array(a, dtype=float)


def unit(v):
    return v / np.linalg.norm(v)


def lin(h):
    """'#rrggbb' to linear rgb"""
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return np.array([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c])


AMBER, DARK, BROWN = lin('#d98a1e'), lin('#1e1510'), lin('#3a2716')
THORAX, HEAD, PALE = lin('#7a5a22'), lin('#2a1d12'), lin('#d9c48a')
LEG, TARSUS, EYE_C = lin('#231811'), lin('#5a3a18'), lin('#120c0a')
MEMBRANE, VEIN = lin('#e8dcc0'), lin('#4a3018')


# ---- small maths -----------------------------------------------------------------------------------------------------------
def rot(axis, angle):
    a = unit(np.asarray(axis, float))
    c, s = math.cos(angle), math.sin(angle)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + s * k + (1 - c) * (k @ k)


def about(r, pivot):
    """the 4x4 that turns by `r` about the point `pivot`"""
    m = np.eye(4)
    m[:3, :3] = r
    m[:3, 3] = pivot - r @ pivot
    return m


def arc(a, b):
    """the shortest turn that takes direction a to direction b"""
    a, b = unit(a), unit(b)
    ax = np.cross(a, b)
    s = np.linalg.norm(ax)
    return np.eye(3) if s < 1e-9 else rot(ax, math.atan2(s, a @ b))


def mirrored(m, sgn):
    """a turn written for the left side, for the side `sgn` (+1 left, -1 right)"""
    if sgn > 0:
        return m
    s = MIRROR if m.shape == (3, 3) else np.diag([-1.0, 1, 1, 1])
    return s @ m @ s


def spline(xs, ys):
    """a smooth curve through (xs, ys); ys may be points"""
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    m = np.gradient(ys, xs, axis=0)

    def f(x):
        x = np.clip(np.asarray(x, float), xs[0], xs[-1])
        i = np.clip(np.searchsorted(xs, x, side='right') - 1, 0, len(xs) - 2)
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        if ys.ndim > 1:
            t, h = t[..., None], h[..., None]
        return ((2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i]
                + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1])
    return f


def through(points, n):
    """n points along a smooth curve through `points`"""
    return spline(np.linspace(0, 1, len(points)), points)(np.linspace(0, 1, n))


# ---- shells ----------------------------------------------------------------------------------------------------------------
def loft(path, rx, ry=None, sides=10, up=Y):
    """A closed tube along `path`: at each point an ellipse, rx sideways and ry towards `up`, a point at each end.
    Returns its vertices, faces, and per vertex how far along (t, 0 to 1) and where around (a, 0 is sideways)."""
    path = np.asarray(path, float)
    n = len(path)
    rx = np.broadcast_to(np.asarray(rx, float), (n,))
    ry = rx if ry is None else np.broadcast_to(np.asarray(ry, float), (n,))
    tang = np.gradient(path, axis=0)
    tang /= np.linalg.norm(tang, axis=1)[:, None]
    ang = np.arange(sides) * TAU / sides
    v, side = [], None
    for i in range(n):
        s = np.cross(up, tang[i])
        if np.linalg.norm(s) < 1e-4:
            s = side if side is not None else np.cross(Z, tang[i])
        side = unit(s)
        v.append(path[i] + np.outer(np.cos(ang), side) * rx[i] + np.outer(np.sin(ang), np.cross(tang[i], side)) * ry[i])
    v = np.concatenate(v + [path[:1], path[-1:]])
    f = []
    for i in range(n - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            f.append((a, b, b + sides, a + sides))
    p0, p1, last = n * sides, n * sides + 1, (n - 1) * sides
    for j in range(sides):
        f.append((p0, (j + 1) % sides, j))
        f.append((p1, last + j, last + (j + 1) % sides))
    t = np.concatenate([np.repeat(np.arange(n) / (n - 1), sides), [0, 1]])
    return SimpleNamespace(v=v, f=f, t=t, a=np.concatenate([np.tile(ang, n), [0, 0]]))


def ball(r, rings=9, sides=14):
    """an ellipsoid at the origin, radii r"""
    ph = np.linspace(0, math.pi, rings + 2)[1:-1]
    shell = loft(np.stack([0 * ph, 0 * ph, -r[2] * np.cos(ph)], 1), r[0] * np.sin(ph), r[1] * np.sin(ph), sides)
    shell.v[-2], shell.v[-1] = (0, 0, -r[2]), (0, 0, r[2])
    return shell


def limb(a, b, r0, r1, bulge=0.0, n=7, sides=8, flat=None, up=Y):
    """a straight segment from a to b, r0 to r1 with a swelling in the middle, rounded at both ends;
    `flat` is (thin, wide) factors for a blade, wide towards `up`"""
    t = np.linspace(0, 1, n)
    r = r0 + (r1 - r0) * t + bulge * np.sin(math.pi * t)
    r[0] *= 0.6
    r[-1] *= 0.6
    path = a + np.outer(t, b - a)
    return loft(path, r, sides=sides, up=up) if flat is None else loft(path, r * flat[0], r * flat[1], sides=sides, up=up)


class Model:
    def __init__(self):
        self.v, self.f, self.col, self.fur, self.mat, self.bone, self.n = [], [], [], [], [], [], 0

    def add(self, shell, bone, col, fur=0.0, mat=BODY, turn=None, at=None, sgn=1):
        """a shell, turned and moved into place, mirrored to the right side for sgn -1; returns its vertex range"""
        v, f = np.array(shell.v, float), shell.f
        if turn is not None:
            v = v @ turn.T
        if at is not None:
            v = v + at
        if sgn < 0:
            v, f = v * V(-1, 1, 1), [face[::-1] for face in f]
        k = len(v)
        self.v.append(v)
        self.f += [tuple(int(i) + self.n for i in face) for face in f]
        self.mat += [mat] * len(f)
        self.col.append(np.broadcast_to(np.asarray(col, float), (k, 3)).copy())
        self.fur.append(np.broadcast_to(np.asarray(fur, float), (k,)).copy())
        self.bone.append(np.full(k, bone))
        self.n += k
        return slice(self.n - k, self.n)

    def done(self):
        self.v, self.col = np.concatenate(self.v), np.concatenate(self.col)
        self.fur, self.bone = np.concatenate(self.fur), np.concatenate(self.bone)


class Rig:
    """bones by name, each a joint and a parent, parents first. Only for baking poses."""

    def __init__(self):
        self.ix, self.parent, self.pivot = {}, [], []

    def bone(self, name, pivot, parent=None):
        self.ix[name] = len(self.parent)
        self.parent.append(self.ix[parent] if parent else -1)
        self.pivot.append(np.asarray(pivot, float))
        return self.ix[name]

    def pose(self, turns):
        """turns: bone name to a 3x3 about its own joint, or a whole 4x4. Returns a 4x4 per bone."""
        out = []
        for name, i in self.ix.items():
            m = np.eye(4)
            if name in turns:
                m = turns[name] if turns[name].shape == (4, 4) else about(turns[name], self.pivot[i])
            out.append(m if self.parent[i] < 0 else out[self.parent[i]] @ m)
        return np.array(out)


def posed(rig, model, turns):
    m = rig.pose(turns)[model.bone]
    return np.einsum('nij,nj->ni', m[:, :3, :3], model.v) + m[:, :3, 3]


# ---- thorax ----------------------------------------------------------------------------------------------------------------
def thorax(m, rig):
    root = rig.bone('root', V(0, 0, 0))
    m.add(ball(V(0.225, 0.215, 0.255), 12, 22), root, THORAX, fur=1, at=V(0, 0.005, 0))
    m.add(ball(V(0.12, 0.07, 0.075), 6, 12), root, THORAX * 0.8, fur=0.9, at=V(0, 0.115, -0.2))       # scutellum
    m.add(ball(V(0.16, 0.15, 0.10), 7, 14), root, BROWN, fur=0.7, at=V(0, -0.03, -0.19))             # propodeum
    m.add(loft(V(0, -0.01, 0.19) + np.outer(np.linspace(0, 1, 4), V(0, 0, 0.1)), 0.075, sides=10), root, DARK)   # neck
    m.add(loft(V(0, -0.03, -0.2) + np.outer(np.linspace(0, 1, 4), V(0, 0, -0.1)), 0.05, sides=10), root, DARK)   # waist
    for sgn in (1, -1):
        m.add(ball(V(0.024, 0.016, 0.03), 4, 8), root, BROWN, at=V(0.15, 0.158, 0.04), sgn=sgn)       # tegula


# ---- abdomen ---------------------------------------------------------------------------------------------------------------
ABD_BOUNDS = (0, 0.16, 0.34, 0.52, 0.69, 0.84, 1.0)      # the six plates, along the axis
ABD_P0, ABD_C, ABD_P1 = V(0, -0.03, -0.25), V(0, 0.0, -0.62), V(0, -0.13, -1.0)
abd_radius = spline((0, 0.05, 0.15, 0.3, 0.45, 0.6, 0.75, 0.88, 0.96, 1.0),
                    (0.05, 0.10, 0.18, 0.222, 0.228, 0.21, 0.17, 0.11, 0.055, 0.012))


def abd_axis(s):
    s = np.asarray(s, float)[..., None]          # a little past either end is fine
    return (1 - s) ** 2 * ABD_P0 + 2 * s * (1 - s) * ABD_C + s ** 2 * ABD_P1


def abdomen(m, rig):
    """six plates, each over the front of the next like roof tiles, each on its own bone"""
    parent = 'root'
    for k in range(6):
        s0, s1 = ABD_BOUNDS[k], ABD_BOUNDS[k + 1]
        name = f'abd_{k}'
        bone = rig.bone(name, abd_axis(s0), parent)
        parent = name
        # tucked under the plate before, then the plate, swelling a little to a lip at its rear edge
        s = np.concatenate([[s0 - 0.1, s0 - 0.03], np.linspace(s0, s1, 6), [s1 + 0.002]]) if k else \
            np.concatenate([np.linspace(s0, s1, 7), [s1 + 0.002]])
        u = np.clip((s - s0) / (s1 - s0), 0, 1)
        r = abd_radius(np.clip(s, 0, 1)) * (1 + 0.045 * u)
        if k:
            r[0] *= 0.8
            r[1] *= 0.93
        if k < 5:
            r[-1] *= 0.9
        shell = loft(abd_axis(s), r * 1.06, r, sides=24)
        uu = np.clip((np.interp(shell.t, np.linspace(0, 1, len(s)), s) - s0) / (s1 - s0), 0, 1)
        belly = np.clip(-np.sin(shell.a), 0, 1)[:, None]            # 1 underneath
        if k == 0:
            col = np.where((uu < 0.35)[:, None], BROWN, AMBER)
        elif k < 3:
            col = np.where((uu > 0.66)[:, None], DARK, AMBER)
        elif k < 5:
            col = np.where((uu < 0.24)[:, None], PALE, DARK)
        else:
            col = np.broadcast_to(DARK, (len(uu), 3))
        col = col * (1 - 0.45 * belly)
        fur = np.where(uu < 0.3, 0.45, 0.15) * (1 - 0.5 * belly[:, 0])
        m.add(shell, bone, col, fur=fur)


# ---- head ------------------------------------------------------------------------------------------------------------------
HEAD_AT, HEAD_TURN, NECK = V(0, -0.015, 0.335), rot(X, 15 * RAD), V(0, 0.0, 0.25)
ANT_BASE, ANT_SCAPE = V(0.038, 0.01, 0.105), unit(V(0.35, 0.8, 0.5)) * 0.13


def head_point(p):
    return HEAD_TURN @ p + HEAD_AT


def head(m, rig):
    """a flat heart seen from the front, the mouth tucked back a little. Built upright at the origin, then placed."""
    bone = rig.bone('head', NECK, 'root')
    put = dict(turn=HEAD_TURN, at=HEAD_AT)
    s = np.linspace(0, 1, 15)
    half_w = spline((0, 0.06, 0.2, 0.38, 0.55, 0.72, 0.88, 1.0), (0.05, 0.11, 0.165, 0.18, 0.165, 0.125, 0.085, 0.045))(s)
    depth = spline((0, 0.06, 0.2, 0.38, 0.55, 0.72, 0.88, 1.0), (0.03, 0.07, 0.10, 0.11, 0.105, 0.09, 0.065, 0.03))(s)
    skull = loft(np.stack([0 * s, 0.175 - 0.365 * s, 0 * s], 1), half_w, depth, sides=20, up=Z)
    skull.v[:, 2] = np.where(skull.v[:, 2] < 0, skull.v[:, 2] * 0.6, skull.v[:, 2])        # the back of it is flat
    face = np.clip(np.sin(skull.a), 0, 1)
    m.add(skull, bone, HEAD, fur=0.3 + 0.3 * face, **put)
    m.add(ball(V(0.065, 0.07, 0.035), 5, 10), bone, HEAD * 1.3, fur=0.1, turn=HEAD_TURN, at=head_point(V(0, -0.085, 0.075)))    # clypeus
    for p in (V(0, 0.165, 0.03), V(0.03, 0.15, 0.018), V(-0.03, 0.15, 0.018)):                # the three simple eyes
        m.add(ball(V(0.013, 0.013, 0.013), 3, 6), bone, EYE_C, mat=EYE, at=head_point(p))

    for sgn, side in ((1, 'l'), (-1, 'r')):
        eye = ball(V(0.052, 0.14, 0.088), 9, 14)
        eye.v = eye.v @ rot(Z, -12 * RAD).T + V(0.148, 0.03, 0.0)
        m.add(eye, bone, EYE_C, mat=EYE, sgn=sgn, **put)

        # antenna: a stalk up and out of the face, an elbow, a ringed whip forwards
        elbow = ANT_BASE + ANT_SCAPE
        scape = rig.bone(f'ant_{side}_scape', head_point(ANT_BASE) * V(sgn, 1, 1), 'head')
        flag = rig.bone(f'ant_{side}_flag', head_point(elbow) * V(sgn, 1, 1), f'ant_{side}_scape')
        m.add(limb(ANT_BASE - unit(ANT_SCAPE) * 0.01, elbow, 0.011, 0.0105, n=5, sides=7), scape, DARK, sgn=sgn, **put)
        whip = through([elbow, elbow + V(0.07, 0.0, 0.085), elbow + V(0.14, -0.04, 0.16), elbow + V(0.20, -0.11, 0.21)], 31)
        t = np.linspace(0, 1, 31)
        r = 0.0125 * (1 + 0.10 * np.cos(TAU * 10 * t)) * np.where(t > 0.94, 0.7, 1.0)
        r[0] *= 0.7
        m.add(loft(whip, r, sides=7), flag, DARK, sgn=sgn, **put)

        jaw = rig.bone(f'mand_{side}', head_point(V(0.075, -0.16, 0.03)) * V(sgn, 1, 1), 'head')
        path = through([V(0.075, -0.16, 0.03), V(0.062, -0.205, 0.055), V(0.03, -0.228, 0.07), V(0.004, -0.23, 0.072)], 7)
        r = np.interp(np.linspace(0, 1, 7), (0, 0.33, 0.66, 1), (0.022, 0.02, 0.014, 0.005))
        m.add(loft(path, r, r * 0.6, sides=6, up=Z), jaw, BROWN * 1.6, sgn=sgn, **put)

    # the tongue, folded back under the head, and where it is when it is out: the same shell along two paths
    def tongue(points, radii):
        return loft(through(points, 11), np.interp(np.linspace(0, 1, 11), np.linspace(0, 1, 4), radii), sides=7, up=X)
    away = tongue([V(0, -0.185, 0.02), V(0, -0.225, -0.01), V(0, -0.24, -0.06), V(0, -0.235, -0.11)], (0.022, 0.018, 0.012, 0.006))
    out = tongue([V(0, -0.185, 0.02), V(0, -0.29, 0.035), V(0, -0.40, 0.045), V(0, -0.50, 0.05)], (0.02, 0.016, 0.011, 0.005))
    rng = m.add(away, bone, lin('#6b3a1a'), **put)
    return rng, out.v @ HEAD_TURN.T + HEAD_AT


# ---- legs ------------------------------------------------------------------------------------------------------------------
# the joints of the left legs: hip, end of the coxa, knee, ankle, end of the basitarsus, tip of the foot
LEGS = {
    'f': [(0.085, -0.17, 0.13), (0.11, -0.215, 0.15), (0.23, -0.13, 0.25), (0.29, -0.28, 0.34), (0.315, -0.345, 0.40), (0.345, -0.37, 0.49)],
    'm': [(0.095, -0.18, 0.00), (0.125, -0.225, -0.01), (0.30, -0.13, -0.03), (0.41, -0.29, -0.08), (0.455, -0.35, -0.12), (0.53, -0.37, -0.17)],
    'h': [(0.085, -0.17, -0.13), (0.11, -0.22, -0.16), (0.26, -0.10, -0.31), (0.36, -0.27, -0.53), (0.395, -0.345, -0.67), (0.43, -0.37, -0.79)],
}
SEGMENTS = ('coxa', 'femur', 'tibia', 'basi', 'tarsus')
# in flight: where each segment after the coxa points (left side). Front legs drawn up, hind legs trailing.
TUCK = {
    'f': [(0.35, -0.55, 0.75), (-0.05, -0.65, -0.75), (0.0, -0.85, -0.5), (0.05, -0.9, -0.3)],
    'm': [(0.55, -0.75, -0.35), (-0.2, -0.7, -0.65), (-0.05, -0.75, -0.65), (0.0, -0.7, -0.7)],
    'h': [(0.32, -0.5, -0.8), (0.05, -0.6, -0.8), (0.0, -0.6, -0.8), (0.0, -0.5, -0.87)],
}


def leg(m, rig, key, sgn):
    side = 'l' if sgn > 0 else 'r'
    joints = [V(*p) for p in LEGS[key]]
    hind = key == 'h'
    parent = 'root'
    for i, seg in enumerate(SEGMENTS):
        a, b = joints[i], joints[i + 1]
        name = f'leg_{key}{side}_{seg}'
        bone = rig.bone(name, a * V(sgn, 1, 1), parent)
        parent = name
        if seg == 'coxa':
            shell = limb(a + V(0, 0.03, 0), b, 0.042, 0.032, n=5)
        elif seg == 'femur':
            shell = limb(a, b, 0.022, 0.021, bulge=0.017 if hind else 0.014)
        elif seg == 'tibia':
            # the hind one is a blade that widens to the pollen basket
            shell = limb(a, b, 0.022, 0.052, flat=(0.42, 1.1), n=8) if hind else limb(a, b, 0.018, 0.029)
        elif seg == 'basi':
            shell = limb(a, b, 0.046, 0.034, flat=(0.4, 1.0)) if hind else limb(a, b, 0.022, 0.016)
        else:
            t = np.linspace(0, 1, 13)
            r = (0.014 - 0.004 * t) * (1 + 0.22 * np.abs(np.sin(TAU * 2 * t)))
            shell = loft(a + np.outer(t, b - a), r, sides=6)
        m.add(shell, bone, TARSUS if seg == 'tarsus' else LEG, fur=0.25 if seg in ('femur', 'tibia') else 0.05, sgn=sgn)
    tip, ahead = joints[5], unit(joints[5] - joints[4])
    for splay in (-0.6, 0.6):                       # two claws
        d = unit(ahead + np.cross(Y, ahead) * splay + V(0, -0.35, 0))
        m.add(loft(tip + np.outer(np.linspace(0, 1, 3), d * 0.03), (0.005, 0.004, 0.0015), sides=4), bone, DARK, sgn=sgn)


def leg_turns(key, sgn, kind):
    """turns for one leg, written for the left side"""
    side = 'l' if sgn > 0 else 'r'
    j = [V(*p) for p in LEGS[key]]
    name = f'leg_{key}{side}_'
    if kind == 'fwd':
        turns = {'coxa': rot(Y, -28 * RAD)}
    elif kind == 'back':
        turns = {'coxa': rot(Y, 28 * RAD)}
    elif kind == 'lift':
        # the knee goes up and the shin folds in under it
        turns = {'femur': rot(np.cross(j[2] - j[1], Y), 22 * RAD), 'tibia': rot(np.cross(j[3] - j[2], j[1] - j[2]), 14 * RAD)}
    else:
        turns, world = {}, np.eye(3)
        for i, seg in enumerate(SEGMENTS[1:], 1):
            turns[seg] = arc(j[i + 1] - j[i], world.T @ V(*TUCK[key][i - 1]))
            world = world @ turns[seg]
    return {name + seg: mirrored(r, sgn) for seg, r in turns.items()}


# ---- wings -----------------------------------------------------------------------------------------------------------------
def wing_frame(root, sweep, dihedral):
    span = V(math.cos(sweep) * math.cos(dihedral), math.sin(dihedral), -math.sin(sweep) * math.cos(dihedral))
    chord = unit(np.cross(span, Y))
    return SimpleNamespace(root=root, span=span, chord=chord, normal=np.cross(chord, span))


def rounded(edge, mid, start=0.78):
    """an edge (chord offset along the span, 0 to 1) pulled into a round tip around the line `mid`"""
    def f(u):
        k = np.sqrt(np.clip(1 - (np.clip((u - start) / (1 - start), 0, 1)) ** 2, 0, 1))
        return mid + (edge(u) - mid) * k
    return f


FORE = wing_frame(V(0.14, 0.165, 0.06), 12 * RAD, 4 * RAD)
FORE.length = 0.95
FORE.lead = rounded(spline((0, 0.2, 0.6, 0.85, 1.0), (0.015, 0.04, 0.06, 0.05, 0.03)), -0.07)
FORE.trail = rounded(spline((0, 0.15, 0.4, 0.65, 0.85, 1.0), (-0.015, -0.05, -0.20, -0.26, -0.23, -0.16)), -0.07)
# (u along the span, w across from the leading edge to the trailing one) of each vein, and how thick
FORE.veins = [
    ([(0, 0.05), (0.3, 0.03), (0.6, 0.02), (0.8, 0.03)], 0.0075),               # costa
    ([(0.6, 0.02), (0.68, 0.05), (0.72, 0.03)], 0.012),                          # stigma
    ([(0, 0.35), (0.3, 0.18), (0.55, 0.13), (0.82, 0.12), (0.93, 0.05)], 0.0045),   # radial
    ([(0, 0.55), (0.35, 0.42), (0.6, 0.40), (0.82, 0.44)], 0.0045),              # medial
    ([(0.35, 0.42), (0.5, 0.68), (0.76, 0.72)], 0.004),                          # cubital
    ([(0, 0.75), (0.3, 0.86), (0.46, 0.97)], 0.004),                             # anal
    ([(0.55, 0.13), (0.6, 0.40)], 0.0035), ([(0.7, 0.12), (0.72, 0.42)], 0.0035), ([(0.82, 0.12), (0.82, 0.44)], 0.0035),
    ([(0.6, 0.40), (0.62, 0.70)], 0.0035), ([(0.76, 0.72), (0.82, 0.44)], 0.0035), ([(0.35, 0.42), (0.3, 0.86)], 0.0035),
]
HIND = wing_frame(V(0.13, 0.15, -0.04), 22 * RAD, 2 * RAD)
HIND.length = 0.64
HIND.lead = rounded(spline((0, 0.5, 0.9, 1.0), (0.01, 0.03, 0.02, 0.0)), -0.06)
HIND.trail = rounded(spline((0, 0.2, 0.45, 0.7, 0.9, 1.0), (-0.01, -0.10, -0.17, -0.16, -0.12, -0.09)), -0.06)
HIND.veins = [
    ([(0, 0.08), (0.4, 0.04), (0.75, 0.05)], 0.006),
    ([(0, 0.4), (0.4, 0.3), (0.7, 0.35)], 0.004), ([(0, 0.7), (0.3, 0.75), (0.5, 0.95)], 0.004), ([(0.4, 0.3), (0.42, 0.6)], 0.0035),
]


def wing_point(w, u, across):
    lead, trail = w.lead(u), w.trail(u)
    v = lead + (trail - lead) * np.asarray(across, float)
    return w.root + np.outer(u * w.length, w.span) + np.outer(v, w.chord)


def wing(m, rig, w, name, sgn):
    bone = rig.bone(name, w.root * V(sgn, 1, 1), 'root')
    nu, nv = 20, 7
    u = np.sin(np.linspace(0, 1, nu) * math.pi / 2) * 0.997           # closer together at the tip
    v = np.concatenate([wing_point(w, u, j / (nv - 1)) for j in range(nv)])         # index j * nu + i
    f = [(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1)]
    m.add(SimpleNamespace(v=v, f=f), bone, MEMBRANE, mat=WING, sgn=sgn)
    for points, r in w.veins:
        p = through(np.array(points, float), 9 if len(points) > 2 else 4)
        m.add(loft(wing_point(w, np.clip(p[:, 0], 0, 0.997), p[:, 1]), r, r * 0.55, sides=5, up=w.normal), bone, VEIN, sgn=sgn)


def wing_turns(sgn, kind):
    side = 'l' if sgn > 0 else 'r'
    if kind in ('up', 'down'):
        # both blades about the forewing's root: they are hooked together in flight
        r = about(rot(Z, (65 if kind == 'up' else -50) * RAD), FORE.root)
        fore = hind = r
    else:
        # folded: swept straight back over the abdomen, the hind blade under the fore one, tipped up a little to clear it
        def fold(w, yaw, roll, pitch):
            r = rot(Y, yaw * RAD)
            r = rot(r @ w.span, roll * RAD) @ r
            return about(rot(X, pitch * RAD) @ r, w.root)
        fore, hind = fold(FORE, 76, 0, 2), fold(HIND, 62, 0, 1.5)
        if sgn > 0:             # the two pairs cross over the back: the left one lies on top
            fore[1, 3] += 0.012
            hind[1, 3] += 0.012
    return {f'wing_{side}_fore': mirrored(fore, sgn), f'wing_{side}_hind': mirrored(hind, sgn)}


# ---- putting it together ---------------------------------------------------------------------------------------------------
def build():
    m, rig = Model(), Rig()
    thorax(m, rig)
    abdomen(m, rig)
    tongue_range, tongue_out = head(m, rig)
    for key in LEGS:
        for sgn in (1, -1):
            leg(m, rig, key, sgn)
    for sgn, side in ((1, 'l'), (-1, 'r')):
        wing(m, rig, FORE, f'wing_{side}_fore', sgn)
        wing(m, rig, HIND, f'wing_{side}_hind', sgn)
    m.done()
    assert np.isfinite(m.v).all(), 'a shell has a hole in its numbers'

    targets = {}

    def target(name, turns):
        targets[name] = posed(rig, m, turns)

    for key in LEGS:
        for sgn, side in ((1, 'l'), (-1, 'r')):
            for kind in ('fwd', 'back', 'lift'):
                target(f'leg_{key}{side}_{kind}', leg_turns(key, sgn, kind))
    tuck = {}
    for key in LEGS:
        for sgn in (1, -1):
            tuck.update(leg_turns(key, sgn, 'tuck'))
    target('legs_tuck', tuck)

    for sgn, side in ((1, 'l'), (-1, 'r')):
        for kind in ('up', 'down', 'fold'):
            target(f'wing_{side}_{kind}', wing_turns(sgn, kind))
        # twist: the leading edge down, the trailing edge up, as a shear so it can be driven both ways
        mine = np.isin(m.bone, [rig.ix[f'wing_{side}_fore'], rig.ix[f'wing_{side}_hind']])
        across = (m.v - FORE.root * V(sgn, 1, 1)) @ (FORE.chord * V(sgn, 1, 1)) + 0.08
        targets[f'wing_{side}_twist'] = m.v + np.outer(np.where(mine, -0.55 * across, 0), FORE.normal * V(sgn, 1, 1))

    plates = [f'abd_{k}' for k in range(6)]
    target('abdomen_down', {p: rot(X, (-16 if k == 0 else -10) * RAD) for k, p in enumerate(plates)})
    target('abdomen_up', {p: rot(X, (10 if k == 0 else 6) * RAD) for k, p in enumerate(plates)})
    target('abdomen_left', {p: rot(Y, -7 * RAD) for p in plates})
    target('abdomen_right', {p: rot(Y, 7 * RAD) for p in plates})
    stretch = np.zeros_like(m.v)
    for k in range(1, 6):                   # the plates slide out of each other
        mine = m.bone == rig.ix[plates[k]]
        stretch[mine] = unit(abd_axis(ABD_BOUNDS[k] + 0.01) - abd_axis(ABD_BOUNDS[k])) * 0.025 * k
    targets['abdomen_stretch'] = m.v + stretch

    target('head_left', {'head': rot(Y, 35 * RAD)})
    target('head_right', {'head': rot(Y, -35 * RAD)})
    target('head_up', {'head': rot(X, -25 * RAD)})
    target('head_down', {'head': rot(X, 30 * RAD)})
    target('head_tilt_l', {'head': rot(Z, -25 * RAD)})
    target('head_tilt_r', {'head': rot(Z, 25 * RAD)})
    up = HEAD_TURN @ Y
    scape = HEAD_TURN @ ANT_SCAPE
    whip = HEAD_TURN @ V(0.20, -0.11, 0.21)
    for sgn, side in ((1, 'l'), (-1, 'r')):
        def antenna(name, a, b, about_up=0.0):
            target(f'antenna_{side}_{name}', {
                f'ant_{side}_scape': mirrored(rot(up, about_up * RAD) @ rot(np.cross(scape, up), a * RAD), sgn),
                f'ant_{side}_flag': mirrored(rot(np.cross(whip, up), b * RAD), sgn),
            })
        antenna('up', 25, 35)
        antenna('down', -25, -30)
        antenna('out', 0, 0, about_up=38)
    ahead = HEAD_TURN @ Z
    target('mandibles_open', {'mand_l': rot(ahead, 28 * RAD), 'mand_r': rot(ahead, -28 * RAD)})
    out = m.v.copy()
    out[tongue_range] = tongue_out
    targets['tongue_out'] = out
    return m, targets


def to_blender(p):
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)


def assemble(m, targets):
    me = bpy.data.meshes.new('bee')
    me.from_pydata([tuple(p) for p in to_blender(m.v)], [], m.f)
    for name in ('body', 'wing', 'eye'):
        mat = bpy.data.materials.new(name)
        mat.use_backface_culling = name != 'wing'
        me.materials.append(mat)
    me.polygons.foreach_set('material_index', m.mat)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    fur = me.attributes.new('_FUR', 'FLOAT', 'POINT')
    fur.data.foreach_set('value', m.fur)
    col = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.concatenate([m.col, np.ones((len(m.col), 1))], axis=1).ravel())
    me.color_attributes.active_color = col
    me.color_attributes.render_color_index = 0
    me.update()
    ob = bpy.data.objects.new('bee', me)
    bpy.context.scene.collection.objects.link(ob)
    ob.shape_key_add(name='Basis')
    for name, pos in targets.items():
        key = ob.shape_key_add(name=name, from_mix=False)
        key.data.foreach_set('co', to_blender(pos).ravel())
        key.value = 0           # a new key may come in at 1
    return ob


def export(ob):
    for o in bpy.context.scene.objects:
        o.select_set(o is ob)
    bpy.context.view_layer.objects.active = ob
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
        export_texcoords=False, export_normals=True, export_tangents=False, export_materials='EXPORT',
        export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True,
        export_attributes=True, export_cameras=False, export_lights=False, export_extras=False,
        export_morph=True, export_morph_normal=True, export_morph_tangent=False, export_try_sparse_sk=True,
        export_skins=False, export_animations=False,
    )
    before = os.path.getsize(OUT)
    slim(OUT)
    print('wrote', OUT, f'{os.path.getsize(OUT) / 1024:.0f} kB (from {before / 1024:.0f})')


def slim(path):
    """The exporter writes a target's positions sparse (only the vertices it moves) but its normals in full, and
    46 targets of mostly nothing are most of the file. Rewrite the normals sparse too."""
    data = open(path, 'rb').read()
    n = struct.unpack('<I', data[12:16])[0]
    gltf, old = json.loads(data[20:20 + n]), data[20 + n + 8:]
    views, blob, moved = [], bytearray(), {}

    def push(b, like=None):
        blob.extend(b'\0' * (-len(blob) % 4))
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(b), **{k: like[k] for k in ('byteStride', 'target') if like and k in like}})
        blob.extend(b)
        return len(views) - 1

    def keep(i):
        if i not in moved:
            v = gltf['bufferViews'][i]
            moved[i] = push(old[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']], v)
        return moved[i]

    normals = {t['NORMAL'] for me in gltf['meshes'] for pr in me['primitives'] for t in pr.get('targets', []) if 'NORMAL' in t}
    for k, a in enumerate(gltf['accessors']):
        if k in normals and 'sparse' not in a:
            v = gltf['bufferViews'][a.pop('bufferView')]
            arr = np.frombuffer(old, '<f4', a['count'] * 3, v.get('byteOffset', 0) + a.pop('byteOffset', 0)).reshape(-1, 3)
            moving = np.nonzero(np.abs(arr).max(axis=1) > 1e-3)[0]         # under that it is the exporter's rounding
            if len(moving):         # with none it is an accessor of nothing, which reads as zeros
                kind, code = ('<u2', 5123) if a['count'] < 65536 else ('<u4', 5125)
                a['sparse'] = {'count': len(moving), 'indices': {'bufferView': push(moving.astype(kind).tobytes()), 'componentType': code},
                               'values': {'bufferView': push(arr[moving].tobytes())}}
            continue
        if 'bufferView' in a:
            a['bufferView'] = keep(a['bufferView'])
        if 'sparse' in a:
            for part in ('indices', 'values'):
                a['sparse'][part]['bufferView'] = keep(a['sparse'][part]['bufferView'])
    gltf['bufferViews'], gltf['buffers'] = views, [{'byteLength': len(blob)}]
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    blob.extend(b'\0' * (-len(blob) % 4))
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(blob)))
        f.write(struct.pack('<I4s', len(text), b'JSON') + text)
        f.write(struct.pack('<I4s', len(blob), b'BIN\0') + bytes(blob))


# ---- looking at it ---------------------------------------------------------------------------------------------------------
VIEWS = {
    'side': (V(4.0, 0.25, -0.15), V(0, -0.08, -0.15), 50),
    'front': (V(0, 0.25, 4.4), V(0, -0.05, 0), 50),
    'above': (V(0, 4.4, 0.25), V(0, 0, -0.15), 50),
    'quarter': (V(2.5, 1.5, 2.7), V(0, -0.08, -0.15), 50),
    'face': (V(0.5, 0.1, 1.9), V(0, -0.05, 0.3), 70),
    'behind': (V(-2.2, 1.3, -3.0), V(0, -0.05, -0.2), 50),
    # the two reference photographs: from its right and a little ahead, nose up; from its left and a little ahead
    'ref1': (V(-3.5, -0.2, 1.6), V(0, -0.1, -0.25), 50, 42),
    'ref2': (V(3.4, 0.35, 1.9), V(0, -0.1, -0.25), 50, -8),
}
POSES = {
    'fly': dict(legs_tuck=1, wing_l_up=1, wing_r_up=1, abdomen_down=0.35, head_down=0.2),
    'stroke': dict(legs_tuck=1, wing_l_down=1, wing_r_down=1, wing_l_twist=1, wing_r_twist=1),
    'fold': dict(wing_l_fold=1, wing_r_fold=1),
    'walk': dict(wing_l_fold=1, wing_r_fold=1, leg_fl_fwd=1, leg_mr_fwd=1, leg_hl_fwd=1, leg_fr_back=1, leg_ml_back=1,
                 leg_hr_back=1, leg_fl_lift=0.6, leg_mr_lift=0.6, leg_hl_lift=0.6, abdomen_left=0.5, head_left=0.5),
    'sting': dict(wing_l_fold=1, wing_r_fold=1, abdomen_down=1, abdomen_stretch=1, head_down=1, mandibles_open=1),
    'feed': dict(wing_l_fold=1, wing_r_fold=1, tongue_out=1, head_down=0.5, antenna_l_down=1, antenna_r_down=1, abdomen_up=1),
    'look': dict(head_right=1, head_tilt_l=0.6, antenna_l_up=1, antenna_r_out=1, mandibles_open=1, leg_fr_lift=1),
}


def setup_render():
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading
    sh.light = 'STUDIO'
    sh.color_type = 'VERTEX'
    sh.show_shadows = False
    sh.show_cavity = True
    sh.cavity_type = 'BOTH'
    sh.show_specular_highlight = True
    sh.show_object_outline = False
    sh.show_backface_culling = False
    sc.display.render_aa = '8'
    world = bpy.data.worlds.new('grey')
    world.color = (0.5, 0.5, 0.52)
    sc.world = world
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y = 1200, 900
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam


def shoot(cam, name, view):
    eye, at, lens, *roll = VIEWS[view]
    cam.location = B(eye)
    aim = (B(at) - B(eye)).to_track_quat('-Z', 'Y')
    cam.rotation_euler = (aim @ Quaternion((0, 0, 1), (roll[0] if roll else 0) * RAD)).to_euler()
    cam.data.lens = lens
    cam.data.clip_start, cam.data.clip_end = 0.05, 30
    os.makedirs(PROC, exist_ok=True)
    bpy.context.scene.render.filepath = os.path.join(PROC, name + '.png')
    bpy.ops.render.render(write_still=True)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m, targets = build()
    ob = assemble(m, targets)
    lo, hi = m.v.min(axis=0), m.v.max(axis=0)
    tris = sum(len(f) - 2 for f in m.f)
    print(f'{len(m.v)} vertices, {tris} triangles, {len(targets)} targets')
    print('bounds (x, y, z):', np.round(lo, 3), np.round(hi, 3))
    if RENDER:
        cam = setup_render()
        keys = ob.data.shape_keys.key_blocks
        for view in () if REF else ('side', 'front', 'above', 'quarter', 'face'):
            shoot(cam, 'bee-' + view, view)
        for pose, weights in POSES.items():
            for name, w in weights.items():
                keys[name].value = w
            views = {'fly': ('quarter', 'front', 'ref1', 'ref2'), 'stroke': ('front',), 'fold': ('above', 'side', 'behind'),
                     'walk': ('above', 'quarter'), 'sting': ('side',), 'feed': ('side',), 'look': ('face',)}[pose]
            for view in views:
                if REF and not view.startswith('ref'):
                    continue
                shoot(cam, f'bee-{pose}-{view}', view)
            for name in weights:
                keys[name].value = 0
    export(ob)


main()
