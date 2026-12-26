#!/usr/bin/env python3
# kidsapp-server: serves per-subject word lists, images, audio and app update.
import hashlib
import http.server
import json
import mimetypes
import os
import socketserver
import sys
import threading
import time
import urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
STATE_FILE = os.path.join(ROOT, ".websync_state.json")
HISTORY_LIMIT = 30
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

SUBJECTS = [
    ("english", "英语"),
    ("pinyin", "拼音"),
    ("chinese", "语文"),
    ("math", "数学"),
]

# Extensions that make up the offline web mirror. apk / update.json are excluded.
WEB_EXTS = (".html", ".css", ".js", ".json", ".png", ".jpg", ".jpeg",
            ".gif", ".svg", ".webp", ".m4a", ".mp3", ".wav")

# All static resources are held in memory. macOS may revoke a long-running
# background process' permission to read ~/Desktop (TCC) even though it can
# still stat the files; serving from this snapshot keeps every URL alive.
STATIC_CACHE = {}          # rel path -> {"body", "size", "mtime", "type"}
CACHE_LOCK = threading.Lock()

SYNC_LOCK = threading.RLock()
SYNC_STATE = None          # {"history": {version: {"files": {...}, "ts": int}},
                           #  "clients": {ip: {"baseline": str|None, "pending": ...}}}


def _content_type(rel):
    ctype = mimetypes.guess_type(rel)[0] or "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/javascript",
                                              "application/json",
                                              "application/xml"):
        ctype += "; charset=utf-8"
    return ctype


def _iter_data_files():
    for dirpath, dirnames, filenames in os.walk(DATA):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        for name in filenames:
            if name.startswith("."):
                continue
            full = os.path.join(dirpath, name)
            yield os.path.relpath(full, DATA).replace(os.sep, "/"), full


def _read_entry(rel, full):
    """Build a cache entry; return None when the file cannot be read."""
    try:
        st = os.stat(full)
        with open(full, "rb") as f:
            body = f.read()
    except OSError:
        return None
    return {"body": body, "size": st.st_size, "mtime": int(st.st_mtime),
            "type": _content_type(rel)}


def refresh_cache():
    """Merge on-disk changes into the snapshot; never drop entries on read errors."""
    seen = set()
    for rel, full in _iter_data_files():
        seen.add(rel)
        with CACHE_LOCK:
            old = STATIC_CACHE.get(rel)
        if old:
            try:
                st = os.stat(full)
                if int(st.st_mtime) == old["mtime"] and st.st_size == old["size"]:
                    continue
            except OSError:
                continue
        entry = _read_entry(rel, full)
        if entry is None:
            continue  # permission revoked -> keep the previously cached copy
        with CACHE_LOCK:
            STATIC_CACHE[rel] = entry
    with CACHE_LOCK:
        for rel in set(STATIC_CACHE) - seen:
            # Only remove when the file is really gone (stat fails with ENOENT).
            if not os.path.exists(os.path.join(DATA, *rel.split("/"))):
                del STATIC_CACHE[rel]
    with CACHE_LOCK:
        return len(STATIC_CACHE)


def cached_entry(rel):
    with CACHE_LOCK:
        return STATIC_CACHE.get(rel)


def web_snapshot():
    """Return (version, files list, {path: [size, mtime]}) for all web resources."""
    refresh_cache()
    with CACHE_LOCK:
        snapshot = dict(STATIC_CACHE)
    files = []
    for rel, e in snapshot.items():
        name = rel.rsplit("/", 1)[-1]
        if name == "update.json" or name.endswith(".apk"):
            continue
        if not name.lower().endswith(WEB_EXTS):
            continue
        files.append({"path": rel, "size": e["size"], "mtime": e["mtime"]})
    files.sort(key=lambda f: f["path"])
    seed = "|".join("%s:%d:%d" % (f["path"], f["size"], f["mtime"]) for f in files)
    version = hashlib.md5(seed.encode("utf-8")).hexdigest()
    meta = {f["path"]: [f["size"], f["mtime"]] for f in files}
    return version, files, meta


def _load_state_locked():
    global SYNC_STATE
    if SYNC_STATE is None:
        data = {}
        try:
            with open(STATE_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, ValueError):
            pass
        data.setdefault("history", {})
        data.setdefault("clients", {})
        SYNC_STATE = data
    return SYNC_STATE


def _save_state_locked():
    if SYNC_STATE is None:
        return
    tmp = STATE_FILE + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(SYNC_STATE, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, STATE_FILE)
    except OSError:
        pass


def _record_snapshot(version, meta):
    now = int(time.time())
    with SYNC_LOCK:
        st = _load_state_locked()
        hist = st["history"]
        if version not in hist:
            hist[version] = {"files": meta, "ts": now}
        else:
            hist[version]["ts"] = now
        keep = {version}
        clients = st["clients"]
        for rec in clients.values():
            if rec.get("baseline"):
                keep.add(rec["baseline"])
            pend = rec.get("pending")
            if pend and pend.get("target"):
                keep.add(pend["target"])
        allowed = HISTORY_LIMIT + len(keep)
        items = sorted(hist.items(), key=lambda kv: kv[1].get("ts", 0), reverse=True)
        for ver, _ in items:
            if len(keep) >= allowed:
                break
            keep.add(ver)
        for ver in list(hist):
            if ver not in keep:
                del hist[ver]
        _save_state_locked()


def _diff_against(hist, since, meta):
    old = hist.get(since)
    if not old:
        return None
    old_files = old.get("files", {})
    changed = []
    for path, val in meta.items():
        prev = old_files.get(path)
        if prev is None or prev[0] != val[0] or prev[1] != val[1]:
            changed.append(path)
    removed = sorted(p for p in old_files if p not in meta)
    return changed, removed


def _files_payload(meta, paths):
    return [{"path": p, "size": meta[p][0], "mtime": meta[p][1]}
            for p in sorted(paths)]


def _normalize_ip(ip):
    ip = str(ip or "")
    if ip.startswith("::ffff:"):
        ip = ip[7:]
    return ip


def _manifest_for_since(version, files, meta, since):
    with SYNC_LOCK:
        hist = _load_state_locked()["history"]
        diff = _diff_against(hist, since, meta)
    if diff is None:
        return {"version": version, "count": len(files), "files": files,
                "removed": [], "full": True}
    changed, removed = diff
    payload = _files_payload(meta, changed)
    return {"version": version, "count": len(payload), "files": payload,
            "removed": removed, "full": False}


def _manifest_for_legacy(ip, version, files, meta):
    """Serve delta files to clients that don't send ?since.

    The client only stores its synced version, so the server keeps a baseline
    per IP and commits it once every changed file has been downloaded.
    """
    ip = _normalize_ip(ip)
    now = int(time.time())
    with SYNC_LOCK:
        st = _load_state_locked()
        clients = st["clients"]
        rec = clients.get(ip)
        if rec is None:
            rec = {"baseline": None, "pending": None}
            clients[ip] = rec
        baseline = rec.get("baseline")
        pending = rec.get("pending")
        if baseline == version and not pending:
            return {"version": version, "count": 0, "files": [],
                    "removed": [], "full": False}
        hist = st["history"]
        diff = _diff_against(hist, baseline, meta) if baseline else None
        if diff is None:
            changed_paths = sorted(meta)
            removed = []
            full = True
        else:
            changed_paths, removed = diff
            full = False
        payload = _files_payload(meta, changed_paths)
        if pending and pending.get("target") == version:
            # 同一目标版本的重试：只补发还没下载到的文件。
            need = set(pending.get("need") or [])
            if not need:
                rec["baseline"] = version
                rec["pending"] = None
            else:
                pending["ts"] = now
                payload = [f for f in payload if f["path"] in need]
        elif not payload:
            # 没有需要下载的文件（含「只删除了文件」的情况）：直接推进基线。
            rec["baseline"] = version
            rec["pending"] = None
        else:
            # 首次同步 / 版本已变化：以当前基线重新计算，并记录新的待下载目标。
            rec["pending"] = {"target": version,
                              "need": list(changed_paths), "ts": now}
        _save_state_locked()
    return {"version": version, "count": len(payload), "files": payload,
            "removed": removed, "full": full}


def note_download(ip, rel):
    """Advance legacy per-IP sync state when a changed file is fetched."""
    ip = _normalize_ip(ip)
    with SYNC_LOCK:
        st = _load_state_locked()
        rec = st["clients"].get(ip)
        if not rec:
            return
        pending = rec.get("pending")
        if not pending:
            return
        need = pending.get("need") or []
        if rel not in need:
            return
        need.remove(rel)
        pending["need"] = need
        if not need:
            rec["baseline"] = pending.get("target")
            rec["pending"] = None
        # 每下载一个文件就落盘：服务重启后不会丢掉已完成的进度。
        _save_state_locked()


def web_manifest(since=None, client_ip=None):
    """Describe web resources; delta when since is known or via legacy state."""
    version, files, meta = web_snapshot()
    _record_snapshot(version, meta)
    if since is not None:
        return _manifest_for_since(version, files, meta, since)
    if client_ip is not None:
        return _manifest_for_legacy(client_ip, version, files, meta)
    return {"version": version, "count": len(files), "files": files,
            "removed": [], "full": True}


def subject_version(sid):
    e = cached_entry(sid + "/words.json")
    if not e:
        return ""
    try:
        return json.loads(e["body"].decode("utf-8")).get("version", "")
    except Exception:
        return ""


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DATA, **kwargs)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        if path in ("/api/subjects", "/api/subjects/"):
            self._send_subjects()
        elif path in ("/api/webmanifest", "/api/webmanifest/"):
            since = query.get("since", [None])[0]
            manifest = web_manifest(since=since, client_ip=self.client_address[0])
            self._send_json(200, json.dumps(manifest, ensure_ascii=False).encode("utf-8"))
        elif path in ("/api/words", "/api/words/"):
            self._send_words(query.get("subject", ["english"])[0])
        elif path in ("/api/health", "/api/health/"):
            self._send_text(200, "ok")
        elif path in ("/api/reload", "/api/reload/"):
            refresh_cache()
            # 不带 client_ip：reload 只负责刷新缓存并返回全量清单，
            # 不能把调用方的同步基线/待下载状态推进掉。
            self._send_json(200, json.dumps(web_manifest(), ensure_ascii=False).encode("utf-8"))
        else:
            self._serve_static(path, head_only=False)

    def do_HEAD(self):
        self._serve_static(urllib.parse.urlparse(self.path).path, head_only=True)

    def _serve_static(self, path, head_only=False):
        rel = urllib.parse.unquote(path).lstrip("/")
        if rel.startswith("images/") or rel.startswith("audio/"):
            rel = "english/" + rel
        rel = os.path.normpath(rel).replace(os.sep, "/") if rel else ""
        if not rel or rel in (".", "..") or rel.startswith("../") or rel.startswith("/"):
            self._send_text(404, "not found")
            return
        entry = cached_entry(rel)
        if entry is None:
            entry = _read_entry(rel, os.path.join(DATA, *rel.split("/")))
            if entry is not None:
                with CACHE_LOCK:
                    STATIC_CACHE[rel] = entry
        if entry is None:
            self.send_error(404, "File not found")
            return
        self.send_response(200)
        self.send_header("Content-Type", entry["type"])
        self.send_header("Content-Length", str(entry["size"]))
        self.send_header("Accept-Ranges", "none")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if not head_only:
            try:
                self.wfile.write(entry["body"])
            except (BrokenPipeError, ConnectionResetError):
                return
            note_download(self.client_address[0], rel)

    def _send_subjects(self):
        out = []
        for sid, name in SUBJECTS:
            out.append({"id": sid, "name": name, "version": subject_version(sid)})
        self._send_json(200, json.dumps(out, ensure_ascii=False).encode("utf-8"))

    def _send_words(self, sid):
        if sid not in [s[0] for s in SUBJECTS]:
            self._send_text(400, "unknown subject: %s" % sid)
            return
        e = cached_entry(sid + "/words.json")
        if e is None:
            e = _read_entry(sid + "/words.json", os.path.join(DATA, sid, "words.json"))
        if e is None:
            self._send_text(500, "words.json missing")
            return
        self._send_json(200, e["body"])

    def _send_json(self, code, body):
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, code, text):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def end_headers(self):
        p = self.path.split("?", 1)[0].lower()
        if p.endswith(".html") or p.endswith(".css") or p.endswith(".js"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    os.makedirs(DATA, exist_ok=True)
    n = refresh_cache()
    print("kidsapp-server listening on 0.0.0.0:%d (data=%s, cached=%d files)"
          % (PORT, DATA, n), flush=True)
    with Server(("0.0.0.0", PORT), Handler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
