# Water-motion model v2

The model estimates water flow in a pour-over. Its parameters have not been calibrated for any specific dripper, filter, bean or grind setting. It does not predict extraction, cooling, pore transport, or TDS. Temperature and optional agitation sensitivity affect drainage under the assumptions below.

A validated recipe supplies coffee and water mass in grams and ordered pour events in seconds. Each pour is a constant inflow over its recorded duration, or a duration calculated from its recorded rate. If neither is recorded, the replay uses a configurable assumed rate (3 g/s). The resolved simulation displays that assumption. It does not fill in missing recipe facts. When duration and an approximately equivalent rounded rate are both recorded, duration determines simulated inflow. If assumed pour durations overlap, the model adds their flow rates and reports the overlap.

The coffee bed first retains water up to an assumed capacity (2 g/g coffee by default). The remaining water pools above it. The water depth (hydraulic head) is pooled mass divided by water density and effective cross-sectional area. Drainage grows linearly with head: outflow = conductance × head. This simplified reservoir omits transient unsaturated flow, particle transport, pore clogging, bypass and overflow. Effective geometry and conductance are illustrative parameters (30 cm² and 1.5 g/s per cm at the nominal UD71 condition). The recipe target never enters the solver. The analytical solution is evaluated per constant-input interval, so seeking and playback do not depend on frame rate or the order of requests.

- `createWaterSimulation(recipe, overrides?)` is pure and returns the resolved, modeled `pours`, `parameters`, `version`, `overlapping_pours`, `duration_s` and `end_reason`.
- `sample(seconds)` returns cumulative poured, retained, pooled, and drained water in grams, plus head in cm, instantaneous pour and drain rates in g/s, and the active pour indexes. At every sample: poured = retained + pooled + drained.
- The run ends after all pours, when standing water reaches the configured threshold (0.25 g by default) or the post-pour tail cap is hit (240 s by default). This is effectively surface clear, **not last drip**. No water is discarded at the threshold. Sample time clamps to the model interval.
- The model supports 1–30 pours, up to 7,200 seconds before the last pour ends, and at most 1,800 seconds configurable tail. The target drawdown time remains separate and does not influence the model.
- Parameters are uncalibrated. Repeat the UD71 recipe and record the pour durations, filter type and fit, surface-clear time and final beverage mass. Compare those readings with the simulation. Do not treat the target 120–150 s or a time from another brew as a measurement.

Test from the project root: `node --test assets/js/brew/physics.test.mjs`.

## Rendering water motion

The 3D and 2D overhead views consume the same water samples, fill geometry,
and replay clock. The 2D view uses Canvas without creating a WebGL renderer.
Switching views preserves the current recipe and playhead. The preferred view
is stored in the browser. If 3D is unavailable, the studio uses 2D; reduced
motion uses the static step guide. Neither view adds measured flow, pour paths,
or extraction data.


The replay derives bloom, ripples, rotation and drip timing from the water
model. Bloom follows retained water from first wetting, even before standing
water appears. Surface ripples depend on resolved inflow and standing water
head. Rotation responds to recorded agitation and decays after the pour.
The drip cycle follows cumulative drained mass rather than restarting when
the drainage rate changes. Larger display packets and continuous threads at
higher flows keep the accelerated animation legible. If a rendered vessel
reaches its illustrative capacity, the replay marks it without dropping
water from the solver. Gravity narrows the incoming jet under an assumed
exit velocity and scene scale.

These are display cues, not measured gas, turbulence or extraction. They do
not modify water conservation, model timing or saved v2 simulation settings.

## Equipment-based drainage

Automatic conductance is the inverse of the sum of three effective resistances
(coffee bed, filter, dripper), scaled by water viscosity relative to 87 °C.
The bed term scales with dose / effective bed area (a thickness proxy at
fixed density and porosity) and inverse squared assumed particle diameter.
The water-viscosity term uses recipe temperature as a constant. See
[J. Fluid Mech., Eq. A12](https://www.cambridge.org/core/journals/journal-of-fluid-mechanics/article/on-the-ventilation-of-surface-piercing-hydrofoils-under-steady-state-conditions/3935077A7B4DE189B3C14A6CBBAD0A4C) for the
empirical approximation. The app is **not** using measured filter or dripper
profiles: the distinct preset areas/factors in `equipment.mjs` are illustrative.
Unknown models use generic assumptions. The serving vessel only changes
the scene, not the water solver.

The grind dial is saved as a recipe fact but does not imply particle size.
Enter an assumed diameter if you want to explore that sensitivity. An optional
signed agitation change applies to the bed term during an explicitly tagged
swirl or stir pour only. A zero change leaves agitation visual-only, the
default. This simplified response models neither fines migration nor
persistent clogging.

## Settings and measured-brew comparison

The settings below are assumptions, not experimentally measured limits.

| Setting | Units | Default | Allowed range |
|---|---|---:|---:|
| Assumed pour rate (used only for missing duration/rate) | g/s | 3 | 0.1–30 |
| Effective pooled area | cm² | Profile-based (30 generic) | 1–300 |
| Retention capacity per dose | g/g | 2 | 0–5 |
| Total drainage conductance override | g/(s·cm) | Auto | 0–30 |
| Assumed average particle diameter | µm | 600 | 100–2000 |
| Bed, filter, dripper resistance multipliers (separate) | ratio | 1 each | 0.1–10 |
| Agitated bed resistance change | fraction | 0 | −0.5 to 0.5 |
| Water density | g/cm³ | 1 | 0.95–1.05 |
| Surface-clear residual threshold | g | 0.25 | 0.01–5 |
| Post-pour replay cap | s | 240 | 0–1800 |

A total conductance override bypasses all component, temperature and agitation
effects. A zero override represents a blocked bed. Explicit model settings
can be saved with a recipe revision as a [simulation snapshot](recipe-contract.md),
separate from recipe facts.

`WATER_PARAMETER_BOUNDS` exposes the bounds from the model. The pure
`compareWaterObservation(recipe, observations, overrides?)` function in
`assets/js/brew/calibration.mjs` compares one actually observed brew with
explicit parameters. It requires the complete measured pour schedule:
start in seconds from the same clock origin, duration in seconds, and
incremental water mass in grams. The measured total is used for the comparison,
and the recipe target is reported separately. Record the actual coffee dose
in the recipe passed for comparison. Measured events may not overlap.

Optional measurements:
- `surface_clear_s`: once all pours finish, when no standing water is visible.
  If the simulated run stops at its tail cap, there is no predicted clear
  time and the residual is null.
- `beverage_g` **and** `beverage_at_s`: measured final beverage mass and
  timestamp. At that physical time the model reports drained *water* mass,
  not dissolved coffee solids. A beverage contains both, so this difference is approximate, not a direct measurement of water mass. Evaluation explicitly
  continues past the visual stop within the supported 1800-second tail horizon.

Each residual is the simulated value minus the observed value, in the original units. Omitted
observations remain null. The comparison does not fit any parameters, change
recipe records, or claim the model is calibrated. Use the report’s `model_overrides` to reproduce a run, not
its descriptive `parameters` (which include derived calm conductance). Surface-clear time and beverage weight from one brew cannot determine area,
retention and resistance independently. A repeat with recorded filter fit and actual pour
durations gives a starting point, not validation across multiple beans or
equipment. The reference recipe's 120–150 s drawdown range is a target, not an observation.

In the studio, start a replay and open **Model & assumptions** to compare a
measured brew. Enter the actual coffee dose and complete measured pour schedule.
Enter a measured surface-clear time, beverage mass and measurement time, or
both. The comparison uses the replay's equipment and explicit model settings.
Observed measurements are blank by default, stay local to the current studio
session and never overwrite a recipe. A positive difference means the modeled
value is greater than the observed value.

## Tests

Run `node --test assets/js/brew/physics.test.mjs assets/js/brew/calibration.test.mjs`.
