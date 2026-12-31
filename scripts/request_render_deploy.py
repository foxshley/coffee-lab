"""Request the exact tested commit from both production Render deploy hooks."""

import http.client
import json
import os
import re
import sys
from urllib.parse import parse_qsl, urlencode, urlsplit


class DeployError(RuntimeError):
    """A deployment request failed or its outcome could not be confirmed."""


def hook_target(hook: str, commit: str) -> str:
    """Validate a service-specific hook and add the immutable commit reference."""
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise DeployError("Expected a full Git commit SHA")

    parsed = urlsplit(hook)
    query = parse_qsl(parsed.query, keep_blank_values=True)

    if (
        parsed.scheme != "https"
        or parsed.netloc != "api.render.com"
        or not re.fullmatch(r"/deploy/srv-[a-z0-9]+", parsed.path)
        or parsed.fragment
        or len(query) != 1
        or query[0][0] != "key"
        or not query[0][1]
    ):
        raise DeployError("Expected a Render service deploy hook with a key")

    return f"{parsed.path}?{urlencode([*query, ('ref', commit)])}"


def request_deploy(name: str, target: str) -> str:
    """Send one request without redirects or retries. Never log the hook URL."""
    connection = http.client.HTTPSConnection("api.render.com", timeout=30)
    try:
        connection.request("POST", target)
        response = connection.getresponse()

        if response.status == 202:
            return f"{name}: queued (verify in Render)"
        if response.status != 200:
            raise DeployError(f"{name}: HTTP {response.status} (verify in Render)")

        payload = json.loads(response.read(65536))
        deploy_id = payload.get("deploy", {}).get("id")
        if not isinstance(deploy_id, str) or not re.fullmatch(r"dep-[a-z0-9]+", deploy_id):
            raise DeployError(f"{name}: accepted response has no valid deploy ID")

        return f"{name}: requested {deploy_id}"
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        raise DeployError(f"{name}: request outcome is uncertain (verify in Render)") from None
    finally:
        connection.close()


def main() -> int:
    commit = os.environ.get("RELEASE_COMMIT", "")
    hooks = {
        "Server": os.environ.get("RENDER_SERVER_DEPLOY_HOOK", ""),
        "Offline": os.environ.get("RENDER_OFFLINE_DEPLOY_HOOK", ""),
    }

    try:
        # Validate both credentials before starting either deployment.
        targets = {name: hook_target(hook, commit) for name, hook in hooks.items()}
        if urlsplit(targets["Server"]).path == urlsplit(targets["Offline"]).path:
            raise DeployError("The two deploy hooks must address different services")

        for name, target in targets.items():
            print(request_deploy(name, target), flush=True)
    except (DeployError, ValueError) as error:
        # URL parsing errors can contain the secret URL, so do not print them.
        message = str(error) if isinstance(error, DeployError) else "Invalid deploy hook"
        print(message, file=sys.stderr)
        return 1

    print("Requests accepted. Verify both deploys in Render before publishing the release.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
