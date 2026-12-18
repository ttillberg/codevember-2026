# A honeybee worker, built parametrically, with every pose baked into a morph target, for public/bee.glb.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py             # build and export
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py -- render   # and process/bee-*.png
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py -- low      # public/bee-low.glb, for a crowd
#   ... -- tiny, ... -- speck                                                          # sparser still (see LEVEL)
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
# the hair as `_FUR` (a float per vertex, how long it grows there, 1 on the thorax), `_FURCOL` (its colour: the
# shell is dark nearly everywhere and the page grows the gold on it), `_COMB` (which way it lies), `_SOFT`
# (plush, or fine hair the shell shows through), `_AO` (how much light gets there, baked: see occlusion),
# `_PART` (which part of a bee it is, a place in PARTS, for the page to name), the
# wings' place in their pictures (TEXCOORD_0; the pictures
# are bee-wing*.png beside the glb, see wing_maps), and the targets, by name:
#   leg_{f,m,h}{l,r}_{fwd,back,lift}   a leg swung about its hip, or its foot picked up       legs_tuck  flight
#   pollen                             a load on each hind leg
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
# The same bee at four levels, the same targets in each, for the page to choose from by how large it is seen:
#   (nothing)   13 000 triangles                                             public/bee.glb
#   -- low       4 000: every shell half the rings and half the sides        public/bee-low.glb
#   -- tiny        700: the three body parts keep their outline, the rest is the least that will do (a leg three
#                       open tubes of three sides; no ocelli, jaws, claws, tongue)   public/bee-tiny.glb
#   -- speck       300: thorax, head and abdomen and little else: a leg one stick, no eyes, no antennae: a bee a
#                       few tens of pixels long                              public/bee-speck.glb
# What must not change from one to the next is the outline of abdomen, thorax and head, from above and from the
# side: a change of level is seen there or nowhere. So a body shell, sparse, has a count of sides with a vertex
# at each side and at top and bottom (twelve, eight; six with its height made good), its rings are put where
# its shape turns (and one on the widest), and the abdomen of the two sparsest is one smooth shell, each ring on
# its own plate's bone, so it bends as the plates do and has no steps to lose.
LEVEL = 3 if 'speck' in ARGS else 2 if 'tiny' in ARGS else 1 if 'low' in ARGS else 0
LOW = LEVEL > 0
if LOW:
    OUT = OUT.replace('bee.glb', ('', 'bee-low.glb', 'bee-tiny.glb', 'bee-speck.glb')[LEVEL])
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


# the shell under the hair is dark nearly everywhere: the gold of a bee is its fur
AMBER, DARK, BROWN = lin('#b06a1c'), lin('#0c0806'), lin('#33221a')
SKIN, HEAD = lin('#1d140e'), lin('#1a120c')
LEG, TARSUS, EYE_C = lin('#17100b'), lin('#7a4a1c'), lin('#170d09')
MEMBRANE, WING_ROOT, VEIN, POLLEN = lin('#ffffff'), lin('#e2b877'), lin('#5e3a1c'), lin('#f0b818')
# the hair, by where it grows
GOLD, PALE, STRAW = lin('#f2ac2a'), lin('#ecd48a'), lin('#e2c060')
DUSK, RUST = lin('#4a3620'), lin('#b8742a')
BAND = lin('#6e5428')              # the shell under the pale bands of the rear plates, so they read from afar
COMB = np.array([0.0, -0.3, -0.7])  # which way hair lies unless told otherwise: back and down. Its length is how flat.
# Which part a vertex is of, in its first texture coordinate, for the coats the page paints: the abdomen's plates
# (the second coordinate is then which plate and how far along it), the thorax, the head. 0 is none.
PART_ABDOMEN, PART_THORAX, PART_HEAD = 1, 2, 3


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
def loft(path, rx, ry=None, sides=10, up=Y, exact=False, caps=True, t=None):
    """A closed tube along `path`: at each point an ellipse, rx sideways and ry towards `up`, a point at each end.
    Returns its vertices, faces, and per vertex how far along (t, 0 to 1) and where around (a, 0 is sideways)."""
    path = np.asarray(path, float)
    n = len(path)
    rx = np.broadcast_to(np.asarray(rx, float), (n,))
    ry = rx if ry is None else np.broadcast_to(np.asarray(ry, float), (n,))
    along = np.arange(n) / (n - 1) if t is None else np.asarray(t, float)      # `t`: how far along each point is, if not evenly
    if LOW:
        # fewer rings (unless the caller has counted them, `exact`), fewer sides
        want = (max(3, (n + 1) // 2), min(3, max(2, (n + 3) // 5)), 3 if n >= 9 else 2)[LEVEL - 1]
        if not exact and n > want:
            keep = np.unique(np.round(np.linspace(0, n - 1, want)).astype(int))
            path, rx, ry, along, n = path[keep], rx[keep], ry[keep], along[keep], len(keep)
        if sides >= 12:
            # a body shell (see LEVEL): a vertex at each side and at top and bottom, so its outline from above
            # and from the side is the whole bee's. Six have none at top and bottom: they are made as much taller.
            sides = (12, 8, 6)[LEVEL - 1]
            if sides == 6:
                ry = ry / math.sin(TAU / 6)
        else:
            sides = (max(4, round(sides * 0.55)), max(3, round(sides * 0.3)), 3)[LEVEL - 1]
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
    for j in range(sides if caps else 0):           # (an open tube keeps its two end points, unused)
        f.append((p0, (j + 1) % sides, j))
        f.append((p1, last + j, last + (j + 1) % sides))
    t = np.concatenate([np.repeat(along, sides), [0, 1]])
    return SimpleNamespace(v=v, f=f, t=t, a=np.concatenate([np.tile(ang, n), [0, 0]]))


def ball(r, rings=9, sides=14):
    """an ellipsoid at the origin, radii r"""
    if LOW:
        # counted here, and odd: one ring is then the widest, and the ball as wide as it should be
        rings = max(3, (rings // 2) | 1) if LEVEL == 1 else 5 if rings >= 12 else 3      # (the thorax: five at any level)
    ph = np.linspace(0, math.pi, rings + 2)[1:-1]
    shell = loft(np.stack([0 * ph, 0 * ph, -r[2] * np.cos(ph)], 1), r[0] * np.sin(ph), r[1] * np.sin(ph), sides, exact=LOW)
    shell.v[-2], shell.v[-1] = (0, 0, -r[2]), (0, 0, r[2])
    return shell


def limb(a, b, r0, r1, bulge=0.0, n=7, sides=8, flat=None, up=Y, caps=True):
    """a straight segment from a to b, r0 to r1 with a swelling in the middle, rounded at both ends;
    `flat` is (thin, wide) factors for a blade, wide towards `up`"""
    t = np.linspace(0, 1, n)
    r = r0 + (r1 - r0) * t + bulge * np.sin(math.pi * t)
    r[0] *= 0.6
    r[-1] *= 0.6
    path = a + np.outer(t, b - a)
    return loft(path, r, sides=sides, up=up, caps=caps) if flat is None else loft(path, r * flat[0], r * flat[1], sides=sides, up=up, caps=caps)


class Model:
    def __init__(self):
        self.v, self.f, self.col, self.fur, self.furcol, self.comb, self.mat, self.bone, self.n = [], [], [], [], [], [], [], [], 0
        self.uv, self.soft = [], []

    def add(self, shell, bone, col, fur=0.0, furcol=GOLD, comb=COMB, soft=0.0, mat=BODY, uv=None, turn=None, at=None, sgn=1, skip=9):
        """a shell, turned and moved into place, mirrored to the right side for sgn -1; returns its vertex range.
        `fur` is how long the hair on it is (0 to 1), `furcol` its colour, `comb` which way it lies and how flat,
        and `soft` what kind it is: 1 is plush, thick on the ground and wavy, that hides the shell; 0 is a thin
        stand of fine hairs that the polished shell shows through"""
        if LEVEL >= skip:               # too small a thing for this level (see LEVEL): nothing, and an empty range
            return slice(self.n, self.n)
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
        self.furcol.append(np.broadcast_to(np.asarray(furcol, float), (k, 3)).copy())
        self.comb.append(np.broadcast_to(np.asarray(comb, float) * V(sgn, 1, 1), (k, 3)).copy())
        self.uv.append(np.broadcast_to(np.asarray((0, 0) if uv is None else uv, float), (k, 2)).copy())
        self.soft.append(np.broadcast_to(np.asarray(soft, float), (k,)).copy())
        self.bone.append(np.broadcast_to(np.asarray(bone), (k,)).copy())      # one bone, or one a vertex
        self.n += k
        return slice(self.n - k, self.n)

    def done(self):
        self.v, self.col = np.concatenate(self.v), np.concatenate(self.col)
        self.fur, self.furcol, self.bone = np.concatenate(self.fur), np.concatenate(self.furcol), np.concatenate(self.bone)
        self.comb, self.uv, self.soft = np.concatenate(self.comb), np.concatenate(self.uv), np.concatenate(self.soft)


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
    r = V(0.225, 0.225, 0.255)
    shell = ball(r, 12, 22)
    high, fore = shell.v[:, 1] / r[1], shell.v[:, 2] / r[2]
    # The back is most of what is seen from above, a dark dome down nearly to the wings. It wears a short pile, all
    # of a length, dusky gold, like velvet: the dark shell tells through it. Round it, on the flanks, the collar,
    # the rear and underneath, the long soft plush.
    back = np.clip((high + 0.2) / 0.5, 0, 1) * np.clip((1.05 - np.abs(fore - 0.05)) / 0.4, 0, 1)
    back = (back * back * (3 - 2 * back))[:, None]
    # Its middle, the scutum, is bare: polished shell with a few fine hairs, a little green in the dark. Round it
    # runs a ring of longer fur that lies outwards from the middle, all round, as on a real one seen from above.
    core = np.clip((back[:, 0] - 0.6) / 0.35, 0, 1)
    core = (core * core * (3 - 2 * core))[:, None]
    ring = (back * (1 - core))
    under = np.clip(-high * 1.4 - 0.3, 0, 1)[:, None]               # and it pales towards the belly
    tone = (GOLD * (1 - under) + PALE * under) * (1 - 0.86 * core) + DUSK * 0.6 * core
    out = np.stack([shell.v[:, 0], np.zeros(len(shell.v)), shell.v[:, 2] - 0.013], axis=1)      # from the middle of the back
    out = out / np.maximum(np.linalg.norm(out, axis=1), 1e-4)[:, None]
    comb = back * (out * 0.95 + V(0, -0.25, 0)) + (1 - back) * COMB
    # and it is thickest on the flanks and underneath, between the wings and the legs: over 1 is longer and more of it
    low = np.clip((0.35 - high) / 0.6, 0, 1)
    # The first texture coordinate says which part this is, for the coat the page paints on it (see PART).
    m.add(shell, root, DARK * (1 - core) + lin('#14230f') * core, fur=(1 - 0.62 * back[:, 0]) * (1 - 0.97 * core[:, 0]) + 0.4 * ring[:, 0] + 0.45 * low,
          furcol=tone, comb=comb, soft=1 - 0.4 * back[:, 0], uv=(PART_THORAX, 0), at=V(0, 0.01, 0))
    def outwards(sh, at):
        # all the fur of the thorax lies away from the middle of its back
        o = np.stack([sh.v[:, 0] + at[0], np.zeros(len(sh.v)), sh.v[:, 2] + at[2] - 0.013], axis=1)
        o = o / np.maximum(np.linalg.norm(o, axis=1), 1e-4)[:, None]
        return o * 0.95 + V(0, -0.25, 0)
    scutellum, propodeum = ball(V(0.12, 0.07, 0.075), 6, 12), ball(V(0.17, 0.16, 0.10), 7, 14)
    m.add(scutellum, root, SKIN, fur=1, soft=1, comb=outwards(scutellum, V(0, 0.125, -0.2)), uv=(PART_THORAX, 0), at=V(0, 0.125, -0.2), skip=3)       # scutellum
    m.add(propodeum, root, SKIN, fur=1, soft=1, comb=outwards(propodeum, V(0, -0.03, -0.18)), uv=(PART_THORAX, 0), at=V(0, -0.03, -0.18))       # propodeum (at every level: it is the thorax's rear outline)
    m.add(loft(V(0, -0.01, 0.19) + np.outer(np.linspace(0, 1, 4), V(0, 0, 0.1)), 0.075, sides=10), root, DARK, skip=2)   # neck
    m.add(loft(V(0, -0.03, -0.2) + np.outer(np.linspace(0, 1, 4), V(0, 0, -0.1)), 0.05, sides=10), root, DARK, skip=2)   # waist
    for sgn in (1, -1):
        m.add(ball(V(0.028, 0.018, 0.036), 4, 8), root, DARK, at=V(0.155, 0.165, 0.04), sgn=sgn, skip=2)      # tegula


# ---- abdomen ---------------------------------------------------------------------------------------------------------------
ABD_BOUNDS = (0, 0.15, 0.33, 0.51, 0.68, 0.84, 1.0)      # the six plates, along the axis
ABD_P0, ABD_C, ABD_P1 = V(0, -0.04, -0.225), V(0, 0.0, -0.74), V(0, -0.14, -1.30)
# A long oval: narrow at the waist, swelling steadily to its widest two fifths along, holding that width, and
# closing late to a blunt end, not a point. And not round in section: see the belly, below.
abd_radius = spline((0, 0.05, 0.12, 0.22, 0.34, 0.46, 0.58, 0.70, 0.82, 0.92, 1.0),
                    (0.05, 0.105, 0.165, 0.225, 0.258, 0.264, 0.254, 0.234, 0.198, 0.15, 0.07))


def abd_axis(s):
    s = np.asarray(s, float)[..., None]          # a little past either end is fine
    return (1 - s) ** 2 * ABD_P0 + 2 * s * (1 - s) * ABD_C + s ** 2 * ABD_P1


def abdomen(m, rig):
    """six plates, each over the front of the next like roof tiles, each on its own bone"""
    parent = 'root'
    if LEVEL >= 2:
        # Sparse, the plates would be a saw's edge. So one smooth shell with the plates' outline, a ring where each
        # plate begins (and more where the shape turns), each ring on the bone of the plate it is in: it bends as
        # the plates do. The page still paints its bands, told which plate each ring is of.
        for k in range(6):
            rig.bone(f'abd_{k}', abd_axis(ABD_BOUNDS[k]), parent)
            parent = f'abd_{k}'
        s = np.array([0, 0.06, 0.15, 0.24, 0.33, 0.51, 0.68, 0.84, 0.93, 1.0] if LEVEL == 2 else [0, 0.08, 0.2, 0.36, 0.55, 0.75, 0.92, 1.0])
        r = abd_radius(s) * 1.025
        shell = loft(abd_axis(s), r * 1.06, r, sides=24, exact=True, t=s)
        along = shell.t
        mid = abd_axis(along)[:, 1]
        shell.v[:, 1] = mid + (shell.v[:, 1] - mid) * np.where(shell.v[:, 1] < mid, 0.72, 1.08)
        bounds = np.array(ABD_BOUNDS)
        k = np.clip(np.searchsorted(bounds, along, side='right') - 1, 0, 5)
        where = np.stack([np.full_like(along, PART_ABDOMEN), k + 0.01 + 0.98 * (along - bounds[k]) / (bounds[k + 1] - bounds[k])], axis=1)
        belly = np.clip(-np.sin(shell.a), 0, 1)[:, None]
        bones = np.array([rig.ix[f'abd_{i}'] for i in k])
        m.add(shell, bones, DARK * (1 - 0.45 * belly), fur=0.1, furcol=PALE, comb=V(0, -0.1, -1.1), uv=where)
        return
    for k in range(6):
        s0, s1 = ABD_BOUNDS[k], ABD_BOUNDS[k + 1]
        name = f'abd_{k}'
        bone = rig.bone(name, abd_axis(s0), parent)
        parent = name
        # tucked under the plate before, then the plate, swelling a little to a lip at its rear edge
        s = np.concatenate([[s0 - 0.1, s0 - 0.03], np.linspace(s0, s1, 10), [s1 + 0.002]]) if k else \
            np.concatenate([np.linspace(s0, s1, 9), [s1 + 0.002]])
        u = np.clip((s - s0) / (s1 - s0), 0, 1)
        r = abd_radius(np.clip(s, 0, 1)) * (1 + 0.045 * u)
        if k:
            r[0] *= 0.8
            r[1] *= 0.93
        if k < 5:
            r[-1] *= 0.9
        shell = loft(abd_axis(s), r * 1.06, r, sides=24)
        along = np.interp(shell.t, np.linspace(0, 1, len(s)), s)
        uu = np.clip((along - s0) / (s1 - s0), 0, 1)
        belly = np.clip(-np.sin(shell.a), 0, 1)[:, None]            # 1 underneath
        # the back is arched and the belly nearly flat
        mid = abd_axis(along)[:, 1]
        shell.v[:, 1] = mid + (shell.v[:, 1] - mid) * np.where(shell.v[:, 1] < mid, 0.72, 1.08)
        # a plate: a narrow band of pale hair across its front, bare, dark and polished behind (most of it). The first
        # three are amber under the hair.
        band = (uu < (0.5, 0.3, 0.28, 0.26, 0.25, 0.25)[k])[:, None]
        # The first plate is under the same plush as the rear of the thorax; the rest are polished, with fine hair.
        if k == 0:
            col, fur, furcol, soft = AMBER * 0.75, 0.5, GOLD, 0.8
        else:
            col = np.where(band, AMBER if k < 3 else BAND, DARK)
            fur = np.where(band[:, 0], 0.36 if k < 5 else 0.25, 0.1)
            furcol = np.where(band, PALE, DUSK)
            soft = np.where(band[:, 0], 0.2, 0.0)
        col = col * (1 - 0.45 * belly)
        # The page draws these plates itself, far finer than a vertex can say (the ragged edge of each band, the
        # hairs lying on it): it is told which plate and how far along it, in the second texture coordinate, and
        # the first says that this is abdomen at all. The colours above are what it looks like from afar.
        where = np.stack([np.full_like(uu, PART_ABDOMEN), k + 0.01 + 0.98 * uu], axis=1)
        m.add(shell, bone, col, fur=fur * (1 - 0.4 * belly[:, 0]), furcol=furcol, comb=V(0, -0.1, -1.1), soft=soft, uv=where)


# ---- head ------------------------------------------------------------------------------------------------------------------
HEAD_AT, HEAD_TURN, NECK = V(0, -0.03, 0.325), rot(X, 18 * RAD), V(0, 0.0, 0.25)
HEAD_M = HEAD_TURN * 1.1               # the head is drawn at this size and then made a little bigger
ANT_BASE, ANT_SCAPE = V(0.04, 0.0, 0.11), unit(V(0.3, 0.75, 0.6)) * 0.115
ANT_WHIP = V(0.09, -0.09, 0.28)        # from the elbow to the tip


def head_point(p):
    return HEAD_M @ p + HEAD_AT


def head(m, rig):
    """a flat heart seen from the front, the mouth tucked back a little. Built upright at the origin, then placed."""
    bone = rig.bone('head', NECK, 'root')
    put = dict(turn=HEAD_M, at=HEAD_AT)
    # (sparse: fewer rings, put where it turns, one on the widest)
    s = (np.linspace(0, 1, 15), np.linspace(0, 1, 15), np.array([0, 0.08, 0.22, 0.38, 0.58, 0.8, 1.0]), np.array([0.03, 0.16, 0.38, 0.66, 0.95]))[LEVEL]
    half_w = spline((0, 0.06, 0.2, 0.38, 0.55, 0.72, 0.88, 1.0), (0.06, 0.125, 0.18, 0.195, 0.18, 0.14, 0.095, 0.05))(s)
    depth = spline((0, 0.06, 0.2, 0.38, 0.55, 0.72, 0.88, 1.0), (0.035, 0.08, 0.115, 0.125, 0.12, 0.10, 0.07, 0.03))(s)
    skull = loft(np.stack([0 * s, 0.18 - 0.375 * s, 0 * s], 1), half_w, depth, sides=20, up=Z, exact=LEVEL >= 2, t=s)
    skull.v[:, 2] = np.where(skull.v[:, 2] < 0, skull.v[:, 2] * 0.55, skull.v[:, 2])       # the back of it is flat
    # longest on the crown, and short beside the eyes so it does not lie across them
    beside = np.clip((np.abs(skull.v[:, 0]) - 0.1) / 0.06, 0, 1)
    # on the face it lies downwards, towards the mouth
    down = HEAD_TURN @ V(0, -0.9, -0.2)
    # A dark head: on the crown and between the eyes the hair is short and dusky and the shell shows through it;
    # paler and softer low on the face.
    face = np.clip((skull.t - 0.5) / 0.3, 0, 1)
    # and round the back of it, behind the eyes and over the crown's rear edge, a fringe of yellow fluff
    rim = np.clip((-skull.v[:, 2] - 0.015) / 0.03, 0, 1) * np.clip((0.75 - skull.t) / 0.3, 0, 1) * np.clip((skull.t - 0.1) / 0.15, 0, 1)
    pale = np.maximum(0.12 + 0.88 * face, rim)[:, None]
    # The skull itself, the crown and the face between the eyes, is bare: black polished shell, a little rough, with
    # the fur only at the sides and behind.
    bare = (np.clip((skull.v[:, 2] + 0.04) / 0.03, 0, 1) * (1 - beside))[:, None]       # (the fringe behind the eyes too: that strip is polished black)
    m.add(skull, bone, HEAD * (1 - bare) + lin('#050605') * bare, fur=np.maximum((0.4 + 0.15 * face) * (1 - 0.8 * beside), 0.7 * rim) * (1 - 0.97 * bare[:, 0]), furcol=DUSK * (1 - pale) + STRAW * pale,
          comb=down * (1 - rim[:, None]) + HEAD_TURN @ V(0, 0.1, -0.5) * rim[:, None], soft=np.maximum(0.38 + 0.3 * face, 0.95 * rim),
          uv=(PART_HEAD, 0), **put)
    m.add(ball(V(0.065, 0.07, 0.035), 5, 10), bone, HEAD, fur=0.2, furcol=STRAW, comb=down, soft=0.2, uv=(PART_HEAD, 0), turn=HEAD_M,
          at=head_point(V(0, -0.09, 0.09)), skip=2)    # clypeus
    for p in (V(0, 0.17, 0.035), V(0.03, 0.155, 0.022), V(-0.03, 0.155, 0.022)):              # the three simple eyes
        m.add(ball(V(0.013, 0.013, 0.013), 3, 6), bone, EYE_C, mat=EYE, at=head_point(p), skip=2)

    for sgn, side in ((1, 'l'), (-1, 'r')):
        # a long oval let into the side of the head, only just proud of it
        eye = ball(V(0.046, 0.125, 0.064), 9, 14 if LEVEL < 2 else 10)      # (sparse: not a body shell, four sides)
        eye.v = eye.v @ rot(Z, -10 * RAD).T + V(0.152, 0.035, 0.015)
        m.add(eye, bone, EYE_C, mat=EYE, sgn=sgn, skip=3, **put)

        # antenna: a thin stalk up and out of the face, an elbow, a thicker ringed whip forwards and down
        elbow = ANT_BASE + ANT_SCAPE
        scape = rig.bone(f'ant_{side}_scape', head_point(ANT_BASE) * V(sgn, 1, 1), 'head')
        flag = rig.bone(f'ant_{side}_flag', head_point(elbow) * V(sgn, 1, 1), f'ant_{side}_scape')
        m.add(limb(ANT_BASE - unit(ANT_SCAPE) * 0.01, elbow, 0.0085, 0.008, n=5, sides=7), scape, DARK, sgn=sgn, skip=3, **put)
        whip = through([elbow, elbow + ANT_WHIP * V(0.38, 0.25, 0.36), elbow + ANT_WHIP * V(0.72, 0.6, 0.7), elbow + ANT_WHIP], 31)
        t = np.linspace(0, 1, 31)
        r = 0.0125 * (1 + 0.08 * np.cos(TAU * 10 * t)) * np.where(t > 0.94, 0.7, 1.0)
        r[0] *= 0.7
        m.add(loft(whip, r, sides=7), flag, DARK, sgn=sgn, skip=3, **put)

        jaw = rig.bone(f'mand_{side}', head_point(V(0.06, -0.17, 0.04)) * V(sgn, 1, 1), 'head')
        path = through([V(0.06, -0.17, 0.04), V(0.048, -0.19, 0.058), V(0.026, -0.198, 0.066), V(0.004, -0.2, 0.068)], 7)
        r = np.interp(np.linspace(0, 1, 7), (0, 0.33, 0.66, 1), (0.014, 0.013, 0.009, 0.004))
        m.add(loft(path, r, r * 0.6, sides=6, up=Z), jaw, DARK * 1.6, sgn=sgn, skip=2, **put)

    # the tongue, folded back under the head, and where it is when it is out: the same shell along two paths
    def tongue(points, radii):
        return loft(through(points, 11), np.interp(np.linspace(0, 1, 11), np.linspace(0, 1, 4), radii), sides=7, up=X)
    away = tongue([V(0, -0.185, 0.02), V(0, -0.2, -0.005), V(0, -0.195, -0.035), V(0, -0.18, -0.06)], (0.02, 0.017, 0.012, 0.006))
    out = tongue([V(0, -0.185, 0.02), V(0, -0.29, 0.035), V(0, -0.40, 0.045), V(0, -0.50, 0.05)], (0.02, 0.016, 0.011, 0.005))
    rng = m.add(away, bone, lin('#4a2a16'), skip=2, **put)
    return rng, (out.v if LEVEL < 2 else out.v[:0]) @ HEAD_M.T + HEAD_AT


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
    'f': [(0.30, -0.60, 0.75), (0.10, -0.55, -0.85), (0.05, -0.80, 0.60), (0.05, -0.60, 0.80)],
    'm': [(0.50, -0.70, -0.50), (0.10, -0.85, 0.50), (0.0, -0.90, 0.40), (0.0, -0.70, 0.70)],
    'h': [(0.40, -0.60, -0.70), (0.15, -0.97, 0.15), (0.05, -0.90, 0.40), (0.0, -0.75, 0.65)],
}


POLLEN_LOADS = []          # (vertex range, where its vertices are when it is there)


def leg(m, rig, key, sgn):
    side = 'l' if sgn > 0 else 'r'
    joints = [V(*p) for p in LEGS[key]]
    hind = key == 'h'
    parent = 'root'
    open_ = dict(caps=LEVEL < 2)        # sparse, a leg's bits are open tubes: their ends are inside one another
    for i, seg in enumerate(SEGMENTS):
        a, b = joints[i], joints[i + 1]
        name = f'leg_{key}{side}_{seg}'
        bone = rig.bone(name, a * V(sgn, 1, 1), parent)
        parent = name
        if LEVEL >= 3:
            # a speck's leg is one stick, hip to foot, on the thigh's bone: it swings and it tucks, and that is all
            if seg == 'femur':
                m.add(limb(joints[0], joints[5], 0.03, 0.014, n=2, caps=False), bone, LEG, sgn=sgn)
            continue
        if LEVEL == 2 and seg in ('coxa', 'tarsus'):
            continue                    # tiny: thigh, shin and a foot (below) are the leg
        if LEVEL == 2 and seg == 'basi':
            b = joints[5]               # the foot: all the way to the tip, in one
        if seg == 'coxa':
            shell, fur, furcol = limb(a + V(0, 0.03, 0), b, 0.045, 0.036, n=5, **open_), 0.85, STRAW
        elif seg == 'femur':
            shell, fur, furcol = limb(a, b, 0.036, 0.03, bulge=0.02 if hind else 0.017, **open_), 0.42, STRAW * 0.7
        elif seg == 'tibia':
            # the hind one is a blade that widens to the pollen basket
            shell = limb(a, b, 0.032, 0.078, flat=(0.36, 1.0), n=8, **open_) if hind else limb(a, b, 0.026, 0.04, **open_)
            fur, furcol = 0.34, STRAW * 0.5
        elif seg == 'basi':
            shell = limb(a, b, 0.056, 0.044, flat=(0.36, 1.0), **open_) if hind else limb(a, b, 0.026, 0.019, **open_)
            fur, furcol = 0.25, RUST
        else:
            t = np.linspace(0, 1, 13)
            r = (0.016 - 0.004 * t) * (1 + 0.2 * np.abs(np.sin(TAU * 2 * t)))
            shell, fur, furcol = loft(a + np.outer(t, b - a), r, sides=6), 0.12, RUST
        # the hair on a leg lies along it, towards the foot: seen end on, a hair is only a dot
        m.add(shell, bone, TARSUS if seg == 'tarsus' else LEG, fur=fur, furcol=furcol, comb=unit(b - a) * 1.5,
              soft=1.0 if seg == 'coxa' else 0.25, sgn=sgn)
        if hind and seg == 'tibia':
            # a load of pollen on the outside of the basket: nothing at rest (every vertex at its middle), a ball
            # in the target. A target only moves, it does not turn, so the ball is laid along the shin as it
            # hangs in flight, which is where it is seen.
            centre = a + (b - a) * 0.6 + V(0.045, 0, 0)
            full = ball(V(0.058, 0.058, 0.088), 6, 10)
            rng = m.add(SimpleNamespace(v=np.zeros_like(full.v), f=full.f), bone, POLLEN, at=centre, sgn=sgn)
            POLLEN_LOADS.append((rng, (full.v @ arc(Z, V(*TUCK['h'][1])).T + centre) * V(sgn, 1, 1)))
    tip, ahead = joints[5], unit(joints[5] - joints[4])
    for splay in (-0.6, 0.6):                       # two claws
        d = unit(ahead + np.cross(Y, ahead) * splay + V(0, -0.35, 0))
        m.add(loft(tip + np.outer(np.linspace(0, 1, 3), d * 0.03), (0.005, 0.004, 0.0015), sides=4), bone, DARK, sgn=sgn, skip=2)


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
FORE.length, FORE.wide = 1.2, 1.15
FORE.lead = rounded(spline((0, 0.2, 0.6, 0.85, 1.0), (0.015, 0.04, 0.06, 0.05, 0.03)), -0.07)
FORE.trail = rounded(spline((0, 0.15, 0.4, 0.65, 0.85, 1.0), (-0.015, -0.05, -0.20, -0.26, -0.23, -0.16)), -0.07)
# The veins are not modelled, they are painted (wing_maps, below): a net of named points, each (u along the span,
# w across from the leading edge to the trailing one), and the veins that run through them with how thick they
# start and end, in cm. This is a honeybee's: the costa and the radius run into the dark stigma on the leading
# edge, past it the long marginal cell, under that three submarginal cells in a row, then the big discoidal
# cells, and the outer fifth of the wing has no veins at all.
FORE.at = V(20, 476)        # where its root is in the picture, in pixels
FORE.nodes = {
    'c0': (0.0, 0.06), 'c1': (0.30, 0.05), 'st': (0.60, 0.05), 'st2': (0.665, 0.045),       # costa, stigma
    'r0': (0.0, 0.24), 'r1': (0.25, 0.15), 'r2': (0.43, 0.11),                              # radius
    'm0': (0.0, 0.48), 'm1': (0.20, 0.44), 'x': (0.335, 0.455), 'mb': (0.36, 0.45),         # media and cubitus, as one
    'rs': (0.405, 0.27), 'f': (0.50, 0.30), 'k': (0.555, 0.165),                            # up the basal vein, the fork, Rs's knee
    's1': (0.63, 0.15), 's2': (0.70, 0.15), 's3': (0.83, 0.135), 'ap': (0.925, 0.05),       # along Rs to the tip of the marginal cell
    'n1': (0.60, 0.385), 'n2': (0.70, 0.41), 'n3': (0.80, 0.455), 'n4': (0.89, 0.50),       # along the media
    'u1': (0.46, 0.62), 'u2': (0.58, 0.70), 'u3': (0.70, 0.72), 'u4': (0.79, 0.80),         # along the cubitus
    'a0': (0.0, 0.74), 'a1': (0.20, 0.81), 'a2': (0.33, 0.83), 'a3': (0.46, 0.875), 'a4': (0.56, 0.875), 'a5': (0.62, 0.98),
}
FORE.veins = [
    (('c0', 'c1', 'st'), 0.016, 0.013), (('r0', 'r1', 'r2', 'st'), 0.012, 0.011),
    (('st', 'st2'), 0.025, 0.02), (('st2', 'ap'), 0.007, 0.005),
    (('m0', 'm1', 'x', 'mb'), 0.011, 0.009), (('mb', 'rs', 'r2'), 0.008, 0.008), (('rs', 'f'), 0.007, 0.007),
    (('f', 'k', 's1', 's2', 's3', 'ap'), 0.007, 0.005), (('f', 'n1', 'n2', 'n3', 'n4'), 0.007, 0.0025),
    (('s1', 'n1'), 0.005, 0.005), (('s2', 'n2'), 0.005, 0.005), (('s3', 'n3'), 0.005, 0.005),
    (('mb', 'u1', 'u2', 'u3', 'u4'), 0.008, 0.0025), (('n1', 'u2'), 0.006, 0.006), (('n2', 'u3'), 0.005, 0.005),
    (('a0', 'a1', 'a2', 'a3', 'a4', 'a5'), 0.009, 0.004), (('x', 'a2'), 0.006, 0.006), (('u2', 'a4'), 0.006, 0.005),
]
HIND = wing_frame(V(0.13, 0.15, -0.04), 22 * RAD, 2 * RAD)
HIND.length, HIND.wide = 0.82, 1.15
HIND.lead = rounded(spline((0, 0.5, 0.9, 1.0), (0.01, 0.03, 0.02, 0.0)), -0.06)
HIND.trail = rounded(spline((0, 0.2, 0.45, 0.7, 0.9, 1.0), (-0.01, -0.10, -0.17, -0.16, -0.12, -0.09)), -0.06)
HIND.at = V(20, 180)
HIND.nodes = {
    'c0': (0.0, 0.10), 'c1': (0.40, 0.06), 'j': (0.50, 0.06), 'c2': (0.68, 0.06), 'c3': (0.84, 0.10),
    'm0': (0.0, 0.48), 'm1': (0.28, 0.42), 'x': (0.34, 0.425), 'mb': (0.42, 0.43),
    'n1': (0.56, 0.36), 'n2': (0.74, 0.40), 'u1': (0.50, 0.63), 'u2': (0.62, 0.74),
    'a0': (0.0, 0.76), 'a1': (0.24, 0.82), 'a2': (0.36, 0.96),
}
HIND.veins = [
    (('c0', 'c1', 'j', 'c2', 'c3'), 0.013, 0.005), (('m0', 'm1', 'x', 'mb'), 0.010, 0.008),
    (('mb', 'n1', 'n2'), 0.007, 0.0025), (('mb', 'u1', 'u2'), 0.007, 0.0025), (('j', 'n1'), 0.005, 0.005),
    (('a0', 'a1', 'a2'), 0.008, 0.004), (('x', 'a1'), 0.005, 0.005),
]


def wing_xy(w, u, across):
    """a point of the blade in its own plane, in cm: along the span from the root, and across (ahead is up)"""
    u = np.asarray(u, float)
    lead, trail = w.lead(u), w.trail(u)
    return np.stack([u * w.length, (lead + (trail - lead) * np.asarray(across, float)) * w.wide], axis=-1)


def wing_point(w, u, across):
    xy = wing_xy(w, u, across)
    return w.root + np.outer(xy[:, 0], w.span) + np.outer(xy[:, 1], w.chord)


# ---- the wings' picture ------------------------------------------------------------------------------------------------------
# Three maps of both blades laid flat, the fore wing above the hind one, at PX pixels to the cm:
#   bee-wing.png     the colour: a film stained amber at the root and along the veins, the veins brown
#   bee-wing-n.png   the relief as a normal map: veins stand up, the film climbs to them, wrinkles along the span
#   bee-wing-m.png   R how clear it is (no light through a vein), G how rough, and how thick the film is where it
#                    shimmers, in soft patches
# Nothing is drawn by hand: the veins are the nets above, each point nudged a little by the seed, so SEED is
# another bee's wings.
TEX_W, TEX_H, PX, SEED = 1024, 576, 820.0, 28


def wing_segments(w, rng):
    """the veins of one blade as straight bits: (from, to, radius at either end), in the blade's plane, cm"""
    at = {}
    for name, (u, across) in w.nodes.items():
        u = float(np.clip(u + rng.normal(0, 0.006), 0, 0.995)) if u > 0 else 0.0
        at[name] = wing_xy(w, u, float(np.clip(across + rng.normal(0, 0.008), 0, 1)))
    lines = [(through(np.array([at[n] for n in names]), 6 * (len(names) - 1) + 1), r0 * 0.55, r1 * 0.55) for names, r0, r1 in w.veins]
    # and the edge itself: a stout leading edge, a hair of a trailing one, and round the tip between them
    u = np.sin(np.linspace(0, 1, 60) * math.pi / 2) * 0.997
    lines += [(wing_xy(w, u, 0.0), 0.005, 0.0025), (wing_xy(w, u, 1.0), 0.002, 0.002),
              (wing_xy(w, np.full(9, 0.997), np.linspace(0, 1, 9)), 0.0025, 0.002)]
    segs = []
    for p, r0, r1 in lines:
        r = np.linspace(r0, r1, len(p))
        segs += [(p[i], p[i + 1], r[i], r[i + 1]) for i in range(len(p) - 1)]
    return segs


def smooth_noise(rng, sx, sy):
    """noise blurred sx pixels along the span and sy across it, of unit spread"""
    f = np.fft.rfft2(rng.standard_normal((TEX_H, TEX_W)))
    fy, fx = np.fft.fftfreq(TEX_H)[:, None], np.fft.rfftfreq(TEX_W)[None, :]
    n = np.fft.irfft2(f * np.exp(-2 * math.pi ** 2 * ((fx * sx) ** 2 + (fy * sy) ** 2)), s=(TEX_H, TEX_W))
    return n / n.std()


def wing_maps():
    rng = np.random.default_rng(SEED)
    off = np.full((TEX_H, TEX_W), 0.08)             # how far outside the nearest vein, cm
    ridge = np.zeros((TEX_H, TEX_W))                # the veins' own roundness
    stout = np.full((TEX_H, TEX_W), 0.004)          # the radius of the nearest vein
    for w in (FORE, HIND):
        for a, b, ra, rb in wing_segments(w, rng):
            pad = max(ra, rb) + 0.07
            x0, y0 = np.clip(np.floor((np.minimum(a, b) - pad) * PX + w.at).astype(int), 0, (TEX_W, TEX_H))
            x1, y1 = np.clip(np.ceil((np.maximum(a, b) + pad) * PX + w.at).astype(int), 0, (TEX_W, TEX_H))
            if x1 <= x0 or y1 <= y0:
                continue
            px, py = np.meshgrid((np.arange(x0, x1) + 0.5 - w.at[0]) / PX, (np.arange(y0, y1) + 0.5 - w.at[1]) / PX)
            ab = b - a
            t = np.clip(((px - a[0]) * ab[0] + (py - a[1]) * ab[1]) / (ab @ ab + 1e-12), 0, 1)
            d = np.hypot(px - a[0] - t * ab[0], py - a[1] - t * ab[1])
            r = ra + (rb - ra) * t
            here = (slice(y0, y1), slice(x0, x1))
            closer = d - r < off[here]
            off[here] = np.where(closer, d - r, off[here])
            stout[here] = np.where(closer, r, stout[here])
            ridge[here] = np.maximum(ridge[here], np.sqrt(np.clip(1 - (d / r) ** 2, 0, 1)) * np.sqrt(r / 0.009))

    vein = np.clip(0.5 - off * PX, 0, 1)[..., None]                 # 1 on a vein, a pixel of soft edge
    near = np.exp(-np.clip(off, 0, 1) / 0.018)                      # 1 beside a vein, gone a fifth of a mm out
    yy, xx = np.mgrid[0:TEX_H, 0:TEX_W]
    along = np.where(yy >= 220, (xx - FORE.at[0]) / (PX * FORE.length), (xx - HIND.at[0]) / (PX * HIND.length))
    root = np.exp(-np.clip(along, 0, 1) / 0.14)
    cloud = np.clip(0.5 + 0.25 * smooth_noise(rng, 34, 14), 0, 1)
    wrinkle, speck = smooth_noise(rng, 16, 2.2), smooth_noise(rng, 1.1, 1.1)

    film = lin('#fffaf0') + (lin('#d99a45') - lin('#fffaf0')) * np.clip(root * 0.85 + near * 0.12, 0, 1)[..., None]
    film = film * (1 - 0.12 * np.clip((along - 0.75) / 0.25, 0, 1))[..., None]        # a little smoke at the tip
    brown = lin('#6a4320') + (lin('#2a180b') - lin('#6a4320')) * np.clip((stout - 0.002) / 0.006, 0, 1)[..., None]
    colour = (film * (1 - vein) + brown * vein) ** (1 / 2.2)

    height = ridge * 3.5 + near * 1.4 + wrinkle * 0.22 + np.clip(speck - 1.3, 0, 3) * 0.2      # in pixels
    gy, gx = np.gradient(height)
    normal = np.stack([-gx, gy, np.ones_like(gx)], axis=-1)       # glTF's v runs down the picture, hence +gy
    normal = normal / np.linalg.norm(normal, axis=-1, keepdims=True) * 0.5 + 0.5

    clear = (1 - vein[..., 0]) * (0.99 - 0.25 * root - 0.03 * cloud)
    rough = 0.55 * vein[..., 0] + (1 - vein[..., 0]) * (0.06 + 0.16 * cloud)
    for name, rgb, data in (('bee-wing.png', colour, False), ('bee-wing-n.png', normal, True),
                            ('bee-wing-m.png', np.stack([clear, rough, ridge], axis=-1), True)):
        img = bpy.data.images.new(name, TEX_W, TEX_H, alpha=False)
        if data:
            img.colorspace_settings.name = 'Non-Color'
        img.pixels.foreach_set(np.concatenate([np.clip(rgb, 0, 1), np.ones((TEX_H, TEX_W, 1))], axis=-1).astype(np.float32).ravel())
        img.filepath_raw = os.path.join(os.path.dirname(OUT), name)
        img.file_format = 'PNG'
        img.save()
        print('wrote', name, f'{os.path.getsize(img.filepath_raw) / 1024:.0f} kB')


def wing(m, rig, w, name, sgn):
    bone = rig.bone(name, w.root * V(sgn, 1, 1), 'root')
    nu, nv = ((28, 9), (12, 4), (5, 2), (3, 2))[LEVEL]
    u = np.sin(np.linspace(0, 1, nu) * math.pi / 2) * 0.997           # closer together at the tip
    v = np.concatenate([wing_point(w, u, j / (nv - 1)) for j in range(nv)])         # index j * nu + i
    f = [(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1)]
    # only the film: the veins, its colour and its relief are in the picture, which it wears by these coordinates
    uv = np.concatenate([(w.at + wing_xy(w, u, j / (nv - 1)) * PX) / V(TEX_W, TEX_H) for j in range(nv)])
    m.add(SimpleNamespace(v=v, f=f), bone, MEMBRANE, mat=WING, uv=uv, sgn=sgn)


def wing_turns(sgn, kind):
    side = 'l' if sgn > 0 else 'r'
    if kind in ('up', 'down'):
        # both blades about the forewing's root: they are hooked together in flight. The stroke is not straight up
        # and down: the top of it is up and back over the abdomen, the bottom down and a little ahead
        r = rot(X, -30 * RAD) @ rot(Z, 70 * RAD) if kind == 'up' else rot(X, 15 * RAD) @ rot(Z, -45 * RAD)
        r = about(r, FORE.root)
        fore = hind = r
    else:
        # folded: swept straight back over the abdomen, the hind blade under the fore one, tipped up a little to clear it
        def fold(w, yaw, roll, pitch):
            r = rot(Y, yaw * RAD)
            r = rot(r @ w.span, roll * RAD) @ r
            return about(rot(X, pitch * RAD) @ r, w.root)
        fore, hind = fold(FORE, 76, 0, 8), fold(HIND, 62, 0, 7)
        if sgn > 0:             # the two pairs cross over the back: the left one lies on top
            fore[1, 3] += 0.012
            hind[1, 3] += 0.012
    return {f'wing_{side}_fore': mirrored(fore, sgn), f'wing_{side}_hind': mirrored(hind, sgn)}


# ---- putting it together ---------------------------------------------------------------------------------------------------
PARTS = ['thorax', 'abdomen', 'sting', 'head', 'antenna', 'mandible', 'fore leg', 'middle leg', 'hind leg', 'pollen basket',
         'fore wing', 'hind wing', 'tongue']


def part_of(bone):
    """the part of the bee the shells on a bone are, as a place in PARTS"""
    for start, part in (('abd_5', 'sting'), ('abd_', 'abdomen'), ('head', 'head'), ('ant_', 'antenna'), ('mand_', 'mandible'),
                        ('leg_f', 'fore leg'), ('leg_m', 'middle leg'), ('leg_h', 'hind leg'), ('wing_', 'fore wing')):
        if bone.startswith(start):
            if part == 'hind leg' and bone.endswith('_tibia'):
                part = 'pollen basket'
            if part == 'fore wing' and bone.endswith('_hind'):
                part = 'hind wing'
            return PARTS.index(part)
    return PARTS.index('thorax')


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
    # which part of a bee each vertex is, for the page to name (_PART): by the bone it is on, and the tongue by
    # where it was put. The eyes are a material of their own and need no number.
    names = list(rig.ix)
    m.part = np.array([part_of(names[b]) for b in m.bone], float)
    m.part[tongue_range] = PARTS.index('tongue')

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
    loaded = m.v.copy()
    for rng, full in POLLEN_LOADS:
        loaded[rng] = full
    targets['pollen'] = loaded

    for sgn, side in ((1, 'l'), (-1, 'r')):
        for kind in ('up', 'down', 'fold'):
            target(f'wing_{side}_{kind}', wing_turns(sgn, kind))
        # twist: the leading edge down, the trailing edge up, as a shear so it can be driven both ways
        mine = np.isin(m.bone, [rig.ix[f'wing_{side}_fore'], rig.ix[f'wing_{side}_hind']])
        across = (m.v - FORE.root * V(sgn, 1, 1)) @ (FORE.chord * V(sgn, 1, 1)) + 0.08
        targets[f'wing_{side}_twist'] = m.v + np.outer(np.where(mine, -0.55 * across, 0), FORE.normal * V(sgn, 1, 1))

    plates = [f'abd_{k}' for k in range(6)]
    # down is mostly a hinge at the waist, as it hangs in flight, and a little curl along it
    target('abdomen_down', {p: rot(X, (-34 if k == 0 else -3) * RAD) for k, p in enumerate(plates)})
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
    whip = HEAD_TURN @ ANT_WHIP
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


def occlusion(m):
    """How much of the sky each vertex sees, 0 to 1, baked: rays over the half of the world its normal faces,
    against the bee itself (not its wings, which are film), a hit counting less the further off it is. So it is
    dark where shell meets shell (neck, waist, the roots of the legs, between the plates) and underneath, where
    the legs and the body stand over each other. And a little darker downwards whatever is there: light comes
    from above. The page multiplies the colours by it: the shell, the painted coats, the hair that grows there."""
    from mathutils.bvhtree import BVHTree
    solid = [f for f, mat in zip(m.f, m.mat) if mat != WING]
    tree = BVHTree.FromPolygons([tuple(p) for p in m.v], solid)
    normal = np.zeros_like(m.v)
    for f in m.f:
        p = m.v[list(f)]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        for i in f:
            normal[i] += n
    normal /= np.maximum(np.linalg.norm(normal, axis=1), 1e-12)[:, None]
    rng = np.random.default_rng(28)
    rays, reach = 32, 0.4
    dirs = rng.normal(size=(rays, 3))
    dirs /= np.linalg.norm(dirs, axis=1)[:, None]
    out = np.ones(len(m.v))
    for i, (p, n) in enumerate(zip(m.v, normal)):
        dark = total = 0.0
        for d in dirs:
            c = float(d @ n)
            if c < 0:
                d, c = -d, -c
            hit = tree.ray_cast(Vector(p + n * 0.006), Vector(d), reach)
            total += c
            if hit[0] is not None:
                dark += c * (1 - hit[3] / reach)
        out[i] = 1 - dark / total if total > 0 else 1.0      # a shell folded to a point (the pollen) has no normal
    out = 0.25 + 0.75 * out ** 1.3
    return out * (0.78 + 0.22 * np.clip((m.v[:, 1] + 0.3) / 0.5, 0, 1))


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
    furcol = me.attributes.new('_FURCOL', 'FLOAT_VECTOR', 'POINT')
    furcol.data.foreach_set('vector', m.furcol.ravel())
    comb = me.attributes.new('_COMB', 'FLOAT_VECTOR', 'POINT')
    comb.data.foreach_set('vector', m.comb.ravel())
    soft = me.attributes.new('_SOFT', 'FLOAT', 'POINT')
    soft.data.foreach_set('value', m.soft)
    part = me.attributes.new('_PART', 'FLOAT', 'POINT')
    part.data.foreach_set('value', m.part)
    shade = me.attributes.new('_AO', 'FLOAT', 'POINT')
    shade.data.foreach_set('value', occlusion(m))
    corner = np.zeros(len(me.loops), dtype=np.int32)
    me.loops.foreach_get('vertex_index', corner)
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', m.uv[corner].ravel())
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
        export_texcoords=True, export_normals=True, export_tangents=False, export_materials='EXPORT',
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
    47 targets of mostly nothing are most of the file. Rewrite the normals sparse too."""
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
    'ref1': (V(-3.5, -0.2, 1.6), V(0, -0.2, -0.3), 50, -14),
    'ref2': (V(3.4, 0.35, 1.9), V(0, -0.1, -0.25), 50, -8),
    'ref3': (V(2.5, 0.7, 2.3), V(0, -0.05, -0.15), 62),         # and standing, from ahead on its left, close
}
POSES = {
    'fly': dict(legs_tuck=1, wing_l_up=1, wing_r_up=1, abdomen_down=0.8, head_down=0.2, antenna_l_up=0.8, antenna_r_up=0.8),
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
    if not LOW:
        wing_maps()                 # the pictures are the same for both
    m, targets = build()
    ob = assemble(m, targets)
    lo, hi = m.v.min(axis=0), m.v.max(axis=0)
    tris = sum(len(f) - 2 for f in m.f)
    print(f'{len(m.v)} vertices, {tris} triangles, {len(targets)} targets')
    print('bounds (x, y, z):', np.round(lo, 3), np.round(hi, 3))
    export(ob)
    if RENDER and not LOW:
        # the renders have no hair: paint its colour on the shell, so the tones can be held against a photograph
        k = np.clip(m.fur * 1.5, 0, 1)[:, None] * 0.85
        tone = m.col * (1 - k) + m.furcol * k
        ob.data.color_attributes['Col'].data.foreach_set('color', np.concatenate([tone, np.ones((len(tone), 1))], axis=1).ravel())
        ob.data.update()
        cam = setup_render()
        keys = ob.data.shape_keys.key_blocks
        for view in () if REF else ('side', 'front', 'above', 'quarter', 'face'):
            shoot(cam, 'bee-' + view, view)
        for pose, weights in POSES.items():
            for name, w in weights.items():
                keys[name].value = w
            views = {'fly': ('quarter', 'front', 'ref1', 'ref2'), 'stroke': ('front',), 'fold': ('above', 'side', 'behind', 'ref3'),
                     'walk': ('above', 'quarter'), 'sting': ('side',), 'feed': ('side',), 'look': ('face',)}[pose]
            for view in views:
                if REF and not view.startswith('ref'):
                    continue
                shoot(cam, f'bee-{pose}-{view}', view)
            for name in weights:
                keys[name].value = 0


main()
