# 28 / Hive

2026-11-28

A honeybee worker, modelled in code and posed with morph targets only: no skeleton in the file, the page mixes
46 targets (legs, wings, abdomen, head, antennae, mouth).

```sh
pnpm -C 28 dev                                                             # http://localhost:5128, sliders in dev or with ?settings
/Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py     # rebuild public/bee.glb
... -- render                                                              # and process/bee-*.png
```

## How

- `model/bee.py` builds the bee from overlapping closed shells (lofts), each rigid on one bone of a rig that only
  exists in the script. A target is that rig posed, and the difference written down per vertex.
- A target is linear and a rotation is not: halfway to a 60 degree target a limb is 13 % short. So what swings both
  ways has a target each way (`fwd` / `back`, `up` / `down`), and wing twist is a shear so it can go negative.
- Blender 5.2 adds a shape key at value 1, not 0: forty-six of them at once is a very small bee.
- The exporter writes target positions sparse but target normals in full (3.8 of 4.5 MB). `slim()` rewrites the
  normals sparse: 1.2 MB.

## Targets

`leg_{f,m,h}{l,r}_{fwd,back,lift}`, `legs_tuck`, `wing_{l,r}_{up,down,twist,fold}`,
`abdomen_{down,up,left,right,stretch}`, `head_{left,right,up,down,tilt_l,tilt_r}`, `antenna_{l,r}_{up,down,out}`,
`mandibles_open`, `tongue_out`. Per vertex: `COLOR_0` (linear) and `_FUR` (where hair should grow, unused so far).
