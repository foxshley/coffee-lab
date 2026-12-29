"""Synthetic RSA/JWT OAuth resource-server smoke test. No real issuer or credentials."""

import base64
import http.client
import json
import os
import secrets
import subprocess
import tempfile
import time
from pathlib import Path

from mcp_smoke import BASELINE, ROOT, Client, free_port, is_listening, start, stop

ISSUER = "https://issuer.example.invalid"
RESOURCE = "https://coffee.example.invalid/v1/mcp/synthetic"
OWNER = "synthetic-owner"


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def compact(data):
    return b64(json.dumps(data, separators=(",", ":")).encode())


def make_test_key(directory):
    key = directory / "private.pem"
    subprocess.run(
        [
            "openssl",
            "genpkey",
            "-algorithm",
            "RSA",
            "-pkeyopt",
            "rsa_keygen_bits:2048",
            "-out",
            str(key),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    modulus = (
        subprocess.check_output(
            ["openssl", "rsa", "-in", str(key), "-modulus", "-noout"], stderr=subprocess.DEVNULL
        )
        .decode()
        .strip()
        .split("=")[1]
    )
    jwks = directory / "jwks.json"
    jwks.write_text(
        json.dumps(
            {
                "keys": [
                    {
                        "kty": "RSA",
                        "kid": "synthetic",
                        "alg": "RS256",
                        "use": "sig",
                        "n": b64(bytes.fromhex(modulus)),
                        "e": "AQAB",
                    }
                ]
            }
        )
    )
    return key, jwks


def token(key, **kwargs):
    now = int(time.time())
    claims = {
        "iss": ISSUER,
        "sub": OWNER,
        "aud": RESOURCE,
        "iat": now - 1,
        "exp": now + 120,
        "jti": secrets.token_hex(12),
        "client_id": "synthetic-client",
        "scope": "recipes:read",
    }
    claims.update(kwargs.pop("claims", {}))
    header = {"typ": "at+jwt", "alg": "RS256", "kid": "synthetic", **kwargs.pop("header", {})}
    assert not kwargs
    body = compact(header) + "." + compact(claims)
    signature = subprocess.check_output(
        ["openssl", "dgst", "-sha256", "-sign", str(key)],
        input=body.encode(),
        stderr=subprocess.DEVNULL,
    )
    return body + "." + b64(signature)


def get(port, path, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("GET", path, headers=headers or {})
        response = conn.getresponse()
        return response.status, response.headers, response.read()
    finally:
        conn.close()


def main():
    with tempfile.TemporaryDirectory(prefix=".mcp-auth-test-", dir=ROOT) as temp:
        key, jwks = make_test_key(Path(temp))
        port = free_port()
        env = dict(
            os.environ,
            MIX_ENV="dev",
            COFFEE_LAB_NO_DB="1",
            COFFEE_LAB_LOCAL_MCP="1",
            COFFEE_LAB_MCP_AUTH_MODE="oauth",
            COFFEE_LAB_MCP_ISSUER=ISSUER,
            COFFEE_LAB_MCP_RESOURCE=RESOURCE,
            COFFEE_LAB_MCP_OWNER_SUB=OWNER,
            COFFEE_LAB_MCP_CLIENT_ID="synthetic-client",
            COFFEE_LAB_MCP_JWKS_FILE=str(jwks),
            COFFEE_LAB_MCP_PORT=str(port),
        )
        env.pop("COFFEE_LAB_MCP_TOKEN", None)
        env.pop("PHX_SERVER", None)
        # Disabled means no listener even if OAuth values are invalid.
        disabled = {**env, "COFFEE_LAB_LOCAL_MCP": "0", "COFFEE_LAB_MCP_JWKS_FILE": "missing"}
        process = start(disabled)
        try:
            time.sleep(3)
            assert process.poll() is None and not is_listening(port)
        finally:
            stop(process)
        for invalid_env in (
            {**env, "COFFEE_LAB_MCP_JWKS_FILE": "missing"},
            {**env, "COFFEE_LAB_MCP_RESOURCE": "http://insecure.example/mcp"},
        ):
            process = start(invalid_env)
            try:
                assert process.wait(timeout=15) != 0 and not is_listening(port)
            finally:
                stop(process)

        process = start(env)
        try:
            deadline = time.monotonic() + 20
            while not is_listening(port):
                assert process.poll() is None and time.monotonic() < deadline, (
                    "OAuth listener failed"
                )
                time.sleep(0.2)
            path = "/.well-known/oauth-protected-resource/mcp"
            status, _, metadata = get(port, path)
            assert status == 200
            metadata = json.loads(metadata)
            assert metadata == {
                "resource": RESOURCE,
                "authorization_servers": [ISSUER],
                "scopes_supported": ["recipes:read", "recipes:write"],
                "bearer_methods_supported": ["header"],
            }
            assert (
                json.loads(get(port, "/.well-known/oauth-protected-resource/v1/mcp/synthetic")[2])
                == metadata
            )
            assert json.loads(get(port, "/.well-known/oauth-protected-resource")[2]) == metadata
            assert get(port, path, {"Origin": "https://evil.invalid"})[0] == 403
            assert get(port, path, {"Host": "evil.invalid"})[0] == 403

            read = token(key)
            writer = token(key, claims={"scope": "recipes:read recipes:write"})
            c = Client(port, writer)
            c.initialize()
            assert {x["name"] for x in c.call("tools/list")["tools"]} == {
                "list_recipes",
                "get_recipe",
                "save_recipe",
            }

            # Every request reauthenticates even if a prior session had write scope.
            c.token = read
            assert {x["name"] for x in c.call("tools/list")["tools"]} == {
                "list_recipes",
                "get_recipe",
            }
            assert (
                c.tool("get_recipe", slug=BASELINE["recipe_slug"])["structuredContent"]["recipe"]
                == BASELINE
            )
            save = {
                "id": 99,
                "method": "tools/call",
                "params": {
                    "name": "save_recipe",
                    "arguments": {
                        "recipe": BASELINE,
                        "request_id": "synthetic-test-only",
                        "expected_revision": 1,
                    },
                },
            }
            status, headers, _ = c.post(save)
            assert status == 403 and 'scope="recipes:write"' in headers["www-authenticate"]
            c.token = writer
            assert "database_unavailable" in str(
                c.tool("save_recipe", **save["params"]["arguments"])
            )
            c.token = read
            status, headers, _ = c.post(save, auth=False)
            assert status == 401
            assert (
                f'resource_metadata="http://127.0.0.1:{port}/.well-known/oauth-protected-resource/mcp"'
                in headers["www-authenticate"]
            )

            now = int(time.time())
            header, payload, signature = read.split(".")
            mutated = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
            mutated["scope"] = "recipes:write"
            invalid = [
                token(key, claims={"iss": "https://wrong.example"}),
                token(key, claims={"aud": "https://wrong.example/mcp"}),
                token(key, claims={"aud": [RESOURCE, "https://wrong.example/mcp"]}),
                token(key, claims={"sub": "not-owner"}),
                token(key, claims={"client_id": "not-approved-client"}),
                token(key, claims={"client_id": None}),
                token(key, claims={"iat": now - 60, "exp": now - 1}),
                token(key, claims={"iat": now + 30}),
                token(key, claims={"nbf": now + 30}),
                token(key, claims={"exp": None}),
                token(key, claims={"exp": now + 3600}),
                token(key, claims={"scope": "unrelated"}),
                token(key, header={"typ": "JWT"}),
                token(key, header={"alg": "HS256"}),
                token(key, header={"kid": "missing"}),
                token(key, header={"jku": "https://evil.invalid/keys"}),
                header + "." + compact(mutated) + "." + signature,
                "not-a-token",
            ]
            for t in invalid:
                c.token = t
                assert c.post({"id": 100, "method": "tools/list"})[0] == 401
            print(
                "PASS OAuth fixture MCP: disabled default, fail-closed key/config, RFC9728 discovery, 401, 403 scope, same-session reauth, strict JOSE JWT checks"
            )
        finally:
            stop(process)


if __name__ == "__main__":
    main()
