# Necronomicon — Multiplayer Web App

A real-time multiplayer browser implementation of **[Necronomicon](./Necronomicon-Rules.md)** for **3–8 players**, built for phones, tablets, and desktop browsers and ready to self-host on a VPS.

## Features

- **Complete Rulebook Implementation**:
  - **Base Game (3–6 players)**: 60 character cards (4 suits × ranks 1–13, 4 Necromancers, 4 Lunatics), dealer trump choices, clockwise trick predictions with the sum-not-equal-to-tricks restriction, strict suit-following, and `+20 / +10 / -10` XP scoring across 20/15/12/10 rounds.
  - **Extended 7–8 Player Variant**: Automatically removes four numbered cards (rank 1 of each suit → 56 character cards) for 8 rounds (7 players) or 7 rounds (8 players).
  - **All 9 Anniversary Special Cards**: *Shoggoth*, *Cthulhu* + *Dreamer* (paired), *Dynamite*, *Deep One*, *Puppeteer* (7½ + simultaneous pass left), *Unreliable Narrator* (9¾ + ±1 prediction shift), *Grave Robber* (post-trick card scavenge), and *Doppelgänger* (copies revealed trump card, including re-reveal if *Deep One* was flipped).
- **Phone & Desktop Friendly**:
  - Responsive `100dvh` tabletop layout with safe-area support, `>= 48px` accessible tap targets, tap-to-inspect + tap-to-confirm card play (preventing accidental misplays on small screens), native mobile share sheet (`navigator.share`) invite links (`?room=CODE`), and automatic WebSocket reconnection when phones lock or switch networks.
- **AI Cultist Bots & Persistence**:
  - Fill open seats with AI bots to practice or play with fewer than 3 humans. Bots count cards, plan their bid for the whole hand, and only ever use information a human at the table would have.
  - Seven characters with their own play style and emoji reactions, from the gambling *Abdul Alhazred* to the calculating *Randolph Carter* and the leader-sabotaging *Asenath Waite*. `npm run sim:bots` measures how well they bid and play.
  - Active rooms persist to `data/rooms.json` so games survive server restarts.

---

## Local Development

```bash
npm install
npm run dev
```

- Frontend dev server: `http://localhost:5173`
- Backend API & WebSocket server: `http://localhost:3000`

Run the automated rules & multiplayer test suite:

```bash
npm test
```

---

## Deploying on a VPS

### Option A: Docker Compose (Recommended)

1. Copy or clone this repository onto your VPS:
   ```bash
   git clone <your-repo-url> necronomicon
   cd necronomicon
   ```
2. Build and start the container in the background:
   ```bash
   docker compose up -d --build
   ```
   The single-port server listens on port `3000` (serving both the compiled web app and `/ws` WebSockets) and persists active rooms in the `necronomicon-data` Docker volume.

3. **(Recommended) Put Caddy or Nginx in front for HTTPS**:
   - **Caddy** (automatic Let's Encrypt TLS in 4 lines — see [`deploy/Caddyfile.example`](./deploy/Caddyfile.example)):
     ```caddyfile
     necronomicon.yourdomain.com {
         encode zstd gzip
         reverse_proxy 127.0.0.1:3000
     }
     ```
   - **Nginx**: See [`deploy/nginx.conf.example`](./deploy/nginx.conf.example) (includes `/ws` WebSocket `Upgrade` headers), then run `certbot --nginx -d necronomicon.yourdomain.com`.

### Option B: Bare-Metal Node.js + systemd

1. Install Node.js 20+ on your VPS, then build:
   ```bash
   sudo mkdir -p /opt/necronomicon
   # copy project files to /opt/necronomicon
   cd /opt/necronomicon
   npm ci
   npm run build
   ```
2. Install the systemd service from [`deploy/necronomicon.service`](./deploy/necronomicon.service):
   ```bash
   sudo cp deploy/necronomicon.service /etc/systemd/system/necronomicon.service
   sudo chown -R www-data:www-data /opt/necronomicon
   sudo systemctl daemon-reload
   sudo systemctl enable --now necronomicon
   ```

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket listening port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Directory for `rooms.json` active game persistence |
