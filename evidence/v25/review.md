# Version 25 play review

The independent Luna critic had the full source checkout and playable builds. It entered Sandbox, let the world advance, observed the food warning change as the balance recovered, opened Treasury and Market, checked that trading was disabled before building a Market, and selected an atlas city. Its session recorded 14–17 FPS before opening the dialogs.

The HUD can show a settlement name while the treasury header shows the kingdom name. The Conquest browser test confirms that the ledger selects a city owned by the current player and that the Market opens for that same city. The production browser check confirms that selecting an atlas city keeps both travel and forecast available.

The economy tests cover large buy-and-sell orders, treasury and storage checks, worker routing, double rewards, legacy saves, and the reported power and creature behavior. Browser tests place a Market with the normal Command tool, compare prices with exact balance changes, check mobile layout, and exercise atlas, military orders, checkpoint saves, and cloned forecasts.

Adaptive graphics start enabled. Paused overlays render on demand. These changes reduce work under sustained load and behind menus. A short desktop atlas session averaged about 32 FPS. A separate run in the Performance preset averaged about 64 FPS on the same integrated AMD GPU. The measurements come from different scenarios.
