# APEX SHUTTLE 3D — Realistic Badminton Game

## Running Locally (Client + Online Party Server)

```bash
npm install
npm run dev
```

- **3D Client:** http://localhost:5173
- **Party WebSocket Server:** ws://localhost:3001/ws (proxied automatically via `/ws`)

## Modes & Features
- **Exhibition (Solo vs AI — 1v1 Singles / 2v2 Doubles):** Club, National, and World Tour AI tiers.
- **Online Party (1v1 / 2v2):** Create a party room, share the 5-character invite code, switch teams, optionally fill empty slots with AI bots, and play live.
- **Clubhouse & Custom `.GLB`:** Default character uses [promptplay-male-1717.glb](public/models/characters/promptplay-male-1717.glb) with automatic 17-bone GPU skeletal skinning, live close-up showcase camera, kit tinting, racket stat frames, and custom `.glb` upload support.
- **Mobile Ready:** Automatic floating virtual joystick, ergonomic shot/footwork action pad, swipe free-look camera, and two-finger pinch-to-zoom.

## Controls & Skills (Desktop)
- **WASD / Arrow Keys:** Move freely relative to camera direction
- **Mouse Move (Click court to lock):** Unlocked 360° free-look camera & aiming
- **Mouse Wheel / `-` `=` / `[` `]`:** Zoom camera in / out
- **Left Click / J:** Forehand / Smart Hit (or Low Serve)
- **Right Click / K:** High Clear / Underhand Lift (or Flick Serve)
- **R / 4:** Overhead Smash (or Jump Smash while airborne)
- **V / 5:** Backhand (dedicated thumb-push backhand clear/drive)
- **Q / 1:** Drop Shot (camera pitch controls clearance — lower camera = tighter drop, too low hits net)
- **E / 2:** Net Hairpin (tumbling forecourt net brush)
- **F / 3:** Flat Drive (fast midcourt attack)
- **Space:** Jump (pair with `R` for Jump Smash)
- **Z / B:** Dive Save (automatically nets the shuttle on reach)
- **X / Tab:** Split-Step (explosive directional burst)
- **Left Ctrl:** Forecourt Lunge
- **Shift:** Sprint
- **G:** Re-center camera behind player
- **C:** Cycle Camera (`Behind` / `Courtside` / `Broadcast`)
- **Esc:** Pause Menu (Singleplayer) / Open Cursor (Online)
- **M / `` ` ``:** Toggle Cursor (Online)

## Tests & Build
```bash
npm test
npx tsx test/party-smoke.ts
npm run build
```
