# Signal K App Launcher

A start page for your phone: one bookmark (or home screen icon) that opens the
Signal K webapps and the other apps on your boat server, in the order you
choose.

- Add Signal K webapps from a list of what is installed on the server.
- Add any other app by URL, for example Grafana, Home Assistant or a router
  page.
- Arrange the tiles by hand, and put them in framed groups if you like.
- Keep several layouts on the server and pick one per device, e.g. a short
  one for the cockpit and the full list for the chart table.
- Laid out for phones, including the notch and gesture bar.

<p>
  <img src="docs/screenshots/tiles-light.png" alt="Tiles on a phone" width="220">
  <img src="docs/screenshots/edit.png" alt="Edit mode" width="220">
  <img src="docs/screenshots/add-signalk-app.png" alt="Adding a Signal K webapp" width="220">
  <img src="docs/screenshots/layouts.png" alt="Choosing the layout of a device" width="220">
</p>

Screenshots use example apps.

## Editing

Admins see an **Edit** link below the tiles. In edit mode:

- **+ Signal K app** lists the installed webapps that are not on the list yet.
- **+ Other app** adds anything else by name and URL.
- Changes are saved automatically a moment after each change; **Done**
  leaves edit mode.
- ↑ ↓ change the order, ✎ edits name, URL, tab, icon and tile colour, ✕ removes.
- **+ Group** adds a group line. The apps below it, up to the next group, are
  shown in one frame on the start page, with the group's title above it if it
  has one. Move the line with ↑ ↓ like an app; ✕ removes only the line, not
  the apps. Apps above the first group have no frame, and a group with no apps
  is not shown.
- **Name** sets the page title and the name a phone uses when you add the
  launcher to the home screen. Left empty, it is the vessel name (Signal K
  path `name`), or "Apps" when there is none. A launcher already on the home
  screen may keep its old name until it is added again.

If someone saves the same layout on another device in the meantime, your
last change is not saved: the editor shows the other device's version and
says so.

## Layouts

**Layouts** below the tiles lists the layouts on the server. Tap one to show
it on this device; the choice is kept in this browser only. Other devices
showing the same layout pick up changes when the launcher is opened again or
brought back to the front.

Admins can also add a new empty layout, copy (⧉), rename (✎) and delete (✕)
layouts. *Default* always exists and cannot be deleted. Devices showing a
deleted layout switch to *Default*.

Add a layout to the home screen while it is shown: the home screen icon then
opens that layout, also on iPhones, where the home screen app keeps its own
storage.

## Requirements

- Signal K server **2.35** or newer. Older servers run the plugin, but only
  admins can see the list.
- To use the start page without logging in, enable **Allow Readonly Access**
  under *Security → Settings*. Without it, log in once on the phone.

## Use

1. Install *signalk-app-launcher* from the App Store and enable it.
2. Open `/signalk-app-launcher/` on your server, e.g.
   `https://<your-server>/signalk-app-launcher/`.
3. Save it as a bookmark, or use *Add to Home Screen* (Safari) / *Install app*
   (Chrome).

### URLs of other apps

An app outside Signal K can be given as

| Form | Example | Opens |
|---|---|---|
| absolute URL | `https://example.org/` | exactly that |
| path on the Signal K server | `/grafana/` | same host and port as the launcher |
| URL with `{host}` | `http://{host}:3001/` | the host name you opened the launcher with |

`{host}` lets one entry work whether the phone reaches the server by name or by
IP address.

### Opening apps

Each app opens in one of three ways:

| Setting | Behaviour |
|---|---|
| Same tab | replaces the launcher; Back returns to it |
| New tab | a fresh tab every time |
| Own tab, kept open | one tab per app; tapping the tile again brings that tab back instead of reloading the app, as long as the browser keeps it |

"Own tab, kept open" needs the browser to allow the launcher to open windows.
Phones may still close background tabs to save memory; the app then loads
again on the next tap.

## Who may do what

| Action | Who |
|---|---|
| Open the start page and see the apps | anyone with read access (anonymous with *Allow Readonly Access*) |
| Choose the layout of a device | anyone who can open the start page |
| Change, add or delete layouts | admins |

The layouts are stored in the plugin's data directory, so they survive plugin
updates: *Default* in `apps.json`, the others in `layouts/<id>.json`.

## API

| Method | Path | Access | |
|---|---|---|---|
| `GET` | `/plugins/signalk-app-launcher/layouts` | read-only | id and name of every layout |
| `GET` | `/plugins/signalk-app-launcher/layouts/<id>` | read-only | one layout |
| `PUT` | `/plugins/signalk-app-launcher/layouts/<id>` | admin | replace a layout; with `rev`, 409 if it was saved elsewhere since |
| `POST` | `/plugins/signalk-app-launcher/layouts` | admin | new layout `{ name, from? }`, `from` copies another |
| `DELETE` | `/plugins/signalk-app-launcher/layouts/<id>` | admin | delete a layout (not `default`) |
| `GET`, `PUT` | `/plugins/signalk-app-launcher/apps` | read-only, admin | the *Default* layout, as before |
| `GET` | `/plugins/signalk-app-launcher/manifest.webmanifest?layout=<id>` | read-only | web app manifest named after the title or vessel |

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` compiles the plugin to `dist/` and the webapp to `public/`.
The icons in `static/` are generated by `node scripts/make-icons.mjs`.

To try the webapp without a server, `npx vite --config vite.mock.config.ts`
serves it at `http://127.0.0.1:5175/signalk-app-launcher/` with a fake Signal K
server behind it, seeded with two layouts. The cookie `mock-level=admin|readonly|denied` sets what the
fake server allows.

Commits follow [Conventional Commits](https://www.conventionalcommits.org/);
releases are made by release-please.

## License

Apache-2.0
