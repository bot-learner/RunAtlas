"""Local accounts. Projects and SDK credentials always belong to one identity."""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing, contextmanager
from http.cookies import CookieError, SimpleCookie

from .storage import Store

SESSION_SECONDS = 24 * 3600
ROUNDS = 600_000
KEY_PREFIX = "ra1_"
USERNAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,47}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    salt BLOB NOT NULL, password BLOB NOT NULL, disabled INTEGER NOT NULL DEFAULT 0,
    key_hash BLOB UNIQUE
);
CREATE TABLE IF NOT EXISTS sessions (
    digest BLOB PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
"""


class AccountError(Exception):
    def __init__(self, status, code):
        self.status = status
        super().__init__(code)


def digest(value):
    return hashlib.sha256(value.encode()).digest()


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ROUNDS)


def new_password(password):
    if not isinstance(password, str) or not 10 <= len(password) <= 256 or not password.strip():
        raise AccountError(400, "passwordRule")
    salt = secrets.token_bytes(16)
    return salt, password_hash(password, salt)


def setup_code(root):
    """Only a local operator may issue a bootstrap code. Never expose it over HTTP."""
    directory = root / ".accounts"
    directory.mkdir(mode=0o700, exist_ok=True)
    with closing(sqlite3.connect(directory / "accounts.sqlite3")) as db, db:
        db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM users").fetchone():
            raise ValueError("RunAtlas accounts are already enabled")
        code = directory / "setup-code"
        if not code.exists():
            with os.fdopen(os.open(code, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
                out.write(secrets.token_urlsafe(24))
        return code.read_text()


def recover_admin(root, password):
    """Local recovery requires filesystem access. Existing browser and SDK logins expire."""
    path = root / ".accounts" / "accounts.sqlite3"
    if not path.is_file():
        raise ValueError("No account database found")
    try:
        credentials = new_password(password)
    except AccountError as exc:
        raise ValueError("Use a password of 10–256 characters") from exc
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        owner = db.execute("SELECT username FROM users WHERE id='owner'").fetchone()
        if not owner:
            raise ValueError("RunAtlas accounts have not been enabled")
        db.execute("UPDATE users SET salt=?,password=?,key_hash=NULL WHERE id='owner'", credentials)
        db.execute("DELETE FROM sessions WHERE user_id='owner'")
        return owner[0]


def public_user(row):
    return {"id": row["id"], "username": row["username"],
            "role": "admin" if row["id"] == "owner" else "member",
            "disabled": bool(row["disabled"]), "has_key": row["key_hash"] is not None}


class Accounts:
    def __init__(self, store, token):
        if token.startswith(KEY_PREFIX):
            raise ValueError("A personal SDK key cannot be the server's RUNATLAS_TOKEN")
        self.root = store.root / ".accounts"
        self.root.mkdir(mode=0o700, exist_ok=True)
        self.db = self.root / "accounts.sqlite3"
        self.token = token
        self.stores = {"owner": store}
        self.lock = threading.Lock()
        self.attempts = {}
        with self.connection() as db:
            db.executescript(SCHEMA)
        # Separate cookies when several dashboards are forwarded to localhost.
        self.cookie = "ra_" + hashlib.sha256((str(self.db) + str(self.db.stat().st_ino)).encode()).hexdigest()[:16]

    @contextmanager
    def connection(self, write=False):
        with closing(sqlite3.connect(self.db, timeout=10)) as db, db:
            db.row_factory = sqlite3.Row
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db

    def store_for(self, uid):
        # Only server-generated IDs from the accounts DB may select a directory.
        with self.lock:
            if uid not in self.stores:
                self.stores[uid] = Store(self.root / "users" / uid)
            return self.stores[uid]

    def member_stores(self):
        with self.connection() as db:
            members = db.execute("SELECT id FROM users WHERE id != 'owner'").fetchall()
        for row in members:
            yield self.store_for(row["id"])

    def identify(self, headers):
        """Return the login mode, identity and credential type. Never fall back on a bad key."""
        auth = headers.get("Authorization", "")
        token = self.token
        service = token and hmac.compare_digest(auth.encode(), ("Bearer " + token).encode())
        with self.connection() as db:
            enabled = bool(db.execute("SELECT 1 FROM users LIMIT 1").fetchone())
            if not enabled:
                allowed = service or (not self.token and not auth)
                return False, {"id": "owner"} if allowed else None, "legacy"
            if service:
                return True, {"id": "owner"}, "sdk"
            if auth:
                key = auth.removeprefix("Bearer ")
                user = None
                if auth.startswith("Bearer " + KEY_PREFIX):
                    user = db.execute("SELECT * FROM users WHERE key_hash=? AND disabled=0",
                                      (digest(key),)).fetchone()
                return True, user, "sdk"
            cookies = SimpleCookie()
            try:
                cookies.load(headers.get("Cookie", ""))
            except CookieError:
                return True, None, None
            if self.cookie not in cookies:
                return True, None, None
            session = digest(cookies[self.cookie].value)
            row = db.execute("""SELECT u.* FROM users u JOIN sessions s ON u.id=s.user_id
                                WHERE digest=? AND expires>? AND disabled=0""",
                             (session, time.time())).fetchone()
            return True, row, session

    def check_rate(self, name):
        # Bound attempts even for unknown usernames, without penalizing other users on localhost.
        now = time.monotonic()
        with self.lock:
            if len(self.attempts) > 1024:
                self.attempts = {k:v for k,v in self.attempts.items() if v[1] > now}
                if len(self.attempts) > 1024:
                    raise AccountError(429, "loginLimit")
            count, until = self.attempts.get(name, (0, now + 60))
            if until <= now:
                count, until = 0, now + 60
            if count >= 10:
                raise AccountError(429, "loginLimit")
            self.attempts[name] = count + 1, until

    def session(self, db, uid):
        secret = secrets.token_urlsafe(32)
        now = int(time.time())
        db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
        db.execute("INSERT INTO sessions VALUES(?,?,?)", (digest(secret), uid, now + SESSION_SECONDS))
        return secret

    def login(self, data):
        name, password = data.get("username"), data.get("password")
        if not isinstance(name, str) or not USERNAME.fullmatch(name) or not isinstance(password, str) or len(password) > 256:
            raise AccountError(401, "loginFailed")
        self.check_rate(name.lower())
        with self.connection() as db:
            row = db.execute("SELECT * FROM users WHERE username=?", (name,)).fetchone()
        value = password_hash(password, row["salt"] if row else bytes(16))
        if not row or not hmac.compare_digest(value, row["password"]) or row["disabled"]:
            raise AccountError(401, "loginFailed")
        with self.connection(write=True) as db:
            if not db.execute("SELECT 1 FROM users WHERE id=? AND password=? AND disabled=0",
                              (row["id"], value)).fetchone():
                raise AccountError(401, "loginFailed")
            secret = self.session(db, row["id"])
        with self.lock:
            self.attempts.pop(name.lower(), None)
        return secret

    def create(self, db, data, owner=False):
        name = data.get("username")
        if not isinstance(name, str) or not USERNAME.fullmatch(name):
            raise AccountError(400, "usernameRule")
        code = self.root / "setup-code"
        if owner:
            if db.execute("SELECT 1 FROM users").fetchone():
                raise AccountError(409, "alreadyEnabled")
            supplied = data.get("code")
            if (not isinstance(supplied, str) or not supplied or not code.is_file()
                    or not hmac.compare_digest(digest(supplied), digest(code.read_text()))):
                raise AccountError(403, "badSetupCode")
        uid = "owner" if owner else secrets.token_hex(16)
        try:
            db.execute("INSERT INTO users(id,username,salt,password) VALUES (?,?,?,?)",
                       (uid, name, *new_password(data.get("password"))))
        except sqlite3.IntegrityError:
            raise AccountError(409, "nameTaken") from None
        return uid

    def setup(self, data):
        with self.connection(write=True) as db:
            uid = self.create(db, data, owner=True)
            session = self.session(db, uid)
        (self.root / "setup-code").unlink(missing_ok=True)
        return session

    def manage(self, method, parts, user, session, data):
        """Account operations require a live browser session even when using the service key."""
        if not isinstance(session, bytes):
            raise AccountError(403, "browserOnly")
        uid = user["id"]
        if parts == ["password"]:
            self.check_rate(user["username"].lower())
            old = data.get("current")
            if (not isinstance(old, str) or len(old) > 256 or
                    not hmac.compare_digest(password_hash(old, user["salt"]), user["password"])):
                raise AccountError(403, "wrongPassword")
        with self.connection(write=method != "GET") as db:
            if not db.execute("SELECT 1 FROM sessions WHERE digest=? AND expires>?",
                              (session, time.time())).fetchone():
                raise AccountError(401, "auth")
            if method == "POST" and parts == ["logout"]:
                db.execute("DELETE FROM sessions WHERE digest=?", (session,))
                return {"ok": True}, ""
            if method == "POST" and parts == ["password"]:
                db.execute("UPDATE users SET salt=?,password=? WHERE id=?",
                           (*new_password(data.get("password")), uid))
                db.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
                return {"ok": True}, self.session(db, uid)
            if method == "POST" and parts == ["key"]:
                if data.get("action") not in ("rotate", "revoke"):
                    raise AccountError(400, "invalidAction")
                key = KEY_PREFIX + secrets.token_urlsafe(32) if data["action"] == "rotate" else None
                db.execute("UPDATE users SET key_hash=? WHERE id=?", (digest(key) if key else None, uid))
                return {"key": key}, None
            if uid != "owner":
                raise AccountError(403, "adminOnly")
            if method == "GET" and parts == ["users"]:
                return [public_user(row) for row in db.execute("SELECT * FROM users ORDER BY rowid")], None
            if method == "POST" and parts == ["users"]:
                return {"id": self.create(db, data)}, None
            if method == "PATCH" and len(parts) == 2 and parts[0] == "users":
                target = parts[1]
                if target == uid:
                    raise AccountError(403, "adminOnly")
                if not db.execute("SELECT 1 FROM users WHERE id=?", (target,)).fetchone():
                    raise AccountError(404, "unknownAccount")
                if set(data) == {"disabled"} and type(data["disabled"]) is bool:
                    db.execute("UPDATE users SET disabled=? WHERE id=?", (data["disabled"], target))
                elif set(data) == {"password"}:
                    db.execute("UPDATE users SET salt=?,password=? WHERE id=?",
                               (*new_password(data["password"]), target))
                else:
                    raise AccountError(400, "invalidAction")
                db.execute("DELETE FROM sessions WHERE user_id=?", (target,))
                db.execute("UPDATE users SET key_hash=NULL WHERE id=?", (target,))
                return {"ok": True}, None
            raise AccountError(404, "Unknown route")
