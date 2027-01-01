# SPDX-License-Identifier: GPL-3.0-or-later
"""Experimental room/lockstep relay. It receives controller samples, fingerprints, room nicknames and optional score readings."""
import argparse
import asyncio
import json
import mimetypes
import math
import re
import secrets
import string
import time
from pathlib import Path
from aiohttp import web, WSMsgType

PROTOCOL = 4
LEAD = 10  # conservative default if no measured RTT
MIN_LEAD = 2
MAX_LEAD = 24
PAD = 25
MAX_AHEAD = 32
MAX_ROOMS = 50
HEX = re.compile(r"^[0-9a-f]{64}$")
CODE = re.compile(r"^[A-Z0-9]{6}$")
BUILD = "elite-v04-score-dev"
BUILD_PATTERN = re.compile(r"^elite-v04-score-(dev|[0-9a-f]{12})$")
rooms = {}
clients = set()


class Room:
    def __init__(self, code, requested_lead=0, mode="strict"):
        self.code = code
        self.peers = []
        self.names = []
        self.score_active = False
        self.score_generation = 0
        self.score_home = 1
        self.score_floor = 0
        self.score_samples = {}
        self.score_last = [0, 0]
        self.score_verified = 0
        self.ready = {}
        self.requested_lead = requested_lead
        self.mode = mode
        self.lead = None
        self.diag = {}
        self.inputs = [{}, {}]
        self.next_input = [0, 0]
        self.next_frame = 0
        self.hashes = {}
        self.started = False
        self.closed = False
        self.lock = asyncio.Lock()


async def send(ws, data):
    if not ws.closed:
        await asyncio.wait_for(ws.send_json(data, dumps=lambda x: json.dumps(x, separators=(",", ":"))), 3)


async def broadcast(room, data):
    await asyncio.gather(*(send(p, data) for p in room.peers), return_exceptions=True)


async def roster(room):
    await broadcast(room, {"t": "roster", "players": len(room.peers), "ready": len(room.ready), "names": room.names})


async def end(room, message):
    if room.closed:
        return
    room.closed = True
    rooms.pop(room.code, None)
    await broadcast(room, {"t": "ended", "message": message})


def valid_id(m):
    return (isinstance(m.get("disc"), str) and HEX.fullmatch(m["disc"])
            and isinstance(m.get("bios"), str) and HEX.fullmatch(m["bios"])
            and type(m.get("size")) is int and 0 < m["size"] < 32 * 1024**3
            and isinstance(m.get("build"), str) and BUILD_PATTERN.fullmatch(m["build"]))


def choose_lead(room):
    if room.requested_lead:
        return room.requested_lead
    peaks = [d["peak"] for d in room.diag.values() if d["peak"] is not None]
    # Inputs are scheduled at emulated vsyncs; allow the remote round trip,
    # ~30 ms jitter headroom and two more frames for scheduling.
    estimate = math.ceil((max(peaks, default=0) + 30) / (1000 / 60)) + 2
    if len(peaks) != 2:
        estimate = max(LEAD, estimate)
    return max(6, min(MAX_LEAD, estimate))


def diagnostic(m):
    # Client-reported diagnostic only. Never affects input ordering.
    bounds = {"rtt": 30000, "peak": 30000, "vps": 1000, "wait": 100,
              "queue": 256, "gap": 30000}
    data = {}
    for key, upper in bounds.items():
        val = m.get(key)
        if val is None:
            data[key] = None
        elif type(val) is int and 0 <= val <= upper:
            data[key] = val
        else:
            return None
    if type(m.get("running")) is not bool:
        return None
    data["running"] = m["running"]
    return data


def player_name(value, default):
    if not isinstance(value, str):
        return default
    name = "".join(c for c in value if c.isprintable()).strip()[:24]
    return name or default


def valid_score_pair(home, away):
    return (type(home) is int and type(away) is int and
            ((0 <= home <= 99 and 0 <= away <= 99) or (home == away == 127)))


async def handle_room(room, ws, m):
    async with room.lock:
        if room.closed:
            return
        t = m.get("t")
        i = room.peers.index(ws)
        if t == "ready":
            if room.started or i in room.ready or not valid_id(m):
                await end(room, "Preparação inválida (arquivos ou versão).")
                return
            room.ready[i] = tuple(m[k] for k in ("disc", "bios", "size", "build"))
            await roster(room)
            if len(room.ready) == 2:
                if room.ready[0] != room.ready[1]:
                    await end(room, "BIOS ou disco diferentes. Os dois precisam exatamente dos mesmos arquivos.")
                    return
                room.lead = choose_lead(room)
                room.started = True
                await broadcast(room, {"t": "start", "lead": room.lead, "mode": room.mode})
        elif t == "diag":
            data = diagnostic(m)
            if data is not None:
                room.diag[i] = data
                for j, peer in enumerate(room.peers):
                    if j != i:
                        await send(peer, {"t": "diag", "player": i + 1, **data})
        elif t == "input":
            f, v = m.get("f"), m.get("v")
            if (not room.started or type(f) is not int or f != room.next_input[i]
                    or f >= room.next_frame + MAX_AHEAD or not isinstance(v, list) or len(v) != PAD
                    or any(type(x) is not int or not 0 <= x <= 255 for x in v)):
                await end(room, "Entrada inválida ou sequência fora do limite.")
                return
            room.inputs[i][f] = v
            room.next_input[i] += 1
            # Never invent inputs. Both peers receive exactly the same port order.
            while all(room.next_frame in pending for pending in room.inputs):
                n = room.next_frame
                values = room.inputs[0].pop(n) + room.inputs[1].pop(n)
                room.next_frame += 1
                await broadcast(room, {"t": "frame", "f": n, "v": values})
        elif t == "hash":
            f, h = m.get("f"), m.get("h")
            if (not room.started or type(f) is not int or type(h) is not int or
                    f <= 0 or f % 120 or f > room.next_frame or
                    room.next_frame - f > 600 or not 0 <= h <= 0xffffffff):
                await end(room, "Amostra de sincronização inválida.")
                return
            pair = room.hashes.setdefault(f, {})
            pair[i] = h
            if len(pair) == 2:
                del room.hashes[f]
                if pair[0] != pair[1]:
                    await end(room, f"Possível divergência de memória detectada no quadro {f}.")
                else:
                    await broadcast(room, {"t": "verified", "f": f})
            for old in list(room.hashes):
                if old < room.next_frame - 600:
                    del room.hashes[old]
        elif t in ("score_start", "score_stop"):
            # Host selects the actual in-game team assignment, not pad number by assumption.
            if i != 0 or not room.started:
                return
            if t == "score_start":
                home = m.get("home")
                if room.score_active or type(home) is not int or home not in (1, 2):
                    return
                room.score_home = home
                room.score_active = True
                room.score_floor = room.next_frame
            else:
                if not room.score_active:
                    return
                room.score_active = False
            room.score_generation += 1
            room.score_samples.clear()
            room.score_last = [0, 0]
            room.score_verified = 0
            await broadcast(room, {"t": "score_state", "active": room.score_active,
                                   "generation": room.score_generation, "home": room.score_home,
                                   "floor": room.score_floor})
        elif t == "score":
            # Optional diagnostic only. Invalid/stale samples cannot stop gameplay.
            f, home, away = m.get("f"), m.get("home"), m.get("away")
            if (not room.score_active or type(m.get("generation")) is not int or
                    m["generation"] != room.score_generation or type(f) is not int or
                    f <= room.score_floor or f % 30 or f > room.next_frame or
                    room.next_frame - f > 600 or f <= room.score_last[i] or
                    not valid_score_pair(home, away)):
                return
            room.score_last[i] = f
            pair = room.score_samples.setdefault(f, {})
            pair[i] = (home, away)
            if len(pair) == 2:
                del room.score_samples[f]
                if f > room.score_verified:
                    room.score_verified = f
                    status = "different" if pair[0] != pair[1] else "unavailable" if home == 127 else "matched"
                    result = {"t": "score_result", "generation": room.score_generation,
                              "f": f, "status": status}
                    if status == "matched":
                        result.update(home=home, away=away)
                    await broadcast(room, result)
            for old in list(room.score_samples):
                if old < room.next_frame - 600:
                    del room.score_samples[old]
        elif t == "leave":
            await end(room, "Um jogador saiu da sala.")
        else:
            await end(room, "Mensagem não reconhecida.")


async def cleanup_room(room):
    async with room.lock:
        await end(room, "Um jogador se desconectou. Partida encerrada.")


async def socket(request):
    if len(clients) >= 120:
        raise web.HTTPServiceUnavailable(text="Servidor cheio.")
    ws = web.WebSocketResponse(heartbeat=15, max_msg_size=4096, compress=False)
    await ws.prepare(request)
    clients.add(ws)
    room = None
    interval, count = time.monotonic(), 0
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                break
            now = time.monotonic()
            if now - interval >= 1:
                interval, count = now, 0
            count += 1
            if count > 500:
                break
            try:
                m = json.loads(msg.data)
                assert isinstance(m, dict)
                t = m.get("t")
            except (ValueError, AssertionError):
                break
            if t == "ping" and type(m.get("at")) in (float, int):
                await send(ws, {"t": "pong", "at": m["at"]})
                continue
            if room is None:
                if m.get("protocol") != PROTOCOL or t not in ("create", "join"):
                    await send(ws, {"t": "error", "message": "Protocolo incompatível."})
                    break
                if t == "create":
                    requested_lead = m.get("lead", 0)
                    mode = m.get("mode", "strict")
                    if mode not in ("strict", "fast"):
                        await send(ws, {"t": "error", "message": "Modo de processamento inválido."})
                        break
                    if type(requested_lead) is not int or not (
                            requested_lead == 0 or MIN_LEAD <= requested_lead <= MAX_LEAD):
                        await send(ws, {"t": "error", "message": "Buffer inválido."})
                        break
                    if len(rooms) >= MAX_ROOMS:
                        await send(ws, {"t": "error", "message": "Servidor cheio."})
                        break
                    while True:
                        code = "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(6))
                        if code not in rooms:
                            break
                    room = rooms[code] = Room(code, requested_lead, mode)
                else:
                    code = m.get("code")
                    if not isinstance(code, str) or not CODE.fullmatch(code):
                        await send(ws, {"t": "error", "message": "Código inválido."})
                        break
                    room = rooms.get(code)
                    if not room or room.closed or room.started or len(room.peers) >= 2:
                        room = None
                        await send(ws, {"t": "error", "message": "Sala inexistente, cheia ou iniciada."})
                        break
                room.peers.append(ws)
                room.names.append(player_name(m.get("name"), f"Jogador {len(room.peers)}"))
                async with room.lock:
                    await send(ws, {"t": "room", "code": room.code, "player": room.peers.index(ws)+1, "requestedLead": room.requested_lead, "mode": room.mode})
                    await roster(room)
            else:
                await handle_room(room, ws, m)
                if room.closed:
                    break
    except (ConnectionError, asyncio.TimeoutError):
        pass
    finally:
        clients.discard(ws)
        if room:
            # A disconnected aiohttp handler may be cancelled while notifying the other peer.
            await asyncio.shield(cleanup_room(room))
    return ws


async def headers(request, response):
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    response.headers["X-Content-Type-Options"] = "nosniff"
    # Avoid a stale lobby/protocol after applying a small frontend patch.
    if request.path.endswith((".html", "elite-online.js", "elite-online.css")):
        response.headers["Cache-Control"] = "no-store"


def make_app(root=None):
    mimetypes.add_type("application/wasm", ".wasm")
    app = web.Application(client_max_size=4096)
    app.on_response_prepare.append(headers)
    app.router.add_get("/netplay", socket)
    async def health(request):
        return web.json_response({"ok": True, "protocol": PROTOCOL, "rooms": len(rooms)})
    app.router.add_get("/health", health)
    if root:
        root = Path(root).resolve()
        if not (root / "pcsx2-wasm.wasm").is_file() or not (root / "index.html").is_file():
            raise SystemExit("Emulador ainda não compilado: informe a pasta do artefato WebAssembly.")
        async def index(request):
            raise web.HTTPFound("/index.html?online=1")
        app.router.add_get("/", index)
        app.router.add_static("/", root, show_index=False, follow_symlinks=False)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=None, help="Pasta com index.html + pcsx2-wasm.wasm. Omitir para relay puro.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8080, type=int)
    args = parser.parse_args()
    web.run_app(make_app(args.root), host=args.host, port=args.port, access_log=None)
