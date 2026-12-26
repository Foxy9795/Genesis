# Genesis Version 23 technical audit

## Scope

The supplied Version 22 ZIP was extracted into a dedicated Git repository. The V22 archive contained 35 files. The baseline commit adds the local development scaffolding alongside the archived source. The folder and release ZIP contain the updated game, its lockfile, production bundle, automated tests and evidence.

- `index.tsx`, `App.tsx`, `Game.tsx`, `input.ts`, `constants.ts`, `types.ts` and `utils.ts` provide the host entry, HUD, camera, input, graphics and game state.
- `sim/` contains the seeded generator, local civilization AI, tactical and economic simulation, navigation, fixed-step scheduler, pricing, storage and forecasts.
- `components/` contains the terrain and water shaders, instanced units and vegetation, model components, overlays and game panels.
- `utils/`, `agent_injected.d.ts` and `playground_config.json` provide local utilities, audio, ambient host declarations and the Playground SDK boundary.
- The archive also supplies the TypeScript configuration, game metadata, design reference and third-party notices.

The standalone build pins the React 18 and React Three Fiber 8 pairing and uses Vite and Tailwind for the existing app. [React Three Fiber installation guide](https://r3f.docs.pmnd.rs/getting-started/installation)

## Baseline checks

| Check | Version 22 result |
|---|---|
| Archive extraction | Succeeded |
| Dependency manifest and browser HTML | Supplied by the standalone setup |
| Local type-check | Failed on the renderer callback signature |
| Production build | Passed with a large-chunk warning |
| Browser startup | HUD appeared. The scene canvas was blank in the local build |
| Built-in diagnostics | 36 of 37 passed. The rival chose Dwarves in all 24 Continents fixtures |
| Standalone test suite | Supplied archive included in-game diagnostics |

The renderer passed a canvas element where the original callback expected a parameter object. Spreading the element into renderer options lost the canvas and produced a detached drawing surface. The standalone fixture reproduced the blank world before the fix. [Version 22 browser capture](evidence/v22-start.png)

## Defect registry

| Area | Repair | Verification |
|---|---|---|
| 3D renderer | Bind the renderer to the actual scene canvas and preserve support for hosted renderer parameters | Chrome scene captures and browser assertions |
| Coastlines and lighting | Sample the visible terrain triangles in the water shader, lower glare, dim territory tint and reduce water shader work in Performance | Inspected shoreline and menu captures |
| Units and HUD | Add instanced military helmets, retain faction rings, restore dark panel opacity and show monthly resource rates | Inspected menu and gameplay captures |
| Preparation | Gate player and rival initiation on four months of opportunity, dry settlements, population and supplies. Resolve failed setup after 36 months | Controlled player and rival start tests, inactive player test, browser early-start rejection |
| Doctrine and flags | Clear obsolete generated orders, validate submitted orders and coordinates, track living military assignments, return to formation after engagements and migrate stale V22 orders | 81 doctrine transitions, 2,048 seeded actions, flag placement and removal in the browser |
| Combat | Clear dead targets and wind-up state, check relations when arrows land, limit unnecessary flag pursuit and preserve nearby engagement | Mixed 18-versus-3 conquest fixture, arrow flight and truce test, developer combat fixtures |
| Match resolution | Apply the same surrender and recovery criteria to each side and prioritize completed technologies ahead of knowledge in a technological tie-break | Technological tie-break regression and conquest tests. Live rival refounding remains unverified |
| Food and labor | Use the actual map scale for farm tiles, choose fallback dry farm sites, use depleted fertility in the shared yield formula and allocate workers to the city with the shortage | Four world sizes, crop and staffing checks, winter and low-water yields, survival benchmark |
| Gold and essence | Aggregate kingdom-wide recurring income and upkeep before applying the treasury floor, record both sides of market transactions, prevent unfunded casting and keep experiment resources in clones | Multi-city insertion order, market accounting, exact brush deductions and clone isolation tests |
| Terrain mutations | Bound repeated shallow-water and volcanic deformation, reconcile all same-step meteor impacts and report AI elevation changes to the renderer | Brush, navigation and simultaneous meteor tests |
| Scheduling | Retain bounded catch-up, count overflow, pause hidden tabs and keep FPS limits from drifting when the display cadence differs | Seven FPS schedules, several speeds, stall, pause and deterministic continuation tests |
| Research | Preserve funded queues and refund once, reject unknown tech IDs and fix research-stage progress reporting | Funded project save/resume/cancel test and built-in funded Star-Iron promotion fixture |
| Persistence | Await checkpoint completion before refreshing rows, merge IndexedDB and local fallback, load the latest valid snapshot from either backend | Browser checkpoint save/load, snapshot continuation, malformed save and unavailable storage tests |
| AI selection | Evaluate race-specific agriculture, woodland, mineral and mobilization strategies against the same site sample | Matched seed matrix in benchmark evidence |
| Forecasting | Keep experimental grants inside isolated timelines and use fixed-step rules for the accurate browser forecast | Clone mutation test, scheduler comparison and browser control forecast |

The direct targeted command API accepts Rally and Hold. Attack, Defend and Recover run through doctrine. Rally persists across compatible doctrine changes. Recover and Defend supersede active flags, and changing out of Hold cancels its point. Direct cancellation returns control to the current doctrine.

## Performance and reproducibility

The retained backlog is capped at 15 seconds of **simulation** time, with 16 tactical and six monthly updates allowed per rendered frame. V23 records overflow in the scheduler result. Hidden tabs pause the simulation at the existing tick. Accurate forecasts advance the same 20 Hz tactical and calendar rules, and the approximate option uses fewer tactical ticks per month.

The build still emits a large-chunk warning. The original platform import remains intact. Standalone preview uses the archive’s fake Playground SDK where a host SDK is absent.

## Remaining verification and known limitations

- Sustained 120 FPS, hardware tests at other resolutions and extended profiled sessions are pending. The short Radeon hardware and SwiftShader samples are recorded below.
- The benchmark covers race choice, preparation and economic survival. Full difficulty tournaments, combat win rates and proof that Brutal consistently outperforms Hard are pending.
- A full visual pass on every terrain template, lighting setting, graphics preset, camera action, touch gesture and model alignment across extreme slopes is pending. The developer graphics-determinism fixture labels its preset cases without passing graphics settings into the simulation. The independent scheduler tests and code paths establish authoritative/render separation for the covered scenarios.
- Fleet routing across disconnected continents, expanded strategic objectives, construction-material balance, long-duration browser memory and per-subsystem GPU timing need separate profiling and design work.
- The tests cover representative real powers, terrain bounds and pricing. The built-in all-power fixture checks safe execution on one shared world, so it does not establish successful placement for all powers under every template and brush setting.
- Storage rejection was tested with no available backend. Actual browser quota exhaustion and hosted Playground login, saved progress, leaderboard and RPC services were unavailable as verification targets in the local session.
- The browser suite verifies command placement and removal, UI pause and viewport retention, save/load and forecasts. Whole-match progression, the 18-versus-3 fixture and research are verified headlessly. Full browser combat, research and all construction flows are pending.

This is a tested release candidate. The platform metadata still contains the archive’s status field.
## Measured comparison

| Check | Version 22 | Version 23 |
|---|---:|---:|
| Built-in diagnostics | 36 of 37 | 37 of 37 |
| Independent automated tests | Archive diagnostics | 19 of 19 |
| Continents race selections across 24 matched seeds | 24 Dwarves | 12 Elves, 6 Orcs, 5 Dwarves, 1 Human |
| Rival starts by month 20 across 14 seeds at each difficulty | 42 of 42 | 42 of 42 |
| Zero food or zero water across two five-year, four-civilization scenarios | 0 of 480 city-months | 0 of 480 city-months |
| Production JavaScript main chunk, gzip | 423.93 kB | 426.60 kB |

Across the seven-template matrix, Dwarves still won all 24 Frozen North evaluations. Normal averaged 10.07 months to start, compared with 9.64 in V22. Hard and Brutal both averaged 7.64 months, compared with 7.71 in V22. In the paired samples Hard and Brutal had identical mean opening stocks and completed research counts. These are preparation and civilization measurements. [V22 raw benchmark](evidence/v22-benchmark.json) · [V23 raw benchmark](evidence/v23-benchmark.json)

The CPU benchmark uses the same Continental seed and 12 starting civilizations, with 2,400 tactical steps, 2,400 motion steps and 24 monthly updates per run. Values are milliseconds per call.

| Subsystem | Mean V22 → V23 | Median V22 → V23 | p95 V22 → V23 | p99 V22 → V23 | Maximum V22 → V23 |
|---|---:|---:|---:|---:|---:|
| Tactical | 0.426 → 0.554 | 0.377 → 0.476 | 0.599 → 0.927 | 1.035 → 1.474 | 14.238 → 15.163 |
| Motion | 0.735 → 0.670 | 0.668 → 0.640 | 1.244 → 1.032 | 2.026 → 1.594 | 13.748 → 8.258 |
| Monthly | 2.807 → 2.861 | 2.334 → 2.211 | 5.367 → 5.324 | 9.199 → 9.060 | 9.199 → 9.060 |

Per-tick spatial query reuse reduced tactical CPU time from 0.639 ms to 0.554 ms in successive V23 runs. Tactical CPU still exceeded the original run. Motion tails improved. These are single-run CPU timings of evolving worlds, with release changes affecting the world workload.

The tests include 81 doctrine pairs, 2,048 seeded command actions, 1,024 malformed-input iterations, 1,024 seeded dry-land routes, four cut-off route checks, seven FPS schedules and a controlled mixed 18-versus-3 fight that recorded three kills and completed the match. The application type-check and the production build passed. [Test log](evidence/v23-test.txt) · [Build log](evidence/v23-build.txt)

## Browser verification

The final Chromium interaction suite passed with no console errors. It confirmed the live 3D canvas, capital placement, early battle rejection, doctrine changes, Rally and Hold actions, full viewport while the Codex is open, Quick Save, checkpoint reload and an accurate three-month forecast. The repeat run also exposed an input race between React and the canvas event handler. Casting now reads the selected tool and brush options at click time. [Interaction and frame log](evidence/browser-final/observations.json) · [Hold Point in play](evidence/browser-final/hold-point.png) · [Checkpoint loaded](evidence/browser-final/conquest.png)

At 1366 × 900 on SwiftShader, the Performance preset recorded seven rendered frame intervals with a mean of 0.91 FPS, median 1,111.4 ms, p95 and p99 of 1,161.7 ms and a 92.0 MB reported JavaScript heap. V22 drew to a detached canvas in the local baseline, so that baseline provides no comparable rendered-scene FPS. The user-facing 120 FPS control was verified for availability.

The production build started with an AMD Radeon Direct3D11 WebGL context on desktop and an emulated mobile viewport. The mobile smoke check entered Simulation by touch. Both started without console errors. [Production smoke log](evidence/browser-final/production.json)

A hardware-accelerated run of the production build at 1366 × 900 used the same seed, 54999, with 300 sampled frames per preset. The target was 60 FPS.

| Preset | Mean FPS | Mean frame | Median frame | p95 | p99 | Maximum | Reported JS heap |
|---|---:|---:|---:|---:|---:|---:|---:|
| High | 59.3 | 16.88 ms | 17.8 ms | 27.9 ms | 34.6 ms | 36.8 ms | 58.3 MB |
| Performance | 60.1 | 16.65 ms | 19.6 ms | 20.9 ms | 21.7 ms | 36.2 ms | 48.6 MB |

These samples establish short-session behavior on this device, seed and camera. [Hardware frame log](evidence/browser-final/hardware-performance.json)
