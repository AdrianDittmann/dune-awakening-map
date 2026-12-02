# Dune: Awakening Map

Interactive map of Dune: Awakening built from the game files, covering the Hagga Basin, all twelve Deep Desert layouts, the Polar Cap, the Overland, Arrakeen and Harko Village.

Places carry the game's own icons and names. Resource spots show what can spawn there and how likely it is, Titanium and Stravidium included. Crashed ships, spice and flour sand fields, and buried treasure show where they spawn and their rules. Quicksand and drumsand are shown at their exact size and place, as are the Polar Cap's mines, explosive traps, heat sources, cold areas and compass anomalies. Exits to the Overland are marked; in the Hagga Basin and the Deep Desert only where they can be reached without a long climb. The Hagga Basin, the Deep Desert, the Polar Cap, Arrakeen and Harko Village have a 3D view at true scale with the game's rocks, buildings and wrecks. In Arrakeen, Harko Village and the outposts the roofs are cut away by default, as on the in-game map, and can be switched back on. The NPC section lists vendors, quartermasters, house representatives, trainers, contract givers and quest NPCs by name, each one can be shown on its own, and their cards list their quests. Every journey and contract is searchable by its title or by any step, and each step links to where it happens, across maps. Search also finds places, resources, grid references, items with the vendors who sell them and the quests that give them. Positions can be entered as east, south and height, spots saved as named markers, and a tracker counts the 10,000 of each resource for the harvesting achievement. Flight mode (Ctrl+F or Fly) moves through the 3D maps with WASD, Space and Ctrl to rise and sink, Shift for speed and the mouse to look; Esc leaves it where you are.

![The Hagga Basin in 3D, showing each layer in turn](docs/tour.avif)

![Hagga Basin, Deep Desert and Arrakeen in 3D, and the Overland](docs/maps.webp)

- Windows: download [Dune-Awakening-Map-windows.zip](https://github.com/AdrianDittmann/dune-awakening-map/releases/latest/download/Dune-Awakening-Map-windows.zip), extract it and run `Dune Awakening Map.exe`. The map opens in the default browser, and the program stops 10 minutes after the tab is closed. It is not code-signed: if SmartScreen stops it, choose More info, then Run anyway.
- Mac: download [Dune-Awakening-Map-macos.zip](https://github.com/AdrianDittmann/dune-awakening-map/releases/latest/download/Dune-Awakening-Map-macos.zip), open it and drag `Dune Awakening Map.app` to Applications. It runs on Apple Silicon and Intel, opens the map in the default browser and stops 10 minutes after the tab is closed. It is not notarized by Apple: the first time, open it, then choose Open Anyway in System Settings, Privacy & Security.
- On a phone: run `Open on phone.cmd` from the same folder on the Windows computer and allow the map on private networks when Windows asks. A message shows the address to open on a phone connected to the same Wi-Fi.
- On a phone from a Mac: double-click `Open on phone.command` from the same folder; it finds the app next to it or in Applications.
- Other systems: serve the zip's `app` folder with any static web server, for example `python3 -m http.server 47816 --bind 127.0.0.1 --directory app`, and open `http://127.0.0.1:47816`. For a phone on the same network, bind to `0.0.0.0` instead and open the computer's local address, such as `http://192.168.1.20:47816`.
- The app runs in the browser and does not touch the game. The Deep Desert layout of the current week is marked from [`live.json`](live.json), which holds its number (0-11, shown as 1-12) and the time it went live; after a week without an update the map shows it as last seen instead.

## Build

Requires Node.js 20 or later, pnpm and Rust. The map data is generated from the game files and is not in the repository: copy `app/data` and `app/tiles` from the release zip into `app/public/`, then run `pnpm install` and `pnpm dev` in `app`. On Windows, `scripts/package.ps1` builds the web app and the launcher into `release/Dune-Awakening-Map-windows.zip`. For the Mac, `cargo zigbuild --release --target universal2-apple-darwin` in `launcher` builds the launcher, `scripts/package_mac.py` stages the app, and `scripts/package_mac.sh` signs and zips it on a Mac.

## Legal

Unofficial fan project, not affiliated with or endorsed by Funcom or Legendary. Dune and Dune: Awakening are registered trademarks of Legendary. The game content shown on the map belongs to its owners. The code is released under the MIT License.
