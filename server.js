const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const ROOMS_DIR = path.join(DATA_DIR, "rooms");
fs.mkdirSync(ROOMS_DIR, { recursive: true });

const rooms = new Map();
const clients = new Map();

function safeRoomId(value) {
  return typeof value === "string" && /^[A-Z0-9]{4,8}$/i.test(value) ? value.toUpperCase() : null;
}
function roomFile(id) { return path.join(ROOMS_DIR, id + ".json"); }
function loadRoom(id) {
  if (rooms.has(id)) return rooms.get(id);
  let room;
  try { room = JSON.parse(fs.readFileSync(roomFile(id), "utf8")); }
  catch {
    room = { id, createdAt: Date.now(), updatedAt: Date.now(), hostToken: null,
      settings: { npcsEnabled: false }, players: {}, profiles: {}, world: {}, listed: true };
  }
  rooms.set(id, room);
  return room;
}
function persist(room) {
  room.updatedAt = Date.now();
  const target = roomFile(room.id);
  const temp = target + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(room, null, 2));
  fs.renameSync(temp, target);
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function broadcast(roomId, data, except) {
  for (const [ws, session] of clients) {
    if (session.roomId === roomId && ws !== except) send(ws, data);
  }
}
function makePasswordHash(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, saved) {
  if (!saved || typeof password !== "string") return false;
  const candidate = crypto.scryptSync(password, saved.salt, 64);
  const expected = Buffer.from(saved.hash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}
function publicRoom(room) {
  room.settings ||= { npcsEnabled: false };
  return {
    id: room.id,
    name: room.name || "DREAM CITY Server",
    passwordProtected: !!room.passwordHash,
    visibility: room.visibility === "local" ? "local" : "online",
    saveName: room.saveName || "",
    playerCount: Object.keys(room.players || {}).length,
    settings: room.settings,
    players: Object.values(room.players || {}).map(p => ({ id: p.id, name: p.name, position: p.position || null })),
    updatedAt: room.updatedAt
  };
}
function listRooms(visibility = "online") {
  const entries = [];
  for (const file of fs.readdirSync(ROOMS_DIR)) {
    if (!/^[A-Z0-9]{4,8}\.json$/i.test(file)) continue;
    const id = path.basename(file, ".json").toUpperCase();
    try {
      const room = loadRoom(id);
      if (room.listed === false) continue;
      const roomVisibility = room.visibility === "local" ? "local" : "online";
      if (roomVisibility !== visibility) continue;
      entries.push(publicRoom(room));
    } catch (error) {
      console.error("Could not read room", id, error.message);
    }
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}
function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*", "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS" });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; if (raw.length > 65536) reject(new Error("Body too large")); });
    req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch { reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}

const app = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return json(res, 200, { ok: true });
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/manager") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(fs.readFileSync(path.join(__dirname, "manager.html")));
  }
  if (req.method === "GET" && url.pathname === "/health")
    return json(res, 200, { ok: true, service: "DREAM CITY SERVER", version: "0.1.0" });
  if (req.method === "GET" && url.pathname === "/rooms") {
    const visibility = url.searchParams.get("visibility") === "local" ? "local" : "online";
    return json(res, 200, { ok: true, servers: listRooms(visibility) });
  }
  if (req.method === "POST" && url.pathname === "/rooms") {
    try {
      const body = await readBody(req);
      const id = crypto.randomBytes(3).toString("hex").toUpperCase();
      const hostToken = crypto.randomBytes(24).toString("hex");
      const serverName = String(body.name || "DREAM CITY Server").trim().slice(0, 32) || "DREAM CITY Server";
      const passwordEnabled = body.passwordEnabled === true;
      const password = typeof body.password === "string" ? body.password : "";
      if (passwordEnabled && (password.length < 4 || password.length > 64))
        return json(res, 400, { ok: false, error: "Password must be 4 to 64 characters" });
      const visibility = body.visibility === "local" ? "local" : "online";
      const saveName = typeof body.saveName === "string" ? body.saveName.trim().slice(0, 32) : "";
      const room = { id, name: serverName, visibility, saveName, listed: true, createdAt: Date.now(), updatedAt: Date.now(), hostToken,
        passwordHash: passwordEnabled ? makePasswordHash(password) : null,
        settings: { npcsEnabled: body.npcsEnabled === true }, players: {}, profiles: {}, world: body.world && typeof body.world === "object" ? body.world : {} };
      rooms.set(id, room); persist(room);
      return json(res, 201, { ok: true, roomId: id, hostToken, room: publicRoom(room) });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  const match = url.pathname.match(/^\/rooms\/([A-Z0-9]+)$/i);
  if (req.method === "GET" && match) {
    const id = safeRoomId(match[1]);
    if (!id || !fs.existsSync(roomFile(id))) return json(res, 404, { ok: false, error: "Room not found" });
    return json(res, 200, { ok: true, room: publicRoom(loadRoom(id)) });
  }
  if (req.method === "POST" && match) {
    const id = safeRoomId(match[1]);
    if (!id) return json(res, 400, { ok: false, error: "Invalid room id" });
    const room = loadRoom(id);
    try {
      const body = await readBody(req);
      if (body.hostToken !== room.hostToken) return json(res, 403, { ok: false, error: "Host permission required" });
      if (typeof body.npcsEnabled === "boolean") room.settings.npcsEnabled = body.npcsEnabled;
      if (typeof body.name === "string") {
        const name = body.name.trim().slice(0, 32);
        if (!name) return json(res, 400, { ok: false, error: "Server name cannot be empty" });
        room.name = name;
      }
      if (typeof body.passwordEnabled === "boolean") {
        if (body.passwordEnabled) {
          const password = typeof body.password === "string" ? body.password : "";
          if (password.length < 4 || password.length > 64)
            return json(res, 400, { ok: false, error: "Password must be 4 to 64 characters" });
          room.passwordHash = makePasswordHash(password);
        } else {
          room.passwordHash = null;
        }
      }
      if (body.world && typeof body.world === "object") room.world = body.world;
      persist(room);
      broadcast(id, { type: "room_settings", settings: room.settings, world: room.world });
      return json(res, 200, { ok: true, room: publicRoom(room) });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  return json(res, 404, { ok: false, error: "Not found" });
});

const wss = new WebSocketServer({ server: app, maxPayload: 16384 });
wss.on("connection", (ws) => {
  clients.set(ws, { roomId: null, playerId: null, isHost: false });
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: "error", error: "Invalid JSON" }); }
    const session = clients.get(ws);
    if (!session) return;
    if (msg.type === "join") {
      const id = safeRoomId(msg.roomId);
      if (!id || !fs.existsSync(roomFile(id))) return send(ws, { type: "error", error: "Room not found" });
      const room = loadRoom(id);
      if (room.passwordHash && !verifyPassword(String(msg.password || ""), room.passwordHash))
        return send(ws, { type: "error", error: "Password required or incorrect" });
      const playerId = crypto.randomUUID();
      const clientId = typeof msg.clientId === "string" && /^[a-f0-9-]{16,64}$/i.test(msg.clientId) ? msg.clientId : playerId;
      const name = String(msg.name || "Player").slice(0, 20);
      room.profiles ||= {};
      const profile = room.profiles[clientId] || { clientId, createdAt: Date.now(), position: { x: 0, y: 1, z: 0 } };
      profile.name = name;
      profile.lastSeen = Date.now();
      room.profiles[clientId] = profile;
      room.players[playerId] = { id: playerId, clientId, name, position: profile.position, joinedAt: Date.now() };
      persist(room);
      session.roomId = id; session.playerId = playerId; session.clientId = clientId;
      session.isHost = typeof msg.hostToken === "string" && msg.hostToken === room.hostToken;
      send(ws, { type: "joined", playerId, isHost: session.isHost, room: publicRoom(room), world: room.world });
      broadcast(id, { type: "player_joined", player: room.players[playerId] }, ws);
      return;
    }
    if (!session.roomId || !session.playerId) return send(ws, { type: "error", error: "Join a room first" });
    const room = loadRoom(session.roomId);
    if (msg.type === "position") {
      const p = msg.position || {};
      if (![p.x, p.y, p.z].every(v => Number.isFinite(v) && Math.abs(v) < 100000)) return;
      room.players[session.playerId].position = { x: p.x, y: p.y, z: p.z };
      const clientId = session.clientId;
      room.profiles ||= {};
      room.profiles[clientId] ||= { clientId, createdAt: Date.now() };
      room.profiles[clientId].name = room.players[session.playerId].name;
      room.profiles[clientId].position = room.players[session.playerId].position;
      room.profiles[clientId].lastSeen = Date.now();
      if (session.isHost) {
        room.world ||= {};
        room.world.playerPosition = room.players[session.playerId].position;
        room.world.saveName = room.saveName || "";
      }
      const now = Date.now();
      if (!session.lastPersistAt || now - session.lastPersistAt >= 1000) {
        persist(room);
        session.lastPersistAt = now;
      }
      broadcast(room.id, { type: "player_position", playerId: session.playerId, position: room.players[session.playerId].position }, ws);
    } else if (msg.type === "host_settings" && session.isHost) {
      if (typeof msg.npcsEnabled === "boolean") room.settings.npcsEnabled = msg.npcsEnabled;
      persist(room);
      broadcast(room.id, { type: "room_settings", settings: room.settings }, ws);
      send(ws, { type: "settings_saved", settings: room.settings });
    } else if (msg.type === "state_request") {
      send(ws, { type: "room_state", room: publicRoom(room), world: room.world });
    }
  });
  ws.on("close", () => {
    const session = clients.get(ws);
    if (session && session.roomId && session.playerId) {
      const room = loadRoom(session.roomId);
      delete room.players[session.playerId];
      persist(room);
      broadcast(room.id, { type: "player_left", playerId: session.playerId });
    }
    clients.delete(ws);
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("DREAM CITY SERVER listening on port " + PORT);
});
