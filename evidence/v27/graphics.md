# Genesis 27 graphics and shadows

The production title battle, settlement close-up, wide coastline, and Conquest Natural view were checked in Chrome. Meadow, stone, sand and snow use separate photographed materials with normal maps. Directional shadows keep their sun angle, while building contact shadows follow the terrain. The Conquest test toggles deployment colors through the dedicated control and places a capital in Natural view.

[Title battle](title-battle.png) · [Settlement close-up](detail.png) · [Coastline](coastline.png) · [Conquest](conquest-natural.png)

The fixed-seed production route uses the Hyperrealistic preset and a 2049 × 1350 drawing buffer on integrated Radeon graphics. The simulation is paused to isolate rendering and each camera view is sampled for five seconds. The more detailed materials cost rendering time on this GPU.

| View | V26 mean FPS | V27 mean FPS | V27 95th-percentile frame time |
| --- | ---: | ---: | ---: |
| Settlement | 77.1 | 34.6 | 40.5 ms |
| Landscape | 68.3 | 35.2 | 39.2 ms |
| Coastline | 50.5 | 35.4 | 34.3 ms |

TypeScript, the production build, 32 tests and 37 diagnostics passed. Chrome reported zero page and console errors on the production graphics route.

[V27 readings](report.json) · [V26 readings](../v26/hyperrealistic-v26.json) · [Material credits](../../THIRD_PARTY_NOTICES.md#surface-textures)
