# DREAM CITY SERVER

Authoritative room server and mobile management panel for DREAM CITY.

## Run
- Requires Node.js 20+
- Install dependencies: `npm install`
- Start: `npm start`
- Health check: `GET /health`
- Mobile manager: `GET /manager`

## Public server directory
- `GET /rooms` returns online/public rooms only.
- `GET /rooms?visibility=local` returns local rooms only. Local rooms are excluded from the online directory.
- Each entry exposes its custom name, room code, current player count, visibility and whether a password is enabled. Passwords and host tokens are never returned.
- `POST /rooms` creates an online room by default. Example body:
  `{"name":"My DREAM CITY","npcsEnabled":false,"passwordEnabled":true,"password":"four-or-more"}`
- The game can create a local room with `visibility:"local"` and an optional `saveName`; these rooms appear only in the local-room list.
- Keep the returned `hostToken` private.
- `GET /rooms/:roomId` returns public room information.
- `POST /rooms/:roomId` with `{"hostToken":"...","name":"New name","passwordEnabled":false}` updates name and disables the password.
- To enable or change the password, set `passwordEnabled:true` and include `password` (4–64 characters).

## WebSocket protocol
Connect to `ws://HOST:8080`.
Send `{"type":"join","roomId":"ROOMCODE","name":"Player","clientId":"stable-id","password":"optional"}`.
Messages:
- `joined`: player id, host status, room settings and world snapshot.
- `position`: send `{"type":"position","position":{"x":0,"y":1,"z":0}}`.
- `host_settings`: host only, `{"type":"host_settings","npcsEnabled":false}`.
- `state_request`: request a fresh room snapshot.
- Broadcasts: `player_joined`, `player_left`, `player_position`, `room_settings`.

## Password security
Passwords are salted and hashed with Node.js scrypt. Plain-text passwords are not stored or included in public server listings.

## Persistence
Room data is written to `data/rooms/<ROOMCODE>.json` on the server. Keep the data directory on persistent storage when deploying. Do not put this folder in a public static file host.

## Important limits
This is an early prototype, not a production-ready public service. It currently has no TLS by itself, user accounts, rate limiting, moderation, automatic backups or robust anti-cheat. Deploy behind HTTPS/WSS and add authentication and abuse protection before inviting the public. All players see the same server list only when they use the same central server URL. Hosting from an Android phone also requires an Android host app/service and a reachable network path; this Node.js project alone does not install or run as an Android app.
