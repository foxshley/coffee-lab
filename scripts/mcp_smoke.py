"""Local MCP smoke test. Run --persisted ONLY against the disposable developer DB."""

import argparse
import http.client
import json
import os
import secrets
import socket
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASELINE = {**json.loads((ROOT / "priv/recipes/ud71_v1.json").read_text()), "schema_version": 1}
PROTOCOL = "2025-11-25"


class Client:
    def __init__(self, port, token):
        self.port, self.token, self.session, self.next_id = port, token, None, 0

    def post(self, message, auth=True, origin=None):
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if auth:
            headers["Authorization"] = "Bearer " + self.token
        if self.session:
            headers.update({"Mcp-Session-Id": self.session, "MCP-Protocol-Version": PROTOCOL})
        if origin:
            headers["Origin"] = origin
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request("POST", "/mcp", json.dumps({"jsonrpc": "2.0", **message}), headers)
            response = conn.getresponse()
            if "text/event-stream" in response.getheader("content-type", ""):
                while line := response.readline():
                    if line.startswith(b"data:"):
                        return response.status, response.headers, json.loads(line[5:])
                raise AssertionError("No SSE result")
            body = response.read()
            data = (
                json.loads(body)
                if body and "application/json" in response.getheader("content-type", "")
                else body
            )
            return response.status, response.headers, data
        finally:
            conn.close()

    def initialize(self):
        init = {
            "id": 0,
            "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL,
                "clientInfo": {"name": "local-smoke", "version": "1"},
                "capabilities": {},
            },
        }
        assert self.post(init, auth=False)[0] == 401
        assert Client(self.port, secrets.token_hex(32)).post(init)[0] == 401
        assert self.post(init, origin="https://untrusted.example")[0] == 403
        status, headers, data = self.post(init)
        assert status == 200 and data["result"]["protocolVersion"] == PROTOCOL, data
        self.session = headers.get("Mcp-Session-Id")
        assert self.session
        assert self.post({"method": "notifications/initialized"})[0] == 202

    def call(self, method, params=None):
        self.next_id += 1
        message = {"id": self.next_id, "method": method}
        if params is not None:
            message["params"] = params
        status, _, data = self.post(message)
        assert status == 200 and data["id"] == self.next_id and "result" in data, data
        return data["result"]

    def tool(self, name, **args):
        return self.call("tools/call", {"name": name, "arguments": args})


def start(env):
    return subprocess.Popen(
        ["mix", "run", "--no-halt"],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def is_listening(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
            return True
    except OSError:
        return False


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def smoke(persisted):
    port = free_port()
    token = secrets.token_hex(32)
    env = dict(
        os.environ,
        MIX_ENV="dev",
        COFFEE_LAB_LOCAL_MCP="1",
        COFFEE_LAB_MCP_AUTH_MODE="dev",
        COFFEE_LAB_MCP_TOKEN=token,
        COFFEE_LAB_MCP_PORT=str(port),
        COFFEE_LAB_NO_DB="0" if persisted else "1",
    )
    env.pop("PHX_SERVER", None)

    disabled = {**env, "COFFEE_LAB_LOCAL_MCP": "0"}
    process = start(disabled)
    try:
        time.sleep(3)
        assert process.poll() is None and not is_listening(port), (
            "Unexpected default listener or app exit"
        )
    finally:
        stop(process)

    no_secret = env.copy()
    no_secret.pop("COFFEE_LAB_MCP_TOKEN")
    process = start(no_secret)
    try:
        assert process.wait(timeout=15) != 0, "Missing token should prevent startup"
        assert not is_listening(port)
    finally:
        stop(process)

    process = start(env)
    try:
        deadline = time.monotonic() + 20
        while not is_listening(port):
            assert process.poll() is None, "MCP app failed to start"
            assert time.monotonic() < deadline, "MCP startup timed out"
            time.sleep(0.2)
        client = Client(port, token)
        client.initialize()
        tools = client.call("tools/list")["tools"]
        assert {tool["name"] for tool in tools} == {"list_recipes", "get_recipe", "save_recipe"}
        results = client.tool("list_recipes", query="ud71", limit=10)["structuredContent"][
            "recipes"
        ]
        assert any(r["recipe_slug"] == BASELINE["recipe_slug"] for r in results)
        result = client.tool("get_recipe", slug=BASELINE["recipe_slug"], revision=1)
        assert result["structuredContent"]["recipe"] == BASELINE, result
        assert client.tool("get_recipe", slug="missing")["isError"]

        slug = "mcp-smoke-" + secrets.token_hex(6)
        dto = {**BASELINE, "recipe_slug": slug, "title": "Disposable MCP smoke fixture"}
        args = {"recipe": dto, "request_id": slug + "-create", "expected_revision": 0}
        result = client.tool("save_recipe", **args)
        if not persisted:
            assert result["isError"] and "database_unavailable" in str(result)
        else:
            assert result["structuredContent"]["recipe"] == dto, result
            assert client.tool("save_recipe", **args)["structuredContent"]["recipe"] == dto
            assert "request_conflict" in str(
                client.tool("save_recipe", **{**args, "recipe": {**dto, "title": "Changed"}})
            )
            assert "revision_conflict" in str(
                client.tool("save_recipe", **{**args, "request_id": slug + "-stale"})
            )
            revised_dto = {**dto, "title": "Disposable MCP smoke revision"}
            revised = client.tool(
                "save_recipe", recipe=revised_dto, request_id=slug + "-append", expected_revision=1
            )
            assert revised["structuredContent"]["recipe"] == {**revised_dto, "revision": 2}, revised
            assert (
                client.tool("get_recipe", slug=slug)["structuredContent"]["recipe"]["revision"] == 2
            )
            assert (
                client.tool("get_recipe", slug=slug, revision=1)["structuredContent"]["recipe"]
                == dto
            )
            print("Disposable test slug:", slug)
        print(
            "PASS",
            "persisted" if persisted else "fixture-only",
            "MCP 2025-11-25: opt-in, fail-closed, 401, Origin denial, list/get, save controls",
        )
    finally:
        stop(process)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--persisted", action="store_true", help="Use only a disposable dev PostgreSQL DB"
    )
    smoke(parser.parse_args().persisted)
