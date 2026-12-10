# Cedar · Smart home view (S1 step 2): web files

> **CONCEPTUAL / ILLUSTRATIVE INSTALLATION**: illustrative arrangement, not verified engineering design.
> **This view shows POTENTIAL capability only. Nothing in it is installed or technically designed.** Please keep this message visible in the side panel whenever the view is on.

| File | What |
|---|---|
| `cedar_smarthome.glb` | 7 room points (Draco, Y-up, node name = id), 84 triangles |
| `smarthome_web.json` | records, highlights (id lists), unresolved list with reasons + owner decision numbers |
| `explode_web_s1.json` | = `V1/web/explode_web_v1.json` (A1 + E1 + P1 + H1 + V1, unchanged) + the 7 smart-home records |
| `web_check.json` | glb ↔ json check (7/7 nodes, bbox diff 2e-7 m, earlier records unchanged) |

## Smart home view: subtle violet
- **House:** ghosted; the E1 / P1 / H1 / V1 overlays are optional.
- **Room points** (`S1_RP-G1 … F3`, group "room points"): dark violet `#4E3A7A` / `#7B61A8`, label **"Control / sensing point – function not chosen"**. They are display-size plates (0.086 m, 1.5 mm off the room face), 0.40 m above the existing entrance switch.
- **Highlights** (no geometry, tint existing nodes by id in light violet `#C9BCE3`):
  - `highlights.switch_plates`: 11 existing E1 switch plates;
  - `highlights.light_fittings`: indoor fittings;
  - `highlights.garden_light_fittings`: garden lights. Their control is **unresolved** (decision 10).
- **No hub, cameras, detectors, outdoor points or bathroom point** exist in any form.
- **Unresolved panel:** `unresolved[]`, each with a reason and decision number: front-door entry (interior side only), function, feeds, hub, heating separation, F4, cameras, detectors, curtains, TV / audio, network, outdoor.
- **Inspector:** id, label, room, host_layer, status, basis (`basis_name`: existing-geometry = "Documented"), reason, decision.
- **Explode:** each point moves with its host face (vectors copied from it). opacity `fade_in`: invisible at e = 0, fading in with the layer fade.
- **Switching:** by `toggle_group`, `floor` (GF / FF), status / basis.

## Viewer note
RF_ROOF_07 flickers (z-fighting). Fix it in rendering, not in the model. The details are in `N1/web/README.md`.
