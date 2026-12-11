# Changelog

## [0.3.0](https://github.com/Colug0/signalk-app-launcher/compare/v0.2.0...v0.3.0) (2026-12-11)


### Notes for boat owners

* Keep several layouts on the server and pick one per phone or tablet under **Layouts** below the tiles, e.g. a short one for the cockpit and the full list for the chart table. The choice is stored on each device.
* Nothing to set up: your existing list becomes the layout *Default*.
* Edit mode now saves by itself a moment after each change; **Save** and **Cancel** are replaced by **Done**.
* Other devices showing the same layout pick up changes when the launcher is opened or brought back to the front.
* To give a layout its own home screen icon, choose it first, then use *Add to Home Screen* / *Install app*.
* Going back to 0.2.0 keeps *Default*; 0.2.0 ignores the other layouts.

### Features

* keep several layouts and pick one per device ([#7](https://github.com/Colug0/signalk-app-launcher/issues/7)) ([09a707c](https://github.com/Colug0/signalk-app-launcher/commit/09a707cd88b18ebbbb662523dcd7af36ff402872))

## [0.2.0](https://github.com/Colug0/signalk-app-launcher/compare/v0.1.0...v0.2.0) (2026-12-04)


### Features

* group tiles in frames ([#5](https://github.com/Colug0/signalk-app-launcher/issues/5)) ([3e939c0](https://github.com/Colug0/signalk-app-launcher/commit/3e939c0f2729a2ace98b7e8d3c5fa6024f3a89e3))

### Notes for boat owners

- In edit mode, **+ Group** adds a group line. The apps below it, up to
  the next group, are shown together in a frame on the start page, with
  an optional title.
- Nothing to set up: existing app lists look as before.
- Going back to 0.1.0 after saving groups does not work: 0.1.0 rejects
  the list. Remove the groups first.

## 0.1.0 (2026-11-17)


### Features

* add app launcher plugin and webapp ([edaad76](https://github.com/Colug0/signalk-app-launcher/commit/edaad76e3bb6842ee96cdebadb2245dd11622573))
* add launcher name and reusable app tabs ([#3](https://github.com/Colug0/signalk-app-launcher/issues/3)) ([dfc4158](https://github.com/Colug0/signalk-app-launcher/commit/dfc415874ff102aa5ff3ba29cd1e19ef154232a1))


### Bug Fixes

* keep long descriptions inside the picker ([#2](https://github.com/Colug0/signalk-app-launcher/issues/2)) ([2b32c82](https://github.com/Colug0/signalk-app-launcher/commit/2b32c82a82e7b6981ff7a42d81cc011ce62cb335))
