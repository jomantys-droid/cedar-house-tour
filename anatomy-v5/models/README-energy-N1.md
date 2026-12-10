# Cedar · Energy view (N1 step 2): web files

> **CONCEPTUAL / ILLUSTRATIVE INSTALLATION**: illustrative arrangement, not verified engineering design.
> **This view shows POTENTIAL capability only. Nothing in it is installed or technically designed.** Please keep this message visible in the side panel whenever the view is on.

| File | What |
|---|---|
| `cedar_energy.glb` | 3 roof zone plates (Draco, Y-up, node name = id), 36 triangles |
| `energy_web.json` | records (with `area_m2`), areas, unresolved list with reasons + owner decision numbers, `viewer_notes` |
| `explode_web_n1.json` | = `S1/web/explode_web_s1.json` (A1 + E1 + P1 + H1 + V1 + S1, unchanged) + the 3 energy records |
| `web_check.json` | glb ↔ json check (3/3 nodes, bbox diff 3e-6 m, earlier records unchanged) |

## Energy view: subtle green-yellow
- **Zones** (`N1_PZ-W`, `N1_PZ-E`, `N1_PZ-N`): flat plates 1.5 mm above the roof top `RF_ROOF_04` (z 6.48), green-yellow `#C8D45A` / `#DCE59A` with a `#5E6B12` outline / text.
  - Label each zone **"Potential surface area – not verified usable PV area"** with its area: W 19.6 m², E 37.4 m², N 24.4 m², total 81.4 m².
  - These are plain model geometry; no panels, frames or fixings.
- **Left out:** the S canopy, the roof box, the W overhang over G5. No equipment, no EV, no E1 link (all in `unresolved[]`).
- **Orientation:** "North" in this view is the **model reference label (+y) only, not the real orientation**. Please say so next to any north arrow.
- **Explode:** the zones move with `RF_ROOF_04`. opacity `fade_in`.

## Viewer note for the Web Designer: RF_ROOF_07 z-fighting (owner decision 10)
- **The problem:** `RF_ROOF_07` is an existing A1 element, a flat plate on the S canopy at x 7.3..8.3, y −4.3..−2.2 (about 2.1 m²). It is **exactly coplanar with the roof top `RF_ROOF_04` at z 6.48**, so it flickers.
- **The fix:** do it in rendering, **not in the model**. Give RF_ROOF_07's material a depth offset (e.g. `polygonOffset = true`, `polygonOffsetFactor = -1`, `polygonOffsetUnits = -1`), or a draw-order tweak.
- **The model stays as it is:** A1 geometry was not changed. The note is also in `energy_web.json → viewer_notes`.
