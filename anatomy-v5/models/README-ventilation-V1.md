# Cedar · Ventilation view: notes for the Web Designer

**CONCEPTUAL / ILLUSTRATIVE INSTALLATION: "illustrative arrangement, not verified engineering design".** There is no ventilation documentation for Cedar.
- Only **two conceptual extract points** are modelled, one in the kitchen and one in the bathroom. Both **stop at the room surface**.
- No ductwork, fans, wall or roof openings, roof penetrations, airflow rates, sizes or performance are drawn or claimed.
- The markers are **display sizes only**: flat plates on the wall face, 1.5 mm (extract point) or 3.5 mm (grey marker) off it.

Show the label and the note whenever the Ventilation view is on.

## Files
| File | What |
|---|---|
| `cedar_ventilation.glb` | 4 nodes, 48 triangles, Draco-compressed, Y-up. Node name = record `id` (`V1_…`). Load it with `DRACOLoader`, as for the other GLBs. |
| `ventilation_web.json` | Label and note, `groups`, `toggles`, `objects` (one record per node), `highlights` (existing elements by id, with labels), `unresolved` (reasons + `decision` numbers), `owner_decisions`, explode `stages` / `fade` / `formula`. |
| `explode_web_v1.json` | `H1/web/explode_web_h1.json` with the 4 ventilation records appended (`v1_ventilation.appended`). The 766 A1 / E1 / P1 / H1 records are unchanged; 770 in total. |
| `web_check.json` | Ids match both ways (0 missing, 0 extra). Max bbox difference 2.3e-7 m (limit 1e-4). All 20 highlight ids exist in `explode_web_v1.json`. |

## Nodes (`objects[id]`)
| id | type | room | basis / status | colour |
|---|---|---|---|---|
| `V1_XP-K` | extract-point | G4 kitchen: N wall above the window head | conceptual / modelled | teal `#3E9C8F` |
| `V1_XP-B` | extract-point | F4 bathroom: E wall, high | conceptual / modelled | teal `#3E9C8F` |
| `V1_OE-K`, `V1_OE-B` | open-end ("stops here") | 15 mm above each point | unresolved | grey `#8C8C8C` |

Each record has these fields: `id, type, toggle_group, floor, room, host_layer, face, conceptual, status, basis, label, reason, decision, display_size_m, vectors, bbox_yup, opacity: "fade_in"`.

## The Ventilation view
1. **House ghosted.** All A1 nodes are light and semi-transparent. E1 / P1 / H1 are optional overlays. The ventilation nodes are opaque on top.
   - The markers are small (0.10 / 0.12 m). Give them a screen-space halo or pin with the label so they can be found.
2. **Highlights: existing elements, no new geometry** (`highlights` in ventilation_web.json):
   - **`openings`:** 9 window panes / glass plus the front door. Give them a light teal outline or tint (`#9ED3CA`) and show their label. Windows read **"openable not shown"**.
     - `openings_part_of` maps the thin top-strip panes (e.g. `FF_GLASS_EXT_E_02`) to their main pane. Tint them together.
   - **`openings_without_element`:** 4 regions of a host wall, with `region_yup` boxes, for openings that have no glass.
     - This includes the **GF S opening 3.9 × 2.66 and the high strip** (decision 3: unresolved, not glazed, not open).
     - Show them as a grey dashed outline of the region only. **Do not add a pane or a hole.**
   - **`possible_hood`:** `GF_BUILTIN_06`. Teal tint, with the label **"Possible cooker hood – unverified"**. It is not connected to anything.
3. **Unresolved, in grey:** the two `V1_OE-*` markers. A side panel lists `unresolved[]` with `reason` and `decision`:
   - the fan, with **"Requires electrical supply"**;
   - the routes beyond both surfaces;
   - the S opening and strip;
   - openable status;
   - the possible hood;
   - the roof box purpose;
   - fireplace air;
   - the **air transfer strategy**;
   - the roof lantern (as modelled);
   - no unit.
4. **Toggles:**
   - extract points / open ends;
   - GF / FF;
   - highlights (openings / openings without element / possible hood);
   - the unresolved panel.

   Add a hover / click inspector showing `id`, `label`, `room`, `face`, `status`, `basis` and `reason`.
5. **Explode.** The same formula and stages as A1 / E1 / P1 / H1:
   - each marker carries the vectors of the wall face it sits on;
   - kitchen (GF N wall inner finish): no movement;
   - bathroom (FF E wall inner finish): A +1.8, B +1.05 vertical;
   - `opacity: fade_in`: invisible at e = 0, fading in with the layer fade.

## Do not
- Draw ducts, fans, grilles, louvres, outlets, wall or roof openings, or any line from a marker to the outside or to the hood.
- Present the roof box `RF_ROOF_05` as a unit location. Its purpose is unresolved.
- Mark any window as openable, or glaze / open the GF S opening.
- Label anything with airflow, sizes, ratings or products.
- Change the A1 / E1 / P1 / H1 nodes beyond the ghost in this view.
