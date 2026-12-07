# Cedar explode: web export (for the step-5 explorer page)

Made by Blender Artist from `team-cedar/A1/explode/cedar_explode.blend` with `explode/web_export.py`. It was checked by re-importing every GLB (`explode/web_verify.py`, results in `web_check.json`).
All build-up layers are **conceptual** (illustrative build-ups, not specifications). Please show the note "CONCEPTUAL: build-up layers, not specifications" wherever layers are visible.

## Files
| File | Contents | Nodes | Triangles | MB |
|---|---|---|---|---|
| `cedar_existing.glb` | existing structure: the 310 segmented building elements (walls, slabs, windows, roof, stair, built-ins…) | 310 | 78,404 | 1.65 |
| `cedar_furniture.glb` | furniture and plants (15 plants are an empty node with mesh children) | 101 | 311,951 | 4.79 |
| `cedar_wall_layers.glb` | wall build-ups: exterior and interior | 121 | 53,222 | 0.63 |
| `cedar_floor_layers.glb` | GF floor build-up (2 × 6 layers) + FF slab build-up (4 layers) | 16 | 11,392 | 0.10 |
| `cedar_foundation.glb` | strip footings + soil/backfill | 16 | 428 | 0.02 |
| `cedar_roof_layers.glb` | roof build-up (5 layers) + concealed gutter | 6 | 232 | 0.01 |
| `cedar_drainage.glb` | 3 downpipes | 3 | 276 | 0.01 |
| `explode_web.json` | the explode data for every node (Y-up), see below | | | |
| **total** | | **573** | **455,905** | **7.21** |

- **Compression:** Draco (KHR_draco_mesh_compression), position quantization 20 bits. Load the files with `GLTFLoader` + `DRACOLoader`.
- **Materials:** no textures and no UVs. Each group / layer type has one neutral grey material named `grey_<kind>`:
  - existing, furniture: 0.985
  - finish: 0.84
  - screed: 0.76
  - insulation: 0.92
  - base: 0.70
  - structure: 0.52
  - soil: 0.78
  - vapour: 0.36
  - membrane: 0.28
  - gutter: 0.40
  - drainage: 0.30

  These are sRGB values, the same greys as the review pictures.
- **Node names:** every node name is exactly its key in `explode_web.json` → `objects`, i.e. the element / layer id or the furniture object name. All nodes are at the root (no parents), except the plant children, which are named `<id>|<mesh>`.
- **Not exported (29 objects):** the site context: landscape, sea, cliff, pool, site surface, site lights, garden plants, and the drive block `GF_SLAB_01` / garden / terrace. The page doesn't need them. At e = 0, the review stills show the house without its site too. They are listed in `not_exported`. If the page ever wants the landscape at e = 0, ask for a `cedar_site.glb`.

## Axes
- glTF / three.js: Y up, right-handed, metres.
- Blender world (x, y, z) maps to web (x, z, −y): web +X = east, web +Y = up, web +Z = south.
- The node transforms in the GLBs and every vector in `explode_web.json` are already converted. Use them as they are.

## Explode formula (e = explode factor 0..1)
```js
const ss = (t0, t1, e) => { const s = Math.min(Math.max((e - t0) / (t1 - t0), 0), 1); return s * s * (3 - 2 * s); };
// once, after loading: node.userData.p0 = node.position.clone()
node.position.copy(node.userData.p0);
for (const v of rec.vectors) {
  const [t0, t1] = stages[v.stage];
  node.position.addScaledVector(new THREE.Vector3(...v.v), ss(t0, t1, e));
}
```
- Translation only: rotation and scale never change. At e = 0 every term is exactly 0, so the model is exactly in place.
- Play 0 → 1 → 0 with the same function. The reverse is the same curve backwards.
- Stages:
  - **A** (0.14–0.44): storeys separate vertically.
  - **B** (0.44–0.70): floor, roof and foundation build-ups split vertically.
  - **C** (0.70–1.00): wall build-ups split outward along each wall normal (pure web X or Z).
- An object never moves on two axes at once. 36 objects (FF wall layers and FF facade parts) go up in A/B and then out in C.
- Distances: storey gap 0.9 m; floor / roof / wall layer gap 0.35 m. The exploded house is about 19.3 × 17.8 × 14.8 m (web X × Y × Z).
- Preview speed used for review: 0 → 1 in 3.5 s, holds of 0.5 s.

## Fade (the cross-fade at the start)
`fade.t = [0.00, 0.14]`, smoothstep: `w = ss(0, 0.14, e)`. Nothing moves inside the fade window (stage A starts at 0.14). Each record has `opacity`:

| `opacity` | Count | Opacity | What |
|---|---|---|---|
| `always` | 348 | 1 | existing structure that stays, furniture, plants, downpipes |
| `fade_out` | 66 | 1 − w | the existing shells that hold the build-up layers (exterior walls and their face planes, FF slab shell, roof shell `RF_ROOF_02/03/04`), plus the 19 hidden-while-exploded elements. From e ≥ 0.14 on they are invisible: set `visible = false`. |
| `fade_in` | 159 | w | every build-up layer. Invisible at e = 0, so e = 0 is the original look. |

- **Transparency:** for faded objects, use `material.transparent = true` and `opacity` while 0 < w < 1. Use `depthWrite = true` for the opaque ones.
- **Materials per mesh:** the GLB materials are shared per grey, so clone the material per mesh (or per opacity set) before fading.
- **Optional:** a picture-like cross-fade gives the smoothest result, e.g. render the two states and blend. The Blender preview does this.

## Visibility rules
- The layers_v2 rules are in `visibility_rules_layers_v2`: hide the drive block, garden and terrace whenever the GF floor layers or the foundation are shown.
- Those three objects are not exported, so nothing to do unless a site GLB is added later. If it is, fade them out with the `fade_out` set.
- **Hidden while exploded** (`hide_exploded`, 19 elements; each record has `hidden_while_exploded` with the reason):
  - `FF_LIGHT_02`, `FF_BAL_INT_05`, `FF_TRIM_01`, `FF_ROOF_01`, `FF_TRIM_02`
  - `FF_FURN_01`, `FF_FURN_02`, `FF_BUILTIN_01`
  - `GF_TRIM_01`, `GF_FURN_12`, `GF_LIGHT_01`
  - `FF_FRAME_EXT_S_23`, `FF_BAL_EXT_S_03`, `GF_FRAME_EXT_S_01`, `FF_FRAME_EXT_S_05`, `FF_FRAME_EXT_W_02`, `GF_FRAME_EXT_W_35`
  - the two pendant lamps `f:modern_ceiling_lamp_01:…#GONE`

  They cross a storey line or a build-up plane, so they can't move without passing through something. They fade out with the shells.
- **Closed walls:** interior walls stay closed (their layers sit inside the visible interior wall shells). So do 3 exterior walls at re-entrant corners: `GF_WALL_EXT_S_03`, `GF_WALL_EXT_S_04`, `GF_WALL_EXT_W_03`. Their layers fade in like the others but don't split outward.

## View tags (layers only; the field is `view`)
- `structure`: every build-up layer, 159 of them, plus the 3 downpipes. That's walls, floors, roof, gutter, footings and soil.
- `insulation`: 27 layers:
  - all 23 layers of kind `insulation`: 19 wall thermal insulation layers; FF slab impact / thermal insulation (1); GF floor insulation (2); roof insulation (1);
  - the roof vapour control layer (kind `vapour`, 1);
  - the membranes (kind `membrane`, 3): 2 GF floor damp-proof membranes and the roof waterproof membrane.
- Existing elements and furniture have no `view` tag; they are the context.
- Suggested "Insulation view": show `insulation`-tagged layers solid and everything else ghosted.

## Other fields per record
- `glb`, `web_group`, `group` (the explode group from Blender), `kind` (element / layer / downpipe / furniture_or_plant)
- `id`, `type` (element type), `parent` (host element of a layer), `layer_kind`, `storey`, `facade_wall` (for facade parts)
- `bbox_yup` (world bbox at e = 0, web axes, for picking / framing)
