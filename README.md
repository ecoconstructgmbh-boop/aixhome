# AIX SmartHome

Smart home web interface, local hub server, Shelly device integration, Linux kiosk UI, and Android Shelly tester prototype.

## Run locally

```bash
npm install
npm run dev
```

Production-style local server:

```bash
npm run build
node server/index.js
```

## Main Folders

- `src/` - React app UI and client-side state/sync logic.
- `server/` - Node/Express hub API, Shelly control, local data, Supabase helpers.
- `public/` - static assets, room images, device images, weather icons, 3D models.
- `android-app/` - Android Shelly setup/test app prototype.
- `scripts/` - Linux kiosk and device setup scripts.
- `docs/` - architecture notes, AI heating mode, handoff notes, archived design references.
- `dev/` - local-only logs, deployment archives, temporary development artifacts.

See `docs/PROJECT_STRUCTURE.md` for the detailed tree.
