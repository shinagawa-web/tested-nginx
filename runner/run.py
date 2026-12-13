import datetime
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import uuid

BACKEND = r"""
import json, os, socket
data = os.environb[b"RESPONSE"]
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("0.0.0.0", 8080))
s.listen(16)
print("ready", flush=True)
while True:
    c, _ = s.accept()
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = c.recv(65536)
        if not chunk:
            break
        buf += chunk
    print("request " + json.dumps(buf.split(b"\r\n\r\n")[0].decode("latin-1")), flush=True)
    c.sendall(data)
    c.close()
"""

KEEPALIVE_BACKEND = r"""
import json, os, socket
data = os.environb[b"RESPONSE"]
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("0.0.0.0", 8080))
s.listen(16)
print("ready", flush=True)
while True:
    c, _ = s.accept()
    c.settimeout(3)
    buf, served = b"", 0
    while True:
        try:
            while b"\r\n\r\n" not in buf:
                chunk = c.recv(65536)
                if not chunk:
                    raise EOFError
                buf += chunk
        except EOFError:
            if served:
                print("close nginx", flush=True)
            break
        except socket.timeout:
            print("close open", flush=True)
            break
        head, _, buf = buf.partition(b"\r\n\r\n")
        print("request " + json.dumps(head.decode("latin-1")), flush=True)
        c.sendall(data)
        served += 1
        lines = head.split(b"\r\n")
        conn = b",".join(l.split(b":", 1)[1].strip().lower() for l in lines[1:] if l.lower().startswith(b"connection:"))
        if b"close" in conn or lines[0].endswith(b"HTTP/1.0") and b"keep-alive" not in conn:
            print("close backend", flush=True)
            break
    c.close()
"""

FASTCGI_BACKEND = r"""
import json, os, socket, struct
data = os.environb[b"RESPONSE"]
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("0.0.0.0", 8080))
s.listen(16)
print("ready", flush=True)
def recv(c, n):
    buf = b""
    while len(buf) < n:
        chunk = c.recv(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf
def length(p, i):
    if p[i] < 128:
        return p[i], i + 1
    if i + 4 > len(p):
        raise ValueError
    return struct.unpack(">I", p[i : i + 4])[0] & 0x7FFFFFFF, i + 4
def params(p):
    out, i = [], 0
    while i < len(p):
        n, i = length(p, i)
        v, i = length(p, i)
        if i + n + v > len(p):
            raise ValueError
        out.append([p[i : i + n].decode("latin-1"), p[i + n : i + n + v].decode("latin-1")])
        i += n + v
    return out
while True:
    c, _ = s.accept()
    p, rid = b"", 1
    while True:
        h = recv(c, 8)
        if h is None:
            break
        _, kind, rid, n, pad = struct.unpack(">BBHHBx", h)
        body = recv(c, n + pad)
        if body is None:
            break
        if kind == 4 and n:
            p += body[:n]
        if kind == 5 and not n:
            break
    try:
        names = params(p)
    except ValueError:
        print("request " + json.dumps("malformed FastCGI parameters"), flush=True)
        c.close()
        continue
    print("request " + json.dumps("\r\n".join(["FastCGI params"] + [f"{k}: {v}" for k, v in names])), flush=True)
    out = data
    while out:
        part, out = out[:65535], out[65535:]
        c.sendall(struct.pack(">BBHHBx", 1, 6, rid, len(part), 0) + part)
    c.sendall(struct.pack(">BBHHBx", 1, 6, rid, 0, 0))
    c.sendall(struct.pack(">BBHHBx", 1, 3, rid, 8, 0) + bytes(8))
    c.close()
"""

MAIL_BACKEND = r"""
import json, re, socket, threading
from urllib.parse import unquote
ip = socket.gethostbyname(socket.gethostname())
users = {("test@example.com", "secret"), ('EXAMPLE\\alice', 'Tr0ub"4dor')}
def listen(port):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", port))
    s.listen(16)
    return s
def auth(c):
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = c.recv(65536)
        if not chunk:
            break
        buf += chunk
    head = buf.split(b"\r\n\r\n")[0].decode("latin-1")
    print("request " + json.dumps(head), flush=True)
    h = {}
    for line in head.split("\r\n")[1:]:
        k, _, v = line.partition(":")
        h[k.strip().lower()] = unquote(v.strip())
    if h.get("auth-method") == "cram-md5" and h.get("auth-pass"):
        reply = "Auth-Status: WAIT\r\nAuth-Wait: 0\r\n"
    elif (h.get("auth-user"), h.get("auth-pass")) in users:
        reply = f"Auth-Status: OK\r\nAuth-Server: {ip}\r\nAuth-Port: 8143\r\n"
    else:
        reply = "Auth-Status: Invalid login or password\r\n"
    c.sendall(("HTTP/1.0 200 OK\r\n" + reply + "Content-Length: 0\r\n\r\n").encode("latin-1"))
    c.close()
def imap(c):
    f = c.makefile("rb")
    c.sendall(b"* OK fake imap server ready\r\n")
    while True:
        line = f.readline()
        if not line:
            break
        while m := re.search(rb"\{(\d+)\}\r?\n$", line):
            c.sendall(b"+ \r\n")
            line += f.read(int(m.group(1)))
            line += f.readline()
        print("imap " + json.dumps(line.decode("latin-1")), flush=True)
        tag = line.split()[0] if line.split() else b""
        rest = re.sub(rb"^\S+\s+", b"", line)
        if re.match(rb"logout", rest, re.I):
            c.sendall(tag + b" OK logout ok\r\n")
        elif re.match(rb"login ", rest, re.I):
            c.sendall(tag + b" OK login ok\r\n")
        else:
            c.sendall(tag + b" ERR unknown command\r\n")
    c.close()
def serve(s, fn):
    while True:
        c, _ = s.accept()
        threading.Thread(target=fn, args=(c,), daemon=True).start()
a, i = listen(8080), listen(8143)
print("ready", flush=True)
threading.Thread(target=serve, args=(i, imap), daemon=True).start()
serve(a, auth)
"""


def sh(args, check=False, **kw):
    # Most callers read returncode or the output; pass check=True to raise instead.
    return subprocess.run(args, capture_output=True, text=True, check=check, **kw)


def make_cert(d, name):
    sh(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-subj",
            f"/CN={name}",
            "-days",
            "2",
            "-keyout",
            os.path.join(d, f"{name}.key"),
            "-out",
            os.path.join(d, f"{name}.crt"),
        ],
        check=True,
    )


def write_case(config, files=None, certs=()):
    d = tempfile.mkdtemp()
    with open(os.path.join(d, "nginx.conf"), "w") as f:
        f.write(config.lstrip("\n"))
    names = ["nginx.conf"]
    for name in ["a", *certs]:
        make_cert(d, name)
        names += [f"{name}.crt", f"{name}.key"]
    for name, text in (files or {}).items():
        with open(os.path.join(d, name), "w") as f:
            f.write(text.lstrip("\n"))
        names.append(name)
    if "b.crt" in config:
        make_cert(d, "b")
        names.append("b.crt")
    for name in os.listdir(d):
        os.chmod(os.path.join(d, name), 0o644)
    mounts = []
    for name in names:
        mounts += ["-v", f"{os.path.join(d, name)}:/etc/nginx/{name}:ro"]
    return mounts


def classify(code, stderr):
    if code != 0 or "[emerg]" in stderr:
        return "emerg"
    if "[warn]" in stderr:
        return "warn"
    return "ok"


def run_start(image, mounts):
    p = sh(["docker", "run", "--rm", *mounts, image, "nginx", "-t"], timeout=120)
    return {"result": classify(p.returncode, p.stderr), "exit": p.returncode, "output": p.stderr.strip()}


def start_backend(response, script=BACKEND):
    net = f"tn-{uuid.uuid4().hex[:12]}"
    sh(["docker", "network", "create", net], check=True)
    env = ["-e", f"RESPONSE={response}"] if response is not None else []
    p = sh(
        ["docker", "run", "-d", "--network", net, "--network-alias", "backend", *env, "python:3-alpine", "python", "-c", script],
        timeout=600,
    )
    cid = p.stdout.strip()
    for _ in range(100):
        if "ready" in sh(["docker", "logs", cid]).stdout:
            break
        time.sleep(0.2)
    return net, cid


def wait_close(cid):
    for _ in range(50):
        got = [l[len("close ") :] for l in sh(["docker", "logs", cid]).stdout.splitlines() if l.startswith("close ")]
        if got:
            return got[-1]
        time.sleep(0.2)
    return None


def stop_backend(net, cid):
    if cid:
        sh(["docker", "rm", "-f", cid])
    sh(["docker", "network", "rm", net])


def start_server(image, mounts, port, net=None):
    extra = ["--network", net] if net else []
    p = sh(["docker", "run", "-d", *extra, "-p", f"127.0.0.1::{port}", *mounts, image], timeout=120)
    if p.returncode != 0:
        return None, None, p.stderr.strip()
    cid = p.stdout.strip()
    hostport = None
    for _ in range(50):
        q = sh(["docker", "port", cid, f"{port}/tcp"])
        if q.returncode == 0 and q.stdout.strip():
            hostport = int(q.stdout.strip().splitlines()[0].rsplit(":", 1)[1])
            try:
                socket.create_connection(("127.0.0.1", hostport), timeout=1).close()
                return cid, hostport, ""
            except OSError:
                pass
        time.sleep(0.2)
    logs = sh(["docker", "logs", cid]).stderr.strip()
    return cid, None, logs


def stop_server(cid):
    if cid:
        logs = sh(["docker", "logs", cid])
        sh(["docker", "rm", "-f", cid])
        return (logs.stdout + logs.stderr).strip()
    return ""


ERROR_LINE = re.compile(r"^\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2} (\[\w+\]) \d+#\d+: (?:\*\d+ )?(.*)$")


def error_lines(cid):
    return sh(["docker", "logs", cid]).stderr.splitlines() if cid else []


def stop_with_errors(cid, skip):
    logs = sh(["docker", "logs", cid])
    sh(["docker", "rm", "-f", cid])
    return (logs.stdout + logs.stderr).strip(), error_log(logs.stderr.splitlines()[skip:])


def error_log(lines):
    out = []
    for line in lines:
        m = ERROR_LINE.match(line)
        if m:
            msg = re.split(r", (?:client|server|request|upstream|host|referrer|subrequest): ", m.group(2), maxsplit=1)[0]
            msg = re.sub(r"\b(worker process|process) \d+", r"\1 N", msg)
            out.append(f"{m.group(1)} {msg}")
    return out


def fetch(port, request, half_close):
    data, err = b"", ""
    for _ in range(30):
        data, err = b"", ""
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=10)
            s.sendall(request.encode("latin-1"))
            if half_close:
                s.shutdown(socket.SHUT_WR)
            while True:
                chunk = s.recv(65536)
                if not chunk:
                    break
                data += chunk
            s.close()
        except OSError as e:
            err = str(e)
        if data:
            break
        time.sleep(0.5)
    return data, err


H2_TYPES = ["DATA", "HEADERS", "PRIORITY", "RST_STREAM", "SETTINGS", "PUSH_PROMISE", "PING", "GOAWAY", "WINDOW_UPDATE", "CONTINUATION"]
H2_ERRORS = [
    "NO_ERROR",
    "PROTOCOL_ERROR",
    "INTERNAL_ERROR",
    "FLOW_CONTROL_ERROR",
    "SETTINGS_TIMEOUT",
    "STREAM_CLOSED",
    "FRAME_SIZE_ERROR",
    "REFUSED_STREAM",
    "CANCEL",
    "COMPRESSION_ERROR",
    "CONNECT_ERROR",
    "ENHANCE_YOUR_CALM",
    "INADEQUATE_SECURITY",
    "HTTP_1_1_REQUIRED",
]


def h2_error(code):
    return H2_ERRORS[code] if code < len(H2_ERRORS) else f"0x{code:x}"


def h2_frames(data, names=()):
    lines, i = [], 0
    while i < len(data):
        if len(data) - i < 9:
            return None
        n = int.from_bytes(data[i : i + 3], "big")
        kind = data[i + 3]
        payload = data[i + 9 : i + 9 + n]
        if kind >= len(H2_TYPES) or len(payload) < n:
            return None
        line = f"HTTP/2 {H2_TYPES[kind]}"
        if kind == 7 and n >= 8:
            line += " " + h2_error(int.from_bytes(payload[4:8], "big"))
        elif kind == 3 and n >= 4:
            line += " " + h2_error(int.from_bytes(payload[0:4], "big"))
        elif kind == 1 and (status := h2_status(data[i + 4], payload)):
            line += " :status " + status
        if kind == 1:
            line += "".join(" " + name for name in names if h2_has(payload, name))
        lines.append(line)
        i += 9 + n
    return lines


def is_text(data):
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return b"\x00" not in data


def h2_status(flags, p):
    if flags & 0x8 and p:
        p = p[1 : len(p) - p[0]]
    if flags & 0x20:
        p = p[5:]
    if not p:
        return None
    b = p[0]
    if b & 0x80 and 8 <= b & 0x7F <= 14:
        return ["200", "204", "206", "304", "400", "404", "500"][(b & 0x7F) - 8]
    if b in (0x48, 0x08, 0x18) and len(p) > 1 and not p[1] & 0x80:
        return p[2 : 2 + p[1]].decode("latin-1")
    return None


HUFFMAN = {
    "a": "00011",
    "b": "100011",
    "c": "00100",
    "d": "100100",
    "e": "00101",
    "f": "100101",
    "g": "100110",
    "h": "100111",
    "i": "00110",
    "j": "1110100",
    "k": "1110101",
    "l": "101000",
    "m": "101001",
    "n": "101010",
    "o": "00111",
    "p": "101011",
    "q": "1110110",
    "r": "101100",
    "s": "01000",
    "t": "01001",
    "u": "101101",
    "v": "1110111",
    "w": "1111000",
    "x": "1111001",
    "y": "1111010",
    "z": "1111011",
    "-": "010110",
}


def h2_huffman(s):
    bits = "".join(HUFFMAN[c] for c in s)
    bits += "1" * (-len(bits) % 8)
    return int(bits, 2).to_bytes(len(bits) // 8, "big")


def h2_has(payload, name):
    raw = name.encode("latin-1")
    if h2_int(len(raw), 7) + raw in payload:
        return True
    if not all(c in HUFFMAN for c in name):
        return False
    h = h2_huffman(name)
    n = h2_int(len(h), 7)
    return bytes([n[0] | 0x80]) + n[1:] + h in payload


H2_PREFACE = b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"


def h2_int(v, bits):
    m = (1 << bits) - 1
    if v < m:
        return bytes([v])
    out = [m]
    v -= m
    while v >= 128:
        out.append(v % 128 | 128)
        v //= 128
    out.append(v)
    return bytes(out)


def h2_frame(kind, flags, sid, payload):
    return len(payload).to_bytes(3, "big") + bytes([kind, flags]) + sid.to_bytes(4, "big") + payload


def h2_extra(f):
    payload = b""
    if f["type"] == "GOAWAY":
        payload = (
            f.get("last_stream", 0).to_bytes(4, "big")
            + H2_ERRORS.index(f.get("error", "NO_ERROR")).to_bytes(4, "big")
            + f.get("debug", "").encode("latin-1")
        )
    return h2_frame(H2_TYPES.index(f["type"]), f.get("flags", 0), f["stream"], payload)


def h2_request(headers, frames=(), body=None):
    block = b""
    for name, value in headers:
        n, v = name.encode("latin-1"), value.encode("latin-1")
        block += b"\x00" + h2_int(len(n), 7) + n + h2_int(len(v), 7) + v
    out = H2_PREFACE + h2_frame(4, 0, 0, b"") + b"".join(map(h2_extra, frames))
    if body is None:
        return out + h2_frame(1, 0x5, 1, block)
    return out + h2_frame(1, 0x4, 1, block) + h2_frame(0, 0x1, 1, body.encode("latin-1"))


def h2_done(data):
    i = 0
    while len(data) - i >= 9:
        n = int.from_bytes(data[i : i + 3], "big")
        kind, flags = data[i + 3], data[i + 4]
        sid = int.from_bytes(data[i + 5 : i + 9], "big") & 0x7FFFFFFF
        if len(data) - i - 9 < n:
            return False
        if kind == 7 or (sid == 1 and (kind == 3 or (kind in (0, 1) and flags & 1))):
            return True
        i += 9 + n
    return False


def fetch_h2(port, request):
    data, err = b"", ""
    for _ in range(30):
        data = b""
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=5)
            s.sendall(request)
            while not h2_done(data):
                chunk = s.recv(65536)
                if not chunk:
                    break
                data += chunk
            s.close()
        except OSError as e:
            err = str(e)
        if data:
            break
        time.sleep(0.5)
    return data, err


def fetch_h2_pings(port, pings, every):
    data, err = b"", ""
    for _ in range(30):
        data, err = b"", ""
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=5)
            start = time.monotonic()
            for k in range(pings + 1):
                if k:
                    while not h2_done(data) and (left := start + k * every - time.monotonic()) > 0:
                        s.settimeout(left)
                        try:
                            chunk = s.recv(65536)
                        except TimeoutError:
                            break
                        if not chunk:
                            break
                        data += chunk
                    if h2_done(data) or time.monotonic() < start + k * every:
                        break
                if k < pings:
                    first = H2_PREFACE + h2_frame(4, 0, 0, b"") if k == 0 else b""
                    s.sendall(first + h2_frame(6, 0, 0, k.to_bytes(8, "big")))
            s.close()
        except OSError as e:
            err = str(e)
        if data:
            break
        time.sleep(0.5)
    return data, err


def expand(request):
    if isinstance(request, (str, bytes)):
        return request
    return "".join(p if isinstance(p, str) else p["text"] * p["times"] for p in request)


def run_resp(
    image, mounts, request, backend=None, repeat=1, then=None, names=(), script=BACKEND, last=False, half_close=True, port=80, pings=None
):
    net, bid = start_backend(backend, script) if backend is not None else (None, None)
    try:
        wait = (lambda: wait_close(bid)) if script is KEEPALIVE_BACKEND else None
        out = resp(image, mounts, request, net, repeat, then, names, last, half_close and net is None, port, pings, wait)
        if wait:
            out["backend_close"] = wait()
        if bid:
            got = [l[len("request ") :] for l in sh(["docker", "logs", bid]).stdout.splitlines() if l.startswith("request ")]
            if got:
                out["backend_request"] = json.loads(got[-1])
        if net and out.get("result") == "error":
            q = sh(["docker", "logs", bid]) if bid else None
            out["backend_log"] = (q.stdout + q.stderr).strip() if q else "no backend container"
        return out
    finally:
        if net:
            stop_backend(net, bid)


def parse_http(data):
    head, _, body = data.partition(b"\r\n\r\n")
    lines = head.decode("latin-1").split("\r\n")
    parts = lines[0].split(" ", 2)
    status = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None
    return {"status": status, "body": body.decode("latin-1"), "status_line": lines[0], "raw": data.decode("latin-1")}


def last_of(data):
    parts = re.split(rb"(?<=\r\n\r\n)(?=HTTP/1\.)", data)
    return parts[-1], len(parts)


def resp(image, mounts, request, net, repeat, then=None, names=(), last=False, half_close=True, listen=80, pings=None, wait=None):
    cid, port, err = start_server(image, mounts, listen, net)
    if port is None:
        stop_server(cid)
        return {"result": "nostart", "output": err}
    skip = len(error_lines(cid))
    for _ in range(repeat):
        if pings:
            data, err = fetch_h2_pings(port, pings["count"], pings["every"])
        elif isinstance(request, bytes):
            data, err = fetch_h2(port, request)
        else:
            data, err = fetch(port, request, half_close)
        if not data:
            break
    if not data and err:
        log, errors = stop_with_errors(cid, skip)
        return {"result": "error", "output": err, "log": log, "error_log": errors}
    after = None
    if then is not None:
        tdata, terr = fetch(port, then, half_close)
        after = parse_http(tdata) if tdata.startswith(b"HTTP/") else {"status": None, "raw": tdata.decode("latin-1"), "error": terr}
    if wait:
        wait()
    log, errors = stop_with_errors(cid, skip)
    count = None
    if last and data.startswith(b"HTTP/"):
        data, count = last_of(data)
    out = {**resp_out(data, log, names), "error_log": errors}
    if count is not None:
        out["responses"] = count
    if after is not None:
        out["then"] = after
    return out


def resp_out(data, log, names=()):
    if not data:
        return {"status": None, "closed": True, "raw": "", "log": log}
    frames = None if data.startswith(b"HTTP/") else h2_frames(data, names)
    if frames:
        return {"status": None, "frames": frames, "raw": "\r\n".join(frames), "log": log}
    if not data.startswith(b"HTTP/") and not is_text(data):
        return {"status": None, "raw": data.hex(), "log": log}
    return {**parse_http(data), "log": log}


def talk(port, lines):
    answers, err, closed = [], "", False
    for _ in range(30):
        answers, err, closed = [], "", False
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=10)
            f = s.makefile("rb")
            greeting = f.readline()
            if not greeting:
                s.close()
                time.sleep(0.5)
                continue
            answers.append(greeting.decode("latin-1").rstrip("\r\n"))
            tag = None
            for line in lines:
                if isinstance(line, dict):
                    s.sendall(line["send"].encode("latin-1"))
                    time.sleep(0.1)
                    s.sendall(line["then"].encode("latin-1") + b"\r\n")
                    line = line["send"] + line["then"]
                else:
                    s.sendall(line.encode("latin-1") + b"\r\n")
                tag = tag or line.split("\r\n")[-1].split(" ", 1)[0]
                if re.search(r"\{\d+\+\}$", line):
                    continue
                cont = re.search(r"\{\d+\}$", line)
                want = line.count("\r\n") + 1
                while True:
                    a = f.readline()
                    if not a:
                        closed = True
                        break
                    a = a.decode("latin-1").rstrip("\r\n")
                    answers.append(a)
                    if cont and a.startswith("+"):
                        break
                    if a.startswith(tag + " "):
                        tag = None
                        break
                    if re.match(r"\d{3} ", a):
                        want -= 1
                        if want <= 0:
                            tag = None
                            break
                if closed:
                    break
            s.close()
        except OSError as e:
            err = str(e)
        if answers:
            break
        time.sleep(0.5)
    return answers, err, closed


def run_mail(image, mounts, lines, port):
    net, bid = start_backend(None, MAIL_BACKEND)
    try:
        cid, hostport, err = start_server(image, mounts, port, net)
        if hostport is None:
            stop_server(cid)
            return {"result": "nostart", "output": err}
        skip = len(error_lines(cid))
        answers, err, closed = talk(hostport, lines)
        log, errors = stop_with_errors(cid, skip)
        blog = sh(["docker", "logs", bid]).stdout.splitlines()
        out = {"status": None, "answers": answers, "raw": "".join(a + "\r\n" for a in answers), "log": log, "error_log": errors}
        if not answers:
            out.update({"result": "error", "output": err})
        elif closed:
            out["closed_after"] = True
        out["result"] = out.get("result") or answers[-1]
        got = [json.loads(l[len("request ") :]) for l in blog if l.startswith("request ")]
        if got:
            out["backend_request"] = got[-1]
        imap = [json.loads(l[len("imap ") :]) for l in blog if l.startswith("imap ")]
        if imap:
            out["backend_imap"] = imap
        return out
    finally:
        stop_backend(net, bid)


def tls_outcome(out):
    keep = []
    for line in out.splitlines():
        if line.startswith("Protocol") or "Cipher is" in line or "SSL alert number" in line:
            keep.append(line.strip())
    return "\n".join(keep)


def resume_outcome(out):
    keep = []
    for line in out.splitlines():
        s = line.strip()
        if s.startswith(("New, ", "Reused, ", "HTTP/")) or "SSL alert number" in s:
            keep.append(s)
    return "\n".join(keep)


def run_resume(port, protocol, first, second, request, first_request=None):
    with tempfile.TemporaryDirectory() as d:
        sess = os.path.join(d, "sess.pem")
        sh(
            ["openssl", "s_client", f"-{protocol}", "-connect", f"127.0.0.1:{port}", "-servername", first, "-sess_out", sess]
            + (["-ign_eof"] if first_request else []),
            input=first_request or "",
            timeout=30,
        )
        p = sh(
            ["openssl", "s_client", f"-{protocol}", "-connect", f"127.0.0.1:{port}", "-servername", second, "-sess_in", sess, "-ign_eof"],
            input=request,
            timeout=30,
        )
    out = p.stdout + p.stderr
    reused = ""
    for line in out.splitlines():
        if line.startswith(("New, ", "Reused, ")):
            reused = line.split(",", 1)[0]
    text = p.stdout.replace("\r\n", "\n")
    i = text.find("HTTP/")
    if i < 0:
        return {"result": "fail", "reused": reused, "exit": p.returncode, "output": resume_outcome(out)}
    head, _, body = text[i:].partition("\n\n")
    body = body.split("---\nPost-Handshake New Session Ticket arrived:", 1)[0]
    tail = body.splitlines(keepends=True)
    while tail and tail[-1].strip() in ("closed", "DONE", "") or tail and tail[-1].startswith("read:errno="):
        tail.pop()
    status_line = head.split("\n")[0]
    parts = status_line.split(" ", 2)
    status = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None
    return {
        "result": "ok",
        "reused": reused,
        "status": status,
        "status_line": status_line,
        "body": "".join(tail),
        "exit": p.returncode,
        "output": resume_outcome(out),
    }


def run_tls(image, mounts, protocol, resume_from=None, servername=None, request=None, first_request=None, alpn=None):
    cid, port, err = start_server(image, mounts, 443)
    if port is None:
        stop_server(cid)
        return {"result": "nostart", "output": err}
    for _ in range(30):
        probe = sh(["openssl", "s_client", "-tls1_2", "-connect", f"127.0.0.1:{port}"], input="", timeout=30)
        if probe.returncode == 0:
            break
        time.sleep(0.5)
    if resume_from:
        out = run_resume(port, protocol, resume_from, servername, request, first_request)
        out["log"] = stop_server(cid)
        return out
    p = sh(
        [
            "openssl",
            "s_client",
            f"-{protocol}",
            "-cipher",
            "DEFAULT:@SECLEVEL=0",
            "-connect",
            f"127.0.0.1:{port}",
            "-servername",
            servername or "a",
        ]
        + (["-alpn", alpn] if alpn else []),
        input="",
        timeout=30,
    )
    log = stop_server(cid)
    out = p.stdout + p.stderr
    proto = ""
    for line in out.splitlines():
        s = line.strip()
        if s.startswith("Protocol") and ":" in s:
            proto = s.split(":", 1)[1].strip()
    ok = p.returncode == 0 and proto not in ("", "NONE") and "Cipher is (NONE)" not in out
    return {"result": "ok" if ok else "fail", "protocol": proto, "exit": p.returncode, "output": tls_outcome(out), "log": log}


def image_openssl(image):
    p = sh(["docker", "run", "--rm", image, "nginx", "-V"], timeout=120)
    return [l.strip() for l in p.stderr.splitlines() if "OpenSSL" in l]


def main():
    test_file, tag = sys.argv[1], sys.argv[2]
    with open(test_file, "rb") as f:
        t = tomllib.load(f)
    image = f"nginx:{tag}"
    ran = datetime.datetime.now(datetime.UTC).date().isoformat()
    out = {"id": t["id"], "kind": t["kind"], "tag": tag, "ran": ran}
    if sh(["docker", "pull", "-q", image], timeout=600).returncode != 0:
        out["missing"] = True
        print(json.dumps(out))
        return
    if t["kind"] == "tls":
        out["openssl"] = image_openssl(image)
    cases = {}
    for name, case in t["cases"].items():
        mounts = write_case(case["config"], case.get("files", t.get("files")), case.get("certs", t.get("certs", ())))
        if t["kind"] == "start":
            cases[name] = run_start(image, mounts)
        elif t["kind"] == "resp" and case.get("lines", t.get("lines")):
            cases[name] = run_mail(image, mounts, case.get("lines", t.get("lines")), t.get("port", 143))
        elif t["kind"] == "resp":
            h2 = case.get("h2_headers", t.get("h2_headers"))
            pings = t.get("h2_pings")
            request = (
                b""
                if pings
                else h2_request(h2, case.get("h2_frames", t.get("h2_frames", [])), case.get("h2_body", t.get("h2_body")))
                if h2
                else case.get("request", t["request"])
            )
            cases[name] = run_resp(
                image,
                mounts,
                expand(request),
                case.get("backend", t.get("backend")),
                case.get("repeat", t.get("repeat", 1)),
                case.get("then", t.get("then")),
                case.get("h2_names", t.get("h2_names", ())),
                {"fastcgi": FASTCGI_BACKEND, "http-keepalive": KEEPALIVE_BACKEND}.get(t.get("backend_protocol"), BACKEND),
                case.get("last_response", t.get("last_response", False)),
                "proxy_pass" not in case["config"],
                t.get("port", 80),
                pings,
            )
        elif t["kind"] == "tls":
            cases[name] = run_tls(
                image,
                mounts,
                case.get("protocol", t["protocol"]),
                t.get("resume_from"),
                case.get("servername", t.get("servername")),
                t.get("request"),
                t.get("first_request"),
                case.get("alpn", t.get("alpn")),
            )
    out["cases"] = cases
    print(json.dumps(out))


if __name__ == "__main__":
    main()
