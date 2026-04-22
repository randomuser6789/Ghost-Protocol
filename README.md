# Ghost Protocol

Ghost Protocol is a WebRTC mesh networking demo with:

- a minimal Socket.io signaling server for initial handshake
- a React PWA frontend with a live canvas visualization
- shortest-path mesh routing with automatic reroute on topology changes
- AES-GCM encryption in the browser so relays only see routing metadata
- a QR code for instant room joining from another device

## How it works

1. One browser creates or joins a room.
2. The app opens WebRTC data channels to the other peers in that room.
3. Each peer shares its public key directly over the mesh and derives AES-GCM session keys.
4. Messages are encrypted for the destination peer, then forwarded hop by hop through the routing graph.
5. If a node disappears, the routing layer recomputes the path and the next hop changes automatically.

## Setup

```bash
npm install
```

Run the dev server:

```bash
npm run dev
```

Open the shown URL in one browser, then scan the QR code from another device or open the same room URL in another tab.

## Production

Build the frontend:

```bash
npm run build
```

Start the unified app and signaling server:

```bash
npm start
```

By default the server listens on `http://localhost:3000`.

## Notes

- The signaling server only brokers WebRTC connection setup.
- The mesh payloads are encrypted with AES-GCM in the browser.
- The route overlay is visualized on the canvas as glowing nodes, links, and hop streaks.
- If you want a real multi-device test, the host machine must be reachable from the other devices on the network.
