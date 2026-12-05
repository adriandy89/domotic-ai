#!/usr/bin/env python3
"""A fake display API for testing domotic-display on the device, without
the platform: http on 127.0.0.1 only (the app allows plain http there).

  GET  /api/v1/display/snapshot  the contract fixture (ETag / 304)
  GET  /api/v1/display/stream    SSE: pings, and the device "reporting"
                                 each command it gets 0.4 s later
  POST /api/v1/display/command   ok (echoed on the stream as sensor.data)
  POST /control/revoke           every call answers 401 from then on
  POST /control/event            body: a stream event to push as is
  GET  /plan.png                 a plan image (with --image)

Usage: fake-api.py FIXTURE [--port 8099] [--image] [--no-plan] [--many N]
  --no-plan   a home without plan or 3D (every device in the grid)
  --many N    N more sensors, none of them on the plan (the strip)
Standard library only (the Pi has python3, nothing else).
"""
import json
import queue
import struct
import sys
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = "dsp_fake-display-token-for-tests-only-0001"
args = sys.argv[1:]
fixture = json.load(open(args[0], encoding="utf-8"))
port = int(args[args.index("--port") + 1]) if "--port" in args else 8099
revoked = False
listeners = []
lock = threading.Lock()


def png(width, height):
    """A light plan-like grid, as an uncompressed-ish PNG."""
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            wall = x % 160 < 6 or y % 120 < 6 or x > width - 7 or y > height - 7
            row += bytes((70, 74, 82) if wall else (214, 210, 200))
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 6)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")


if "--many" in args:
    base = next(d for d in fixture["devices"] if d["kind"] == "sensor")
    for i in range(int(args[args.index("--many") + 1])):
        d = json.loads(json.dumps(base))
        d["id"] = f"00000000-0000-4000-8000-{i:012d}"
        d["uniqueId"] = f"fake-sensor-{i}"
        d["name"] = f"Sensor de prueba {i + 1} con nombre largo"
        d["pos2d"] = None
        d["place3d"] = None
        fixture["devices"].append(d)
if "--no-plan" in args:
    fixture["plan"] = {"preferred": "none", "image": None, "levels": []}
    fixture["scene"] = None

PLAN = png(960, 600) if "--image" in args else None
if PLAN:
    fixture["plan"]["preferred"] = "image"
    fixture["plan"]["image"] = {"url": f"http://127.0.0.1:{port}/plan.png"}


def push(event):
    with lock:
        for q in listeners:
            q.put(event)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        sys.stderr.write("fake-api: " + (fmt % a) + "\n")

    def authorized(self):
        if revoked or self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self.send_json(401, {"statusCode": 401, "message": "Unauthorized"})
            return False
        return True

    def send_json(self, status, body, headers=None):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/plan.png" and PLAN:
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(PLAN)))
            self.end_headers()
            self.wfile.write(PLAN)
            return
        if not self.authorized():
            return
        if self.path == "/api/v1/display/snapshot":
            etag = f'"{fixture["revision"]}"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_json(200, fixture, {"ETag": etag})
        elif self.path == "/api/v1/display/stream":
            self.stream()
        else:
            self.send_json(404, {"message": "not found"})

    def stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        q = queue.Queue()
        with lock:
            listeners.append(q)
        try:
            while not revoked:
                try:
                    event = q.get(timeout=15)
                except queue.Empty:
                    event = {"topic": "ping", "payload": {"timestamp": int(time.time() * 1000)}}
                self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with lock:
                listeners.remove(q)
            self.close_connection = True

    def do_POST(self):
        global revoked
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/control/revoke":
            revoked = True
            self.send_json(200, {"revoked": True})
            return
        if self.path == "/control/event":
            push(body)
            self.send_json(200, {"pushed": True})
            return
        if not self.authorized():
            return
        if self.path == "/api/v1/display/command":
            req_id, device, command = body.get("requestId"), body.get("deviceId"), body.get("command", {})
            sys.stderr.write(f"fake-api: COMMAND {device} {json.dumps(command)}\n")

            def report():
                time.sleep(0.4)
                push({"topic": "sensor.data", "payload": {"deviceId": device, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()), "data": command}})

            threading.Thread(target=report, daemon=True).start()
            self.send_json(200, {"requestId": req_id, "ok": True})
        else:
            self.send_json(404, {"message": "not found"})


print(f"fake-api: http://127.0.0.1:{port} token {TOKEN}", flush=True)
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
