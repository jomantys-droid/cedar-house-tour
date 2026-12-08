# Cedar · Heating view: notes for the Web Designer

**CONCEPTUAL / ILLUSTRATIVE INSTALLATION: "illustrative arrangement, not verified engineering design".** There is no heating documentation for Cedar.
- Every modelled element is conceptual (`basis: "conceptual"`).
- No specifications, pipe diameters, temperatures, outputs, capacity, products or compliance are claimed.
- **Zone plate thickness (0.015 m) and the lead / riser sections are display sizes only**, not specifications.

Show the label and the note whenever the Heating view is on.

## Files
| File | What |
|---|---|
| `cedar_heating.glb` | 71 nodes, 1,864 triangles, Draco-compressed, Y-up. Node name = record `id` (`H1_…`). Load it with `DRACOLoader`, as for the A1 / E1 / P1 GLBs. |
| `heating_web.json` | Label and note, `groups`, `toggles`, `objects` (one record per node), `unresolved` (cut-outs, passage breaks, other items, each with `reason` and `decision`), `area_by_room_m2`, `owner_decisions`, explode `stages` / `fade` / `formula`. |
| `explode_web_h1.json` | `P1/web/explode_web_p1.json` with the 71 heating records appended (`h1_heating.appended`). The A1, E1 and P1 records are unchanged. |
| `web_check.json` | Ids match both ways (0 missing, 0 extra). Max bbox difference 3.4e-6 m (limit 1e-4). |

## Object record (`objects[id]`)
The fields are: `id, type, toggle_group, floor, room, manifold, host_layer, conceptual: true, status, basis, label, reason, kind: "heating", opacity: "fade_in", vectors[{stage, v}], bbox_yup`.
- `type` is one of `zone-plate`, `manifold`, `riser`, `lead`, `open-end`.
- `toggle_group` is one of `zones`, `manifolds`, `risers`, `leads`, `open ends`.
- `status` is `modelled`, or `unresolved` for the two grey open-end markers (the heat source, which is not drawn).

## The Heating view
1. **House ghosted.** All A1 nodes are light and semi-transparent (about 0.15–0.3). Hide E1 and P1, or offer them as optional overlays. The heating nodes are drawn opaque on top.
2. **Colours:**
   - zone plates in a subtle orange `#E8A66A`;
   - leads `#C9702F`;
   - manifolds and risers in a darker orange `#9C4F1E`;
   - open ends in grey `#8C8C8C`.
3. **The gaps are intentional. Do not fill them.**
   - The zone plates have cut-outs where they would cross under an E1 conduit (owner decision 4: 32 crossing gaps, "vertical separation and compatibility not verified").
   - They also go around existing screed holes (decision 11: 10 holes).
   - The leads break at those gaps, at passages with no screed (14 breaks) and at the A1 screed seams.
   - The riser slab crossing is not drawn (decision 5).
   - Keep the plates flat and thin so the gaps stay readable from above.
4. **Toggles** (`toggles` in heating_web.json):
   - one checkbox per group: zones, manifolds, risers, leads, open ends;
   - by floor: GF, FF;
   - by manifold: MF-G, MF-FW, MF-FE (record field `manifold`).

   Add a hover / click inspector showing `id`, `label`, `room`, `host_layer`, `status`, `basis` and `reason`.
5. **Side panel.**
   - List `unresolved[]` with `reason` and `decision`.
   - Show the heated area per room from `area_by_room_m2`: planned → after the cut-outs.
   - Unheated by decision: west wing, porch, balcony, the kitchen strips beside the island, under the bath / hearth / kitchen units / bed platform. These have **no geometry**.
6. **Explode.** The same formula and stages as A1 / E1 / P1:
   - `position = p0 + Σ v · smoothstep(t0, t1, e)`;
   - zones and leads carry their screed's vectors, manifolds their wall finish's, risers their wall structure's;
   - `opacity: fade_in`: invisible at e = 0, fading in over the layer fade.

## Do not
- Add a boiler, heat pump, pipes, radiators, a towel rail, controls or any route that is not in the records.
- Join the open ends to the P1 hot-water source. The heat source is separate and unresolved (decision 1).
- Bridge the gaps, thicken plates or leads to imply sizes, or label anything with ratings, temperatures or products.
- Change the A1 / E1 / P1 nodes beyond the ghost in this view.
