"""CoreView music feed: Music Assistant's live music data, ready for screens.

Music Assistant (the Sendspin server) connects to :8928/sendspin and sends the
song's title, artwork, colours and sound features, each stamped with the moment
the speaker plays it. This turns those stamps into wall-clock milliseconds and
serves them to CoreView Studio on :8929 (internal network only):

  GET /feed      newline-delimited JSON, kept open:
                 {"state": {...}}            on connect and on every change
                 {"frames": [[at, level, [bands]], ...], "hits": [[at, strength, beat], ...]}
                 {"clear": true}             skip / seek / stop: drop what's queued
                 {"ping": 1}                 every 5 s
  GET /art/<id>  the current song's cover
  GET /status    counters for troubleshooting
  GET /health    ok

level, bands and strength are 0-255. For level and bands that is a dB scale
(0 = -60 dBFS or quieter, 255 = full scale).
"""

import asyncio
import hashlib
import json
import logging
import os
import time
import uuid
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, web
from aiosendspin.client import ClientListener, SendspinClient
from aiosendspin.models.core import DeviceInfo
from aiosendspin.models.types import Roles
from aiosendspin.models.visualizer import ClientHelloVisualizerSpectrum, ClientHelloVisualizerSupport

DATA_DIR = Path(os.getenv("SENDSPIN_DATA_DIR", "/app/data"))
CLIENT_PORT = int(os.getenv("SENDSPIN_CLIENT_PORT", "8928"))
FEED_PORT = int(os.getenv("FEED_PORT", "8929"))
NAME = os.getenv("CLIENT_NAME", "CoreView Music Visualizer")
BANDS = 24
RATE = 30
BATCH_S = 0.1
KEEP_MS = 60_000
ART_MAX = 4 * 1024 * 1024

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
log = logging.getLogger("music-feed")


def client_id() -> str:
    path = DATA_DIR / "client-id.txt"
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if path.exists():
        return path.read_text().strip()
    value = f"coreview-{uuid.uuid4()}"
    path.write_text(value + "\n")
    path.chmod(0o600)
    return value


def text(value) -> str:
    return value[:200] if isinstance(value, str) else ""


def rgb(value):
    return list(value) if isinstance(value, (tuple, list)) and len(value) == 3 else None


class Feed:
    def __init__(self) -> None:
        self.client: SendspinClient | None = None
        self.listeners: set[asyncio.Queue] = set()
        self.state = {"connected": False, "playing": False, "track": None, "colors": None}
        self.frames: list = []  # sent, and still useful to a screen that joins late
        self.hits: list = []
        self.new_frames: list = []
        self.new_hits: list = []
        self.building: dict[int, dict] = {}
        self.art: dict[str, str] = {}
        self.counts = {"frames": 0, "hits": 0, "beats": 0, "clears": 0, "unsynced": 0}
        self.lead_ms = None

    # ---- out ----
    def push(self, message: dict) -> None:
        line = (json.dumps(message, separators=(",", ":")) + "\n").encode()
        for q in list(self.listeners):
            if q.qsize() > 300:  # a reader that stopped reading
                self.listeners.discard(q)
                q.put_nowait(None)
            else:
                q.put_nowait(line)

    def set_state(self, **changes) -> None:
        if any(self.state.get(k) != v for k, v in changes.items()):
            self.state.update(changes)
            self.push({"state": self.state})

    def wall_ms(self, server_us: int) -> int | None:
        c = self.client
        if c is None or not c.is_time_synchronized():
            self.counts["unsynced"] += 1
            return None
        return round(time.time() * 1000 + (c.compute_play_time(server_us) - c.now_us()) / 1000)

    # ---- in ----
    def on_metadata(self, payload) -> None:
        m = payload.metadata
        if m is None:
            return
        title = text(getattr(m, "title", None))
        if not title:
            self.set_state(track=None)
            return
        url = getattr(m, "artwork_url", None)
        art = None
        if isinstance(url, str) and url.startswith(("http://", "https://")):
            art = hashlib.sha256(url.encode()).hexdigest()[:24]
            self.art[art] = url
            while len(self.art) > 20:
                self.art.pop(next(iter(self.art)))
        at = self.wall_ms(m.timestamp) or round(time.time() * 1000)
        p = getattr(m, "progress", None)
        progress = getattr(p, "track_progress", None)
        self.set_state(track={
            "title": title, "artist": text(getattr(m, "artist", None)), "album": text(getattr(m, "album", None)),
            "art": art, "at": at,
            "startedAt": at - progress if isinstance(progress, int) else None,
            "duration": getattr(p, "track_duration", None) or None,
            "moving": bool(getattr(p, "playback_speed", 0)),
        })

    def on_color(self, payload) -> None:
        c = payload.color
        if c is not None:
            self.set_state(colors={k: rgb(getattr(c, k, None)) for k in ("background_dark", "primary", "accent", "on_dark")})

    def on_group(self, payload) -> None:
        s = getattr(payload, "playback_state", None)
        if s is not None:
            self.set_state(playing=str(getattr(s, "value", s)) == "playing")

    def on_visualizer(self, frames) -> None:
        for f in frames:
            if f.peak_strength is not None or f.is_downbeat is not None:
                at = self.wall_ms(f.timestamp_us)
                if at is None:
                    continue
                beat = 0 if f.is_downbeat is None else (2 if f.is_downbeat else 1)
                self.new_hits.append([at, f.peak_strength if f.peak_strength is not None else 0, beat])
                self.counts["beats" if beat else "hits"] += 1
                continue
            b = self.building.setdefault(f.timestamp_us, {"seen": time.monotonic()})
            if f.loudness is not None:
                b["level"] = f.loudness >> 8
            if f.spectrum is not None:
                b["bands"] = [v >> 8 for v in f.spectrum]

    def on_clear(self, _roles=None) -> None:
        self.counts["clears"] += 1
        self.frames, self.hits, self.new_frames, self.new_hits, self.building = [], [], [], [], {}
        self.push({"clear": True})

    def on_disconnect(self) -> None:
        self.on_clear()
        self.set_state(connected=False, playing=False, track=None, colors=None)

    # ---- loop ----
    def flush(self) -> None:
        now = time.monotonic()
        # Loudness and spectrum arrive as separate messages with the same stamp.
        for ts in sorted(self.building):
            b = self.building[ts]
            if ("level" in b and "bands" in b) or now - b["seen"] > 0.3:
                del self.building[ts]
                at = self.wall_ms(ts)
                if at is not None and "bands" in b:
                    self.new_frames.append([at, b.get("level", 0), b["bands"]])
                    self.counts["frames"] += 1
        if not self.new_frames and not self.new_hits:
            return
        message = {"frames": self.new_frames, "hits": self.new_hits}
        self.push(message)
        wall = time.time() * 1000
        if self.new_frames:
            self.lead_ms = round(self.new_frames[-1][0] - wall)
        self.frames = [f for f in self.frames + self.new_frames if wall - 500 < f[0] < wall + KEEP_MS]
        self.hits = [h for h in self.hits + self.new_hits if wall - 500 < h[0] < wall + KEEP_MS]
        self.new_frames, self.new_hits = [], []

    async def run(self) -> None:
        last_ping = 0.0
        while True:
            await asyncio.sleep(BATCH_S)
            try:
                self.set_state(connected=bool(self.client and self.client.connected))
                self.flush()
            except Exception:
                log.exception("feed loop")
            if time.monotonic() - last_ping > 5:
                last_ping = time.monotonic()
                self.push({"ping": 1})

    # ---- http ----
    async def feed(self, request: web.Request) -> web.StreamResponse:
        res = web.StreamResponse(headers={"Content-Type": "application/x-ndjson", "Cache-Control": "no-store"})
        await res.prepare(request)
        q: asyncio.Queue = asyncio.Queue()
        wall = time.time() * 1000
        first = [{"state": self.state}, {"clear": True},
                 {"frames": [f for f in self.frames if f[0] > wall - 300], "hits": [h for h in self.hits if h[0] > wall]}]
        for message in first:
            await res.write((json.dumps(message, separators=(",", ":")) + "\n").encode())
        self.listeners.add(q)
        try:
            while (line := await q.get()) is not None:
                await res.write(line)
        except (ConnectionResetError, asyncio.CancelledError):
            pass
        finally:
            self.listeners.discard(q)
        return res

    async def art_handler(self, request: web.Request) -> web.Response:
        url = self.art.get(request.match_info["id"])
        if not url:
            raise web.HTTPNotFound
        try:
            async with ClientSession(timeout=ClientTimeout(total=10)) as s, s.get(url) as r:
                kind = r.headers.get("Content-Type", "").split(";")[0]
                if r.status != 200 or kind not in ("image/jpeg", "image/png", "image/webp"):
                    raise web.HTTPBadGateway
                body = bytearray()
                async for part in r.content.iter_chunked(65536):
                    body += part
                    if len(body) > ART_MAX:
                        raise web.HTTPBadGateway
        except (OSError, asyncio.TimeoutError) as ex:
            raise web.HTTPBadGateway from ex
        return web.Response(body=bytes(body), content_type=kind)

    async def status(self, _request: web.Request) -> web.Response:
        return web.json_response({**self.state, "counts": self.counts, "leadMs": self.lead_ms,
                                  "queued": len(self.frames), "readers": len(self.listeners)})


async def main() -> None:
    feed = Feed()
    cid = client_id()
    client = feed.client = SendspinClient(
        cid, NAME, [Roles.METADATA, Roles.COLOR, Roles.VISUALIZER],
        device_info=DeviceInfo(product_name="CoreView", manufacturer="CoreView", software_version="2"),
        visualizer_support=ClientHelloVisualizerSupport(
            buffer_capacity=32768, rate_max=RATE, types=["loudness", "spectrum", "peak", "beat"],
            spectrum=ClientHelloVisualizerSpectrum(n_disp_bins=BANDS, scale="mel", f_min=40, f_max=14000)))
    client.add_metadata_listener(feed.on_metadata)
    client.add_color_listener(feed.on_color)
    client.add_group_update_listener(feed.on_group)
    client.add_visualizer_listener(feed.on_visualizer)
    client.add_stream_clear_listener(feed.on_clear)
    client.add_stream_end_listener(feed.on_clear)
    client.add_disconnect_listener(feed.on_disconnect)

    async def connection(ws) -> None:
        gone = asyncio.Event()
        remove = client.add_disconnect_listener(gone.set)
        try:
            await client.attach_websocket(ws)
            log.info("Music Assistant connected")
            await gone.wait()
            log.info("Music Assistant disconnected")
        finally:
            remove()

    listener = ClientListener(cid, connection, port=CLIENT_PORT, advertise_mdns=False, client_name=NAME)
    await listener.start()
    app = web.Application()
    app.router.add_get("/health", lambda _r: web.Response(text="ok"))
    app.router.add_get("/status", feed.status)
    app.router.add_get("/feed", feed.feed)
    app.router.add_get("/art/{id:[0-9a-f]{24}}", feed.art_handler)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", FEED_PORT).start()
    try:
        await feed.run()
    finally:
        await runner.cleanup()
        await listener.stop()
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
