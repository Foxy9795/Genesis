# Genesis 26 graphics verification

The title battle replaces the transparent weather columns with particles. Terrain no longer uses ground-wide crop stripes, cliff detail blends across three axes, and shadows fade at the edge of the shadow map. The valley in the title preview now has rounded hills and a continuous riverbank. Faction borders start hidden in Natural view while settlement labels stay visible.

The production comparison uses the archived V25 bundle and the V26 release bundle with the same Chrome version, Radeon GPU, Hyperrealistic preset, 2049 × 1350 drawing buffer, world seed, and camera actions. The simulation is paused to measure rendering. Each view is sampled for five seconds, with at most 300 frame intervals retained. These measurements describe this test machine and route.

| Camera | V25 mean FPS | V26 mean FPS | V25 95th-percentile frame time | V26 95th-percentile frame time |
| --- | ---: | ---: | ---: | ---: |
| Settlement | 37.8 | 77.1 | 31.0 ms | 16.0 ms |
| Landscape | 33.0 | 68.3 | 34.3 ms | 17.3 ms |
| Coastline | 23.5 | 50.5 | 48.3 ms | 25.4 ms |

[V25 readings](hyperrealistic-v25.json) · [V26 readings](hyperrealistic-v26.json) · [V25 coastline](coastline-v25.png) · [V26 coastline](coastline.png) · [V26 title battle](title-battle.png)

TypeScript, the production build, 32 regression tests, and 37 diagnostics passed. Chrome also passed Conquest controls, the treasury and market, saves, atlas navigation, and the production graphics route without browser errors.
