# Cedar · Plumbing view: notes for the Web Designer

**CONCEPTUAL / ILLUSTRATIVE INSTALLATION.** There is no plumbing documentation for Cedar.
- Every modelled element is conceptual. The waste stack **WS1 requires technical verification**.
- No pipe diameters, gradients, connections, equipment specifications, products or compliance are claimed.
- **Pipe thickness in the GLB is a display size only** (`display_size_m`), not a diameter.

Show the label and the verification note whenever the Plumbing view is on.

## Files
| File | What |
|---|---|
| `cedar_plumbing.glb` | 17 nodes, 476 triangles, Draco-compressed, Y-up. Node name = record `id` (`P1_…`). Load it with `DRACOLoader`, as for the A1 / E1 GLBs. |
| `plumbing_web.json` | Labels, `systems` (id, colour, counts), `objects` (one record per node), `unresolved` (with reasons and the owner's decision numbers), `interfaces`, `dropped_runs`, `not_in_model`, explode `stages` / `fade` / `formula`. |
| `explode_web_p1.json` | `E1/web/explode_web_e1.json` with the 17 plumbing records appended. The A1 and E1 records are unchanged. |
| `web_check.json` | Ids match both ways (0 missing, 0 extra). Max bbox difference 4.4e-6 m (limit 1e-4). |

## Object record (`objects[id]`)
The fields are: `id, system, type, status, room, host_layer, conceptual: true, needs_verification, label, display_size_m, material, kind: "plumbing", opacity: "fade_in", vectors[{stage, v}], bbox_yup`.
- `system` is one of `supply-cold`, `hot`, `waste`.
- `type` is one of `supply-entry`, `pipe`, `stack`, `connection-stub`, `open-end`.
- `status` is `modelled`, or `unresolved` for the grey open-end markers.

## The Plumbing view
1. **House ghosted.** All A1 nodes are light and semi-transparent (about 0.15–0.3). Hide the E1 electrical, or offer it as an optional overlay. The plumbing nodes are drawn opaque on top.
2. **Colours by system:**
   - cold / supply in subtle blue `#4F86C6`;
   - hot in subtle red `#C8574B`;
   - waste in grey-brown `#8A7560`.
3. **Unresolved:** the `open-end` nodes are grey (`#8C8C8C`). They mark where something continues that is not modelled:
   - the supply outside the wall;
   - the hot-water source;
   - the stack bottom and top;
   - the bath filler;
   - the bath trap.

   List `unresolved[]` (15 records) in a side panel with `reason` and `decision`. This includes the decision-8 items (outdoor taps, balcony drain, pool equipment), which have **no geometry**.
4. **System toggles.** One checkbox per `systems[].id`, plus "open ends". Add a hover / click inspector showing `id`, `label`, `room`, `host_layer`, `status` and `needs_verification`.
5. **Explode.** The same formula and stages as A1 / E1:
   - `position = p0 + Σ v · smoothstep(t0, t1, e)`;
   - each node carries its host layer's vectors (E wall structure, FF screed, FF floor finish);
   - `opacity: fade_in`: invisible at e = 0, fading in over the layer fade.
6. **Gaps are intentional.** The cold / hot risers and WS1 show a gap where they cross the FF slab. The owner decided that no plumbing is drawn inside the slab, so do not bridge it.

## Do not
- Add pipes, fixtures, a WC / shower / sink, or any route that is not in the records.
- Thicken pipes to imply sizes, or label anything with ratings or products.
- Change the A1 / E1 nodes beyond the ghost in this view.
