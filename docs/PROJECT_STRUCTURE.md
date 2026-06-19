# Project Structure

```text
SmartHome/
├─ src/                         # React frontend
│  ├─ App.jsx                    # Main smart home app and UI flows
│  ├─ main.jsx                   # React entrypoint
│  ├─ styles.css                 # Desktop/kiosk/global styles
│  ├─ mobile-room.css            # Mobile room screen styles
│  ├─ cloudSync.js               # Supabase/cloud sync bridge
│  ├─ simpleAuth.js              # Local/test auth helpers
│  └─ supabaseClient.js          # Supabase browser client
│
├─ server/                       # Local hub / API server
│  ├─ index.js                   # Express server, Shelly API, static hosting
│  ├─ energyHistory.js           # Energy history helpers
│  ├─ shellyDevices.js           # Built-in Shelly device defaults
│  ├─ shellyGateways.js          # Shelly gateway config
│  ├─ smartHomeCloud.js          # Cloud sync helpers
│  ├─ supabaseServer.js          # Supabase server client
│  ├─ supabaseSchema.js          # Database schema helpers
│  ├─ setupSupabase.js           # Supabase setup utility
│  └─ data/                      # Local runtime data
│
├─ public/                       # Browser-served assets
│  ├─ assets/                    # UI images and generated device/room/weather assets
│  └─ models/                    # 3D model files and textures
│
├─ android-app/                  # Android Shelly setup/test prototype
│  ├─ ShellyTester-debug.apk
│  └─ android-shelly-tester/     # Gradle project
│
├─ scripts/                      # Linux kiosk/device scripts
│
├─ docs/                         # Documentation and archived notes
│  ├─ ai-heating-mode.md
│  ├─ API_USAGE.md
│  ├─ PROJECT_STRUCTURE.md
│  ├─ archive/
│  └─ handoff/
│
├─ dev/                          # Local-only development artifacts
│  ├─ logs/                      # Vite/server logs, ignored by git
│  └─ deploy/                    # Deployment archives, ignored by git
│
├─ index.html                    # Vite HTML entry
├─ package.json                  # Node scripts and dependencies
├─ vite.config.js                # Vite config
├─ vercel.json                   # Vercel deploy config
└─ .env.example                  # Example environment variables
```

## Keep Out Of Git

These stay local and are ignored:

- `.env`, `.env.local`, `.env.*`
- `api.txt`, `server/api-key.txt`
- `.android-build-tools/`
- `node_modules/`, `dist/`
- `*.log`, `*.tgz`
- `android-app/**/build/`
- `server/data/*.tmp`
```
