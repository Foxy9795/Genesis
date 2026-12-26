# Genesis Creation Engine 2.0.6

Use the campaign bar to open the Reedwatch food road in Chapter 2, hold the ford in Chapter 3, or order the assault on Gildenfast in Chapter 4. An army can rally during peace and engages the Crown once war starts.

Conquest opens on Hard. On the higher settings the rival finances a larger army, scouts for objectives and reacts sooner to incoming armies. Ascendant has the largest reserve and quickest spell response. Choose Veteran when starting The River Crown for larger attack waves and a reinforced Gildenfast.

Villagers can route through narrow streets and out of enclosed courtyards. Each farmer gets a separate working position. Builders spend local timber at damaged buildings once they arrive. Select a builder to see its repair assignment. In Sandbox, the kingdom selector lets you observe all civilizations or manage one.

Genesis is a 3D strategy and world simulation. Play the ten-chapter River Crown campaign, start a Sandbox as an observer, or challenge the Rival God in Conquest.

## Play the browser release

On Windows, extract the whole Browser Edition archive and open **Play Genesis.exe**. It opens your default browser. Keep the launcher window open while you play. The game uses WebGL 2 and stores checkpoints in your browser at `http://127.0.0.1:41735/`. Use the same browser and profile when you return.

On other platforms or for web hosting, serve the included **Game** folder from the site's root. Existing development-server saves stay in their original browser profile and address.

- **Play Story Campaign** starts The River Crown. The River War follows the struggle for Alderhold, Reedwatch, and Gildenfast. Beyond the Valley adds a sea landing, winter research, a trade charter, a relief accord, and a two-gate siege. Choose permanent rewards between chapters. Campaign progress saves in its own checkpoint when a chapter starts or ends. Use **Quick Save** to keep progress mid-mission.
- **Enter Simulation** starts a Sandbox. Choose **Manage kingdom** to give one civilization direct orders.
- **Conquest vs Rival God** lets you select your terrain, economy, army, and victory condition before you start.
- Inspect a worker to see their assigned farm, mine, or academy. The settlement ledger uses reachable workplaces to count staff. Civilians leave their jobs during immediate danger and return when it passes.
- Choose **Fullscreen** at the top right or in the campaign menu, or press **Alt+Enter**. The same button returns to windowed mode.
- Press **Esc** for the campaign menu. **Quick Save** writes a checkpoint. **Main menu** and **Restart** offer to save before leaving the current world. From the title screen, **Load** opens the latest valid checkpoint.

## Run the source locally

Install Node.js 22.12 or newer on the 22 LTS line, or Node.js 24 or newer. In the Genesis directory run:

```sh
npm ci
npm run dev
```

Open [the local development game](http://127.0.0.1:5173). To produce a static bundle, run `npm run build`. To preview it, run `npm run preview` and open [the production preview](http://127.0.0.1:4173).

## Verify

```sh
npm run typecheck
npm test
npm run diagnostics
npm run bench
npm run build
```

For browser smoke tests, run the dev server in one terminal, then run `npx playwright install chromium` and `npm run test:browser` in another. Set `GENESIS_BROWSER=chrome` to use an installed Chrome and its renderer, `GENESIS_URL` to select another dev URL, or `GENESIS_EVIDENCE` to change the output directory. The default browser smoke test uses software WebGL for portability. The development-only state readout samples the live simulation state for assertions.

Competitive preparation requires a dry settlement on each side with at least four citizens, 10 food and 10 water, and four simulated months since establishment. The Command palette places flags. Locate Flag focuses the active flag, and Remove Rally, Remove Hold and Clear Orders cancel commands. Open the resource bar to see recurring income, expenses, and settlement supplies. What If funding applies inside cloned timelines.

## Audio and settlement recovery

Open **Settings → Audio** for Master, Interface, Mining, Melee, Projectiles, Weather, and Disasters. **Alt + −** lowers Master and **Alt + =** raises it. Each slider is saved for this browser profile.

Open the civilization advisor and choose **Settlement supplies** on a food or water alert. Select **Assign farmers** to fill vacant jobs on reachable farms. **Collect rainwater** adds water immediately, and **Build cistern** places a granary that increases monthly water and storage. The same panel can build farms, buy food from an operating market, or dispatch local workers to forage once per simulated month. **Buy 25 water** imports an emergency reserve through a working market. The water balance shows how quickly reserves are falling, and **Build cistern** displays its expected monthly yield.

Terrain edits invalidate old waypoints. Ground units seek dry land after inundation, and civilians reroute when work or idle destinations are cut off.

## Inundation update

Open **Nature → Flood** to fill a connected lowland basin. Ridges and lava constrain the water, low roads and crops can be damaged, and ground units seek dry land. Floodwater drains without permanently replacing the landscape. A cyclone near the coast can cause storm surge, and prolonged rain can overflow saturated low ground. Active water survives a saved checkpoint.

Use `npm run test:flood` with a development server on port 5181. `GENESIS_URL` can point the browser test at another local server.

The sibling **Genesis Unity** project is the native Windows remake and has its own checkpoint format.

## Version 32

- Rival kingdoms change priorities to fit Conquest, treasury, research, and territory victories. Local invasions, wildfire, drought, and army recovery can interrupt those plans. Civ AI Intel shows the current strategy and why it changed when fog is off.
- The rival scouts before choosing targets, honors truces, and sets sail when a land campaign cannot reach its destination. Expeditions use food, wood, and gold. Their orders survive checkpoints.
- Autonomous settlements deliver reserve-based emergency aid, develop supply routes for recurring shortages, and prioritize replacement housing, research staff, or investments as conditions change.
- Rotated terrain projections retain grass detail without stretching it across the ground. Cliff faces, sand, gravel, and snow have distinct surface detail, with grass blade geometry and distance-based shading in the playable world.

Run `npm run test:rival` against the development server to verify rival strategy in Civ AI Intel. The simulation suite exercises all map, difficulty, and victory combinations at a fixed seed and includes targeted campaign and emergency scenarios.

## Version 31

- Buildings have larger models and matching collision footprints. Troops skirt structures and keep walking toward their destination. The zoomed-out camera keeps a level view while crossing terrain.
- Grass varies across the landscape with finer detail up close. Sand, gravel, stone, and snow use different colors and grain sizes. The waves use the rendered coastline as a boundary, and High water quality shows fish below the surface.
- Earthquakes can kill ground units. Shelters and masonry reduce damage. Tornadoes pull and injure ground units, damage buildings, and uproot trees. Volcanoes ignite lava and destroy crops. Fire and tornadoes have animated effects.
- The Conquest lobby gives both sides up to 45 seconds to get ready. Choose the land, people, economy, arms or defenses, rival difficulty, and victory condition before battle. Fresh Sandboxes start in observer mode. Use **Manage kingdom** to take control temporarily.

Run `npm run test:world-feel` against the development server for the Conquest timer, Sandbox roles, overview camera, and disaster controls.

## Version 30

- **Sieges** advance each simulated month. At least two supplied soldiers on connected ground must hold enough local strength to overcome the defenders and live watchtowers. Reinforcements can stall or reverse capture progress. A peace treaty lifts the siege immediately.
- **Blockades** close the settlement market and stop its supply roads. They reduce harvests, water income, and tax revenue, and raise unrest and war exhaustion. Open **Treasury & supplies** and select a town to see the local balance of forces and capture progress.
- When a city falls, troops keep their allegiance and shelter with a surviving settlement if one is available. Civilians still at the city join its new owner. People already outside the capture zone can retreat to another friendly town.
- Civilizations respond to the town with the shortest supply runway. They import food through that town's market, defend threatened settlements, and assign farmers to usable fields. The kingdom's morale reflects population-weighted local conditions.

Run `npm run test:strategy` against the development server to play through the blockade ledger, market closure, peace, and resumed shipment. [Browser report](evidence/v30/strategy-report.json)

## Version 29

- **Nature** includes Gravel Soil, Create Forest, Meadow Soil, Sand, and Wheat. The brush inspection card shows elevation, fertility, and moisture. Gravel changes the surface without altering elevation. Fields stop yielding when rock, trees, or water cover usable ground.
- **World** brushes update navigation, settlement support, and terrain as you sculpt. Flatten follows the height at the center of the brush. Land figures use the rendered slope to keep their feet above the surface, including at different graphics settings.
- Settlements send emergency food and water over connected land while protecting donor reserves. Armies lose supply away from stocked settlements. The rival checks its army and available land routes before marching.
- In Sandbox, militaristic neighbors can issue a border warning before declaring war. Exhaustion and supply shortages can lead to a ceasefire. The Rival God suspends attacks during a truce.

Run `npm run test:terrain` against the development server for the brush flow. [Terrain browser report](evidence/v29/terrain-report.json)

## Version 28

- Use **Treasury & supplies → Supply roads** to connect two settlements you own. Each road carries surplus food or water once per simulated month. It preserves the sender’s reserve and fills the destination up to its reserve target. A shorter route can carry more cargo.
- The Supplies layer in World Atlas shows your roads. Terrain changes can interrupt shipments. A road can work again once its path opens and both settlements belong to you.
- Settlements have footpaths between buildings. Supply roads add wider, terrain-conforming tracks with gravel shoulders and wheel wear. Farm buildings now have masonry and roof materials, visible doors, and barrels.

Run `npm run test:supply` against the development server to verify creating a road, delivering a shipment, seeing the road in the atlas, and closing it. [Browser evidence](evidence/v28/shipment.png)

## Version 27

- World relief uses photographed ground, rock, snow and shoreline materials. Their normal maps respond to lighting up close. Material coordinates stay fixed as the camera moves.
- The 3D scene includes masonry, tiled roofs, bark, irregular treetops, wheat stalks, and more detailed tunics and dragon wings.
- Sun shadows provide directional lighting cues. Terrain-conforming contact shadows anchor buildings to the ground.
- Conquest deployment colors are available under **Deployment zones** or the **Territory** view. Natural view shows the landscape materials and settlement labels.

[Graphics captures and benchmark](evidence/v27/graphics.md) · [Material credits](THIRD_PARTY_NOTICES.md#surface-textures)

## Version 26

- Natural terrain uses raised ridges, layered rock, elevation-based snow, and shallow shore shading. The relief is visual and preserves simulation heights and water levels.
- Rain, snow, and tornado dust use particles. Lightning has a jagged bolt. Natural terrain starts with borders hidden and without ground-wide crop lines. Use the Territory view to see faction boundaries.
- Vegetation outside the view stays out of draw calls. Shadows are cached when possible. High graphics use a smaller bloom pass and screen-space antialiasing.

Run `npm run test:graphics` against the production preview to capture the fixed camera route. Set `GENESIS_PRESET=Hyperrealistic` to check the highest preset. [Graphics comparison](evidence/v26/graphics.md)

## Version 25

- The resource bar opens **Treasury & supplies**. View monthly taxes, mine and market income, upkeep, divine essence, and food and water for each settlement.
- The Market supports orders of 1, 5, 10, 25, or 50 units. Quotes account for how demand changes across the order. Food orders respect local storage capacity.
- Combat rewards count hostile casualties once. Captured cities transfer gold from the defeated treasury. Farm water use and miner assignments match their actual workload.
- Paused overlays let the 3D scene rest between changes. Default adaptive graphics lower detail when frame times stay slow.
- Blessing, Madness, Peace, and Whisper War update immediately. Madness causes unrest, Peace restores trade and morale, wild UFOs attack, and nearby allied skeletons reduce morale.

With the development server running, use `npm run test:treasury` to check the economy in Conquest. [Treasury browser report](evidence/v25/treasury/report.json) · [Atlas browser report](evidence/v25/atlas/report.json)

## Version 24

- The 3D scene has moving sky clouds on High and above, more distinct forest and alpine terrain, visible crop rows, and banners at settlement camps. Reduced Motion keeps the clouds still.
- Open **World Atlas** to navigate the map or compare Terrain, Territory, Minerals and Supplies. Settlement dots are selectable. Supplies highlights food and water shortages and shows the selected settlement's stock.
- Select a location to **Fly to** it or open **Forecast here** with its coordinates. Save up to eight named landmarks per world. Checkpoints preserve the landmark list.
- Competitive fog limits the atlas to scouting information. Pins remain usable when the destination comes back into view. Older saves open without pins.
- Building visuals sample the rendered terrain independently of the building elevation used by the simulation.

With the development server running, use `npm run test:atlas` for the new browser flow. The included browser evidence records renderer and frame timing for a short sampled session. [V24 browser report](evidence/v24/report.json)

See [the V23 technical audit](AUDIT.md) for baseline comparisons and broader remaining verification.

## Version 34 rival strategy

Rivals prioritize reachable supply hubs, rotate away from blocked land orders, and seek out settlements still in need of rain. Civilizations recruit from accessible settlements with enough supplies after levying a squad and reserve local mobilization for actual threats.
