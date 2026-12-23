"""HTTP and SDK tests for private RunAtlas accounts. Uses only disposable storage."""
import json
import os
import tempfile
import threading
import unittest
from http.cookiejar import CookieJar
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, HTTPCookieProcessor, Request

import runatlas
from runatlas.accounts import recover_admin, setup_code
from runatlas.server import make_server
from runatlas.storage import Store

ADMIN = {"username": "Alice", "password": "temporary-test-password"}
MEMBER = {"username": "Bob", "password": "temporary-second-password"}
RUN = "/projects/demo/runs/same"


class Browser:
    def __init__(self, url):
        self.url = url
        self.cookies = CookieJar()
        self.opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(self.cookies))

    def call(self, path, data=None, method=None, status=200, **headers):
        request = Request(self.url + "/api" + path, None if data is None else json.dumps(data).encode(),
                          {"Content-Type": "application/json", **headers}, method=method)
        try:
            response = self.opener.open(request, timeout=5)
        except HTTPError as exc:
            response = exc
        with response:
            value = response.read()
            if response.status != status:
                raise AssertionError(f"{path} expected {status}, got {response.status}")
            if response.headers.get_content_type() == "application/json":
                return json.loads(value)
            return value


class TestAccounts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        env = patch.dict(os.environ, RUNATLAS_CACHE_DIR=str(self.base / "cache"))
        env.start()
        self.addCleanup(env.stop)
        self.store = Store(self.base / "data", {"demo": self.base / "external"})
        self.store.start("demo", {"id":"same", "name":"Private owner experiment"})
        self.start()

    def start(self, token=""):
        self.server = make_server("127.0.0.1", 0, self.store, token)
        thread = threading.Thread(target=self.server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        self.owner, self.member = Browser(self.url), Browser(self.url)

    def enroll(self):
        self.owner.call("/auth/setup", {**ADMIN, "code":setup_code(self.store.root)}, status=201)
        self.uid = self.owner.call("/auth/users", MEMBER)["id"]
        self.member.call("/auth/login", MEMBER)

    def test_transition_preserves_data_and_requires_local_proof(self):
        self.assertFalse(self.owner.call("/auth/me")["enabled"])
        self.assertEqual(self.owner.call(RUN)["name"], "Private owner experiment")
        self.owner.call("/auth/setup", ADMIN, status=403)
        code = setup_code(self.store.root)
        self.assertEqual(setup_code(self.store.root), code)
        self.owner.call("/auth/setup", {**ADMIN,"code":code},status=403,Origin="http://other.test")
        self.owner.call("/auth/setup", {**ADMIN,"code":code,"password":"short"},status=400)
        self.enroll()
        self.assertFalse((self.store.root / ".accounts/setup-code").exists())
        with self.assertRaises(ValueError):
            setup_code(self.store.root)
        self.member.call("/auth/setup", {**ADMIN,"code":code},status=409)
        self.assertEqual(self.owner.call("/auth/me")["user"]["role"], "admin")
        self.assertEqual(self.owner.call(RUN)["name"], "Private owner experiment")
        self.assertEqual(self.owner.call("/projects")[0]["id"], "demo")
        self.assertIn("HttpOnly",next(iter(self.owner.cookies))._rest)
        other = Browser(self.url)
        other.call("/projects",status=401)
        other.call("/auth/users",MEMBER,status=401)
        other.call("/auth/login",{**ADMIN,"password":"incorrect"},status=401)
        self.owner.call("/auth/users",{**ADMIN,"username":"alice"},status=409)
        self.owner.call("/auth/users/owner",{"disabled":True},method="PATCH",status=403)
        self.member.call("/auth/users",status=403)
        self.member.call("/auth/users",ADMIN,status=403)
        self.member.call("/projects", status=401, **{"X-RunAtlas-User":"owner"})
        self.member.call("/auth/logout",{})
        self.member.call("/projects",status=401)
        # Restart with the same mounted volume. No return to anonymous mode.
        self.start()
        self.owner.call("/projects",status=401)
        self.owner.call("/auth/login",ADMIN)
        self.assertEqual(len(self.owner.call("/auth/users")),2)

    def test_isolated_stores_notifications_files_and_exports(self):
        self.enroll()
        self.assertEqual(self.member.call("/projects"), [])
        for name in ["", "/logs", "/gpu", "/files", "/output.log", "/metrics.csv",
                     "/records", "/summary.json", "/config.json"]:
            self.member.call(RUN+name, status=404)
        self.member.call(RUN+"/series", {"exclude":[]}, status=404)
        self.member.call("/projects/demo/export", {"runs":["same"]},status=404)
        self.member.call("/projects/demo/trash", {"runs":["same"]},status=404)
        cursor = self.server.activity
        self.member.call("/projects/demo/runs",{"id":"same","name":"Second run"},status=201)
        self.assertFalse(self.server.wait_for_activity(cursor,None,timeout=0))
        self.member.call(RUN+"/log",{"metrics":{"score":12}})
        self.assertEqual(self.owner.call(RUN)["series"],{})
        self.assertEqual(self.member.call(RUN)["series"],{"score":[[0,12]]})
        self.assertNotIn(b"Private owner", self.member.call("/projects/demo/export", {"runs":["same"]}))
        key = self.owner.call("/auth/key",{"action":"rotate"})["key"]
        secret = self.base / "private.txt"
        secret.write_text("only for Alice")
        file = runatlas.Client(self.url,key).upload("demo","same",secret)
        url = RUN + "/files/" + file["id"]
        self.assertEqual(self.owner.call(url),b"only for Alice")
        self.member.call(url,status=404)
        self.member.call("/projects/demo/trash",{"runs":["same"]})
        self.assertEqual(len(self.owner.call("/projects/demo/runs")),1)
        self.assertEqual(self.owner.call("/projects/demo/trash")["runs"],[])
        self.assertEqual(len(self.member.call("/projects/demo/trash")["runs"]),1)

    def test_revocation_and_password_reset(self):
        self.enroll()
        account = "/auth/users/" + self.uid
        second = Browser(self.url)
        second.call("/auth/login",MEMBER)
        key = self.member.call("/auth/key",{"action":"rotate"})["key"]
        self.member.call("/auth/users",status=403,Authorization="Bearer "+key)
        self.member.call("/auth/password",{"current":"wrong","password":"updated-password"},status=403)
        self.member.call("/auth/password",{"current":MEMBER["password"],"password":"updated-password"})
        second.call("/projects",status=401)
        second.call("/auth/login",MEMBER,status=401)
        self.member.call("/projects")
        second.call("/projects",Authorization="Bearer "+key)
        self.assertEqual(second.call("/client", Authorization="Bearer "+key)["account"], MEMBER["username"])
        new = self.member.call("/auth/key",{"action":"rotate"})["key"]
        second.call("/projects",status=401,Authorization="Bearer "+key)
        self.member.call("/auth/key",{"action":"revoke"})
        second.call("/projects",status=401,Authorization="Bearer "+new)
        new = self.member.call("/auth/key",{"action":"rotate"})["key"]
        self.owner.call(account,{"disabled":True},"PATCH")
        self.member.call("/projects",status=401)
        second.call("/projects",status=401,Authorization="Bearer "+new)
        updated = {**MEMBER,"password":"updated-password"}
        second.call("/auth/login",updated,status=401)
        self.owner.call(account,{"disabled":False},"PATCH")
        self.member.call("/auth/login",updated)
        self.owner.call(account,{"password":MEMBER["password"]},"PATCH")
        self.member.call("/projects",status=401)
        self.member.call("/auth/login",MEMBER)
        contents = self.server.accounts.db.read_bytes()
        for value in [ADMIN["password"],MEMBER["password"],key,new,next(iter(self.member.cookies)).value]:
            self.assertNotIn(value.encode(),contents)

    def test_legacy_token_only_grants_owner_data(self):
        self.start("server-secret")
        auth = {"Authorization":"Bearer server-secret"}
        self.member.call("/projects",status=401)
        self.member.call("/projects",**auth)
        data = {**ADMIN,"code":setup_code(self.store.root)}
        self.owner.call("/auth/setup",data,status=401)
        self.owner.call("/auth/setup",data,status=201,**auth)
        self.member.call("/auth/users",status=403,**auth)
        self.assertEqual(self.member.call(RUN,**auth)["name"],"Private owner experiment")
        self.assertIsNone(self.member.call("/auth/me",**auth)["user"])
        self.member.call("/projects",status=401)

    def test_offline_queues_do_not_cross_users(self):
        self.enroll()
        keys = [browser.call("/auth/key",{"action":"rotate"})["key"] for browser in (self.owner,self.member)]
        for value, token in enumerate(keys):
            with runatlas.init(project="training",run_id="same",token=token,url=self.url,
                              mode="offline",capture_environment=False) as run:
                run.log({"metric":value})
        self.assertTrue(runatlas.sync(url=self.url,token=keys[1]))
        path = "/projects/training/runs/same"
        self.assertEqual(self.member.call(path)["series"],{"metric":[[0,1]]})
        self.owner.call(path,status=404)
        self.assertTrue(runatlas.sync(url=self.url,token=keys[0]))
        self.assertEqual(self.owner.call(path)["series"],{"metric":[[0,0]]})

    def test_recovery_is_local_and_does_not_revoke_other_users(self):
        self.enroll()
        key = self.owner.call("/auth/key",{"action":"rotate"})["key"]
        with self.assertRaises(ValueError):
            make_server("127.0.0.1",0,self.store,key)
        self.assertEqual(recover_admin(self.store.root,"recovered-password"),"Alice")
        self.owner.call("/projects",status=401)
        self.owner.call("/projects",status=401,Authorization="Bearer "+key)
        self.member.call("/projects")
        self.owner.call("/auth/login",{**ADMIN,"password":"recovered-password"})
        self.assertEqual(self.owner.call(RUN)["name"], "Private owner experiment")

    def test_session_expiry_and_login_throttle(self):
        self.enroll()
        with self.server.accounts.connection() as db:
            db.execute("UPDATE sessions SET expires=0")
        self.owner.call("/projects",status=401)
        for _ in range(10):
            self.owner.call("/auth/login",{**ADMIN,"password":"invalid"},status=401)
        self.owner.call("/auth/login",ADMIN,status=429)
        self.member.call("/auth/login",MEMBER)
