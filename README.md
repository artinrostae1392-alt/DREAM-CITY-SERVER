# DREAM CITY SERVER

Authoritative room server prototype for DREAM CITY.

## Run
- Requires Node.js 20+
- Install dependencies: `npm install`
- Start: `npm start`
- Health check: `GET /health`

## Room API
- `POST /rooms` with `{"npcsEnabled":false}` creates a room. Keep the returned `hostToken` private.
- `GET /rooms/:roomId` returns public room information.
- `POST /rooms/:roomId` with `{"hostToken":"...","npcsEnabled":true}` changes host settings.

## WebSocket protocol
Connect to `ws://HOST:8080`.
Send `{"type":"join","roomId":"ROOMCODE","name":"Player","hostToken":"OPTIONAL_HOST_TOKEN"}`.
Messages:
- `joined`: player id, host status, room settings and world snapshot.
- `position`: send `{"type":"position","position":{"x":0,"y":1,"z":0}}`.
- `host_settings`: host only, `{"type":"host_settings","npcsEnabled":false}`.
- `state_request`: request a fresh room snapshot.
- Broadcasts: `player_joined`, `player_left`, `player_position`, `room_settings`.

## Persistence
Room data is written to `data/rooms/<ROOMCODE>.json` on the server. Keep the data directory on persistent storage when deploying. Do not put this folder in a public static file host.

## Important prototype limits
This is an initial LAN/online server foundation, not a production-ready public service. It currently has no TLS, account system, rate limiting, moderation, authoritative movement validation, or automatic backup. For public internet use, deploy behind HTTPS/WSS and add authentication and abuse protection. Hosting from an Android phone also requires an Android host app/service and a reachable network path; this Node.js project alone does not install or run as an Android app.
