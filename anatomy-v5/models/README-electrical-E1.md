# Cedar · Electrical view: notes for the Web Designer

**CONCEPTUAL / ILLUSTRATIVE INSTALLATION.** There is no electrical documentation for Cedar. This is not a design: it has no circuit specifications, ratings, cable sizes, products, or code / compliance claims. Show that label every time the Electrical view is on.

## Files
| File | What |
|---|---|
| `cedar_electrical.glb` | 105 nodes, 3,548 triangles, Draco-compressed, Y-up. Node name = record `id` (`E1_…`). Load it with `DRACOLoader`, the same way as the A1 GLBs. |
| `electrical_web.json` | Labels, circuits (id, generic name, colour, object and triangle counts), `objects` (one record per node), `highlighted_fittings`, `unresolved`, explode `stages` / `fade` / `formula`. |
| `explode_web_e1.json` | The A1 `explode_web.json` with the 105 electrical records appended. The A1 records are unchanged. |
| `web_check.json` | Ids match both ways (0 missing, 0 extra). Max bbox difference 3.0e-6 m (limit 1e-4). |

## Object record (`objects[id]`)
`id, circuit, type, status, room, host_layer, conceptual: true, label, material, kind: "electrical", opacity: "fade_in", vectors[{stage, v}], bbox_yup`.

`type` is one of: `board`, `riser`, `conduit`, `plate-socket`, `plate-switch`, `stub-unresolved`, `supply-entry`.

## The Electrical view
1. **House ghosted.** All A1 nodes are drawn light and semi-transparent (opacity about 0.15–0.3, no depth write). The electrical nodes are opaque on top.
2. **Existing light fittings highlighted.** `highlighted_fittings[circuit].in_web_glbs` lists element ids that are already in the A1 GLBs. Tint them warm (about `#F5DB73`) or give them a soft emissive glow.
   - Do not add markers or new fittings.
   - Ids in `not_in_web_glbs` (e.g. site lights) have no web node; skip them.
   - `fittings_yup` gives each point position, for tooltips only.
3. **Cables in subtle yellows, one per circuit.** Use `circuits[].colour`. The board, riser and supply entry are dark gold (`DB`).
4. **Unresolved.** The 3 `stub-unresolved` nodes are grey and dashed in the geometry. Keep them grey (about `#9A9A9A`), never yellow. List `unresolved[]` (23 records) in a side panel with their `reason`. Those records have no geometry.
5. **Circuit toggles.** One checkbox per `circuits[].id`. Show or hide every node whose record `circuit` matches. Add a hover / click inspector that shows `id`, `label`, `room`, `host_layer` and `status`.
6. **Explode.** The same formula and stages as A1:
   - `position = p0 + Σ v · smoothstep(t0, t1, e)`.
   - Each electrical node carries its host layer's vectors, so it moves with its host.
   - `opacity: fade_in` means invisible at e = 0, fading in over the layer fade (`fade.t`).
   - Rotation and scale never change.

## Do not
- Do not add routes, labels with ratings or products, or anything that is not in the records.
- Do not change the A1 nodes beyond the ghost / tint in this view.
