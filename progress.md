Original prompt: Complete Version 22 onboarding, audit, gameplay repair, AI, performance and release stabilization from the supplied project archive.

## Campaign orders and fullscreen presentation

- Put the Reedwatch food road, Hold Reedwatch, and Attack Gildenfast actions in the campaign bar. Chapter 3 also shows when the Crown is due to attack.
- The embedded canvas retains its last frame between draws. An experimental host flag disabled WebGL composition on the test machine and was reverted. The 40-pixel black tiles did not reproduce consistently in the older build with a copied checkpoint or a large settlement fixture.

## Conquest difficulty and campaign clarity

- Increased paid reserves, scouting and early interception at higher difficulties. Conquest starts at Hard in the browser and Relentless in the Unity simulation. The story campaign also offers Veteran difficulty with larger attack waves.
- Chapter 2 shows the truce in the HUD and explains why an army rallies without attacking the Crown. Its briefing opens the food road directly, and the mission shipment can fill unused storage above regular reserve targets.
- The world uses an opaque WebGL drawing buffer so the page background cannot appear through transparent pixels. Unity menus now use the campaign’s navy, slate and amber palette.

## The River Crown

- Added a four-chapter story campaign on one authored river valley, using the existing economy, supply roads, combat, and occupation systems.
- Added chapter briefings, objective tracking, timed attack waves, commendations, and reward choices that affect later chapters. Story checkpoints use a dedicated save slot.
- Windows Complete Campaign opens the story briefing. Sandbox and standalone Conquest are available from the embedded title screen.
- Chapter 5, The River Breaks, adds a washed-out causeway and water deliveries to Gildenfast. Completed Chapter 4 checkpoints can continue into the new chapter.
- Beyond the Valley continues from Chapter 5 and adds five chapters built around fleets, research, trade, diplomacy, and a two-gate defense.

## V22

- Imported the supplied V22 archive, established a lockfile and local Vite entry, and reproduced the blank renderer, type error and Dwarf-only diagnosis.
- Repaired canvas binding, water/terrain alignment, military transitions, preparation fairness, economy accounting, forecast grants and persistence.
- Added independent simulation coverage and Chromium gameplay checks. Hardware graphics performance and full difficulty tournaments remain follow-up verification.

## V24

- Used a low-cost Luna subagent to critique V23 and then review the V24 changes. Adopted clearer terrain contrast, settlement landmarks, selectable map symbols and scouting limits.
- Added World Atlas, the Supplies layer, camera and forecast actions, and checkpoint-backed pins. Kept graphics elevation separate from world state.

- Verified the V24 production build, TypeScript, 23 regression tests and all 37 diagnostics. Chrome covered the new atlas flow, mobile scouting limits, and the existing conquest/save/forecast flow.

## V26

- Reworked terrain relief, slope shading, water, vegetation visibility, and weather effects following reports of carpet-like ground, terrain streaks, and white columns.
- Added a fixed-camera browser comparison against the archived V25 build at the same resolution and graphics preset.

## V27

- Responded to the report of smeared terrain by adding photographic albedo and normal maps, preserving settlement labels, and keeping deployment colors in the Territory view.
- Added textured stonework and roofing, revised foliage silhouettes, and kept animated figures and crops instanced.

## V28

- Added player-managed supply roads, monthly reserve-aware shipments, atlas route markers, settlement footpaths, and textured farm details.
- Added tests for stock conservation, route disruption, capture, checkpoint round-trips, and a browser shipment.

## V29

- Reconciled sculpted land with soil, crops, vegetation, settlements, and route connectivity. Added gravel and live terrain inspection after a cast.
- Grounded figure geometry and sampled the terrain around nearby figures on slopes. Retained the existing settlement footpaths and supply-road art.
- Added reserve-based overland relief, healthier farm siting, army logistics, reachable campaign targets, staged border diplomacy, and a truce check for Rival God attacks.
- Added unit and browser coverage for terrain editing, figure support, supplies, and diplomacy.

## V30

- Replaced capture by a lone soldier with monthly siege pressure, defensible blockades, local capture transfers, and truce relief.
- Connected blockade state to recurring trade, supply roads, harvests, water, taxes, unrest, and war exhaustion. Added siege status to the settlement ledger and restored player orders during AI decisions.
- Ranked economic emergencies by local runway, repaired where emergency market purchases deliver, moved defense to the location under threat, and skipped ruined farms during assignment.
- Added simulation and Chrome coverage for relief, market closure, saved sieges, and supply-road recovery.

## V31

- Traced reported movement and camera problems to missing building collision footprints, premature waypoint arrival, and terrain-following at overview height.
- Rescaled structures and flora, stabilized overview panning, varied terrain materials and shoreline waves, and added shallow-water fish.
- Made quake, tornado, and volcanic damage effective and added animated flames and a visible funnel.
- Added the 45-second Conquest lobby and neutral Sandbox observation with optional kingdom management.

## V32

- Separate rival strategies for treasury, science, territorial expansion, and conquest. Added visibility-limited scouting, emergency response, attack readiness, and paid naval expeditions with saved routes.
- Expanded settlement defense, relief, migration, infrastructure, and research decisions. Added live rival strategy to Civ AI Intel.
- Removed directional terrain texture warping, corrected meadow material scale and contrast, reduced tiling, and added geometric grass tufts.
- Added a 140-case lobby matrix and targeted tests for scouting, friendly collateral, threats, truce, wildfire, and sea routes. Verified the rival's shift from wildfire relief to research in Chrome.


## Floods and the Unity remake

- Added connected fill, temporary floodwater surfaces, drainage, ground-unit evacuation, crop loss, and flood-aware roads.
- Added inundation from coastal cyclones and from saturation during prolonged rain. Existing checkpoints load without active floods, and new checkpoints store the hazard.
- Built the native Unity campaign separately. Unity details and build controls are described in the sibling project's README.

## V33

- Linked famine and water alerts to settlement actions for staffing, foraging, local construction, market purchases, and emergency rainwater.
- Excluded unreachable farms and stranded workers from harvest estimates. Invalidated active routes when terrain changes and added dry-ground recovery for stranded ground units.
- Verified the settlement controls in Chrome and covered monthly harvest, cisterns, and terrain recovery in the simulation tests.

## Genesis 1.5.0

- Added zoom-dependent render scale and reduced distant shadow updates. Close views restore the selected resolution and atmospheric bloom.
- Grouped the HUD around reserves, simulation controls, and the window commands. Narrow layouts fold secondary tools and realm orders into expandable rows.
- Moved settlement relief to the top of the treasury and verified the HUD at desktop, small-window, and phone widths.
- Reduced native Unity shadow and ground-cover work in wide views and removed per-frame allocations from the figure cleanup loop.

## Genesis 1.6.0

- Rebalanced sunlight and diffuse sky lighting, improved near-camera shadow placement, and added contact shadows under units.
- Baked terrain exposure from the rendered heightfield. Hill shadows reach the browser shoreline, and terrain edits update the lighting.
- Added ground enclosure and a batched troop shadow pass in native Unity.

## Genesis 1.7.0

- Authored the shared cottage, barn, and watchtower meshes through Blender MCP with recessed openings, timber, weathered masonry, and layered roof courses.
- Added photographic settlement surfaces, close oak canopies, and meadow cutouts. Simpler settlement meshes and solid crowns take over at a distance.
- Applied building clearance to starter towns and terrain props, adjusted roof-course depth, and brought road endpoints outside building footprints.

## Genesis 1.8.0

- Replaced the placeholder vessel with a clinker-built river trader authored in Blender, with separate detail meshes, a curved linen sail, and a wake tied to motion.
- Added terrain-fitted stone foundations and textured, feathered paths around settlements.
- Added subtle moving light in shallow water close to the camera.

## Genesis 1.9.0

- Rebuilt broadleaf trees and silver firs in Blender with tapered branches and separately masked photographic sprigs.
- Added proximity-based detail and a photographed leaf-litter layer under forests in both renderers.
- Baked distance trees from the same Blender meshes and measured 49.7–60 FPS in the browser High test scene after replacing the original distant meshes.
- Verified the Unity settlement benchmark at 59.9 FPS with close-detail foliage and cheaper distant shadow casters.

## Genesis 2.0.0

- Workers hold reachable jobs at farms, mines, wells, and academies. Farm staffing and harvests use the same assignments.
- Civilians flee approaching troops and resume work after the danger passes. Terrain changes invalidate routes and workplaces.
- Rival leaders assess reachable forces, supplies, and fortifications when choosing between attack, reinforcement, and recovery. Native attackers with supplies can breach towers and maintain blockades on connected ground.

## Genesis 2.0.1

- Removed background music from both editions.
- Campaign chapters start paused, with direct access to supplies and a control to resume time.
- Battle orders expose route problems and let players locate their flag.
- Adaptive rendering temporarily lowers its budget and displays the active preset.

## Genesis 2.0.4

- Reproduced four stalled routes through a walled courtyard. Fine-grained street routing lets six villagers starting at the same spot take the exit and reach separate destinations.
- Workplaces reserve individual positions. Builders visit damaged buildings and use the town's timber for repairs. Unarmed children flee raiders, and idle citizens visit reachable village buildings or collect timber when stocks run low.
- Both renderers use the shared bulrush model authored in Blender. Crop height and colour in the browser follow growth.
