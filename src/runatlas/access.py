"""Bound the HTTP server's work before parsing bodies or opening experiment databases."""
from collections import Counter, OrderedDict
from dataclasses import dataclass
from ipaddress import ip_address, ip_network
import logging
import os
from pathlib import Path
import socket
import threading
import time

OPTIONS = ("RUNATLAS_BLOCKED_IPS", "RUNATLAS_TRUSTED_PROXIES", "RUNATLAS_RATE_LIMIT",
           "RUNATLAS_MAX_CONNECTIONS", "RUNATLAS_MAX_UPLOAD_MB")


def settings():
    return {k: os.environ[k] for k in OPTIONS if os.getenv(k)}


def configure(args):
    for option, value in zip(OPTIONS, (args.block_ip, args.trusted_proxy, args.rate_limit, args.max_connections)):
        if isinstance(value, list):
            value = ",".join(filter(None, [os.getenv(option), *value]))
        if value is not None:
            os.environ[option] = str(value)
    # Validate before detaching so the caller can see configuration errors.
    rules()


def networks(raw):
    result = set()
    for value in raw.replace(",", " ").split():
        if "%" in value:
            raise ValueError("Use IP addresses without zone identifiers")
        item = ip_network(value, strict=True)
        if item.version == 6 and item.network_address.ipv4_mapped and item.prefixlen >= 96:
            item = ip_network((item.network_address.ipv4_mapped, item.prefixlen - 96))
        result.add(item)
        if len(result) > 1024:
            raise ValueError("At most 1024 IP addresses or subnets are supported per list")
    return result


def rules():
    denied = networks(os.getenv("RUNATLAS_BLOCKED_IPS", ""))
    trusted = networks(os.getenv("RUNATLAS_TRUSTED_PROXIES", ""))
    rate = int(os.getenv("RUNATLAS_RATE_LIMIT", "60"))
    maximum = int(os.getenv("RUNATLAS_MAX_CONNECTIONS", "128"))
    if not (1 <= rate <= 10000 and 1 <= maximum <= 1024):
        raise ValueError("Use 1–10000 requests per second and 1–1024 simultaneous connections")
    if any(net.prefixlen == 0 for net in trusted):
        raise ValueError("A trusted proxy must be a specific address or subnet")
    return denied, trusted, rate, maximum


def block_file(root):
    return Path(root) / ".accounts" / "blocked-ips.txt"


def read_blocks(path):
    try:
        with path.open(encoding="utf-8") as f:
            text = f.read(65537)
    except FileNotFoundError:
        return set()
    if len(text) > 65536:
        raise ValueError("IP block file is too large")
    return networks(text)


def address(text):
    ip = ip_address(text)
    return getattr(ip, "ipv4_mapped", None) or ip


def matches(ip, ranges):
    return any(ip in subnet for subnet in ranges)


def client_ip(peer, headers, trusted):
    # Only a known immediate peer can attest to the next hop. Stop at the
    # first untrusted address, ignoring any prefix supplied by the client.
    if not matches(peer, trusted):
        return peer
    values = headers.get_all("X-Forwarded-For", [])
    if not values:
        return peer
    chain = ",".join(values)
    if len(chain) > 2048 or chain.count(",") >= 32:
        raise ValueError("Forwarding chain too long")
    current = peer
    for hop in reversed(chain.split(",")):
        if not matches(current, trusted):
            break
        if "%" in hop:
            raise ValueError("Invalid forwarded address")
        current = address(hop.strip())
    return current


@dataclass
class Budget:
    updated: float
    tokens: float
    failures: int = 0
    window: float = 0
    until: float = 0


class Guard:
    """One instance per listener. Defaults allow bursts from a dashboard loading charts."""

    def __init__(self, root):
        self.fixed, self.trusted, self.rate, self.maximum = rules()
        self.path = block_file(root)
        self.blocked = read_blocks(self.path) | self.fixed
        self.reload_at = 0
        self.invalid = False
        self.lock = threading.Lock()
        self.clients = OrderedDict()
        self.total_rate = max(600, self.rate)
        self.total = Budget(time.monotonic(), self.total_rate * 2)
        self.connections = {}
        self.active = Counter()
        self.logins = threading.BoundedSemaphore(4)
        self.uploads = threading.BoundedSemaphore(4)
        self.streams = threading.BoundedSemaphore(max(1, self.maximum // 2))

    def _global_limit(self, now):
        """Bound connection churn even when requests come from different IPs."""
        total = self.total
        total.tokens = min(2 * self.total_rate,
                           total.tokens + max(0, now - total.updated) * self.total_rate)
        total.updated = now
        if total.tokens < 1:
            return True
        total.tokens -= 1
        return False

    def _reload(self, now):
        if now < self.reload_at:
            return
        self.reload_at = now + 1
        try:
            self.blocked = read_blocks(self.path) | self.fixed
            self.invalid = False
        except (OSError, ValueError):
            if not self.invalid:
                logging.warning("Invalid IP block file, keeping last valid rules at %s", self.path)
            self.invalid = True

    def _admit(self, ip, now):
        budget = self.clients.get(ip)
        if budget is None:
            if len(self.clients) >= 8192:
                self.clients.popitem(last=False)
            budget = self.clients[ip] = Budget(now, 3 * self.rate)
        self.clients.move_to_end(ip)
        if now < budget.until:
            return 429
        budget.tokens = min(3 * self.rate, budget.tokens + self.rate * max(0, now - budget.updated))
        budget.updated = now
        if budget.tokens < 1 or self.active[ip] >= min(32, self.maximum):
            return 429
        budget.tokens -= 1
        self.active[ip] += 1
        return 0

    def accept(self, sock, peer):
        """Check direct clients before ThreadingHTTPServer creates a thread."""
        with self.lock:
            now = time.monotonic()
            self._reload(now)
            if len(self.connections) >= self.maximum:
                return 503
            if matches(peer, self.blocked):
                return 403
            if self._global_limit(now):
                return 503
            if matches(peer, self.trusted):
                # Shared proxies are charged per client after headers arrive.
                peer = None
            else:
                status = self._admit(peer, now)
                if status:
                    return status
            self.connections[sock] = (peer, now + 10)
        return 0

    def headers(self, sock, ip):
        with self.lock:
            previous, _ = self.connections[sock]
            if previous is None:
                if matches(ip, self.blocked):
                    return 403
                status = self._admit(ip, time.monotonic())
                if status:
                    return status
            self.connections[sock] = (ip, time.monotonic() + 30)
        return 0

    def deadline(self, sock, seconds):
        with self.lock:
            ip, _ = self.connections[sock]
            self.connections[sock] = (ip, time.monotonic() + seconds if seconds else None)

    def expire(self):
        now = time.monotonic()
        with self.lock:
            expired = [s for s, (_, t) in self.connections.items() if t is not None and now >= t]
        for sock in expired:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def release(self, sock):
        with self.lock:
            ip, _ = self.connections.pop(sock)
            if ip is not None:
                self.active[ip] -= 1
                if not self.active[ip]:
                    del self.active[ip]

    def failure(self, ip):
        # A shared local uploader or proxy must not lock out all local experiments.
        # Username throttling, per-IP rate and concurrency limits still apply.
        if ip.is_loopback or matches(ip, self.trusted):
            return
        with self.lock:
            item = self.clients.get(ip)
            if item is None:
                return
            now = time.monotonic()
            if now >= item.window:
                item.failures, item.window = 0, now + 60
            item.failures += 1
            if item.failures == 20:
                item.until = now + 300
                logging.warning("Temporarily blocking %s for repeated authentication failures", ip)
