import contextlib
import io
import json
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

from request_render_deploy import DeployError, hook_target, main, request_deploy

COMMIT = "a" * 40
SERVER_HOOK = "https://api.render.com/deploy/srv-server?key=example-server"
OFFLINE_HOOK = "https://api.render.com/deploy/srv-offline?key=example-offline"


class RenderDeployTest(unittest.TestCase):
    def test_uses_exact_commit(self):
        target = hook_target(SERVER_HOOK, COMMIT)
        self.assertEqual(urlsplit(target).path, "/deploy/srv-server")
        self.assertEqual(
            parse_qs(urlsplit(target).query), {"key": ["example-server"], "ref": [COMMIT]}
        )

    def test_rejects_invalid_hook_and_commit(self):
        for hook in (
            "",
            SERVER_HOOK.replace("api.render.com", "example.org"),
            SERVER_HOOK + "&ref=main",
        ):
            with self.subTest(hook=hook), self.assertRaises(DeployError):
                hook_target(hook, COMMIT)
        with self.assertRaises(DeployError):
            hook_target(SERVER_HOOK, "main")

    @patch("request_render_deploy.http.client.HTTPSConnection")
    def test_accepted_deploy_returns_only_id(self, connect):
        response = MagicMock(status=200)
        response.read.return_value = json.dumps({"deploy": {"id": "dep-123"}}).encode()
        connect.return_value.getresponse.return_value = response
        target = hook_target(SERVER_HOOK, COMMIT)

        self.assertEqual(request_deploy("Server", target), "Server: requested dep-123")
        connect.return_value.request.assert_called_once_with("POST", target)
        connect.return_value.close.assert_called_once()

    @patch("request_render_deploy.http.client.HTTPSConnection")
    def test_queued_and_uncertain_results_are_not_retried(self, connect):
        connection = connect.return_value
        connection.getresponse.return_value = MagicMock(status=202)
        self.assertEqual(
            request_deploy("Server", "/deploy/example"), "Server: queued (verify in Render)"
        )
        connection.request.assert_called_once()

        connection.reset_mock()
        connection.request.side_effect = OSError(SERVER_HOOK)
        with self.assertRaisesRegex(DeployError, "outcome is uncertain") as error:
            request_deploy("Server", "/deploy/example")
        self.assertNotIn(SERVER_HOOK, str(error.exception))
        connection.request.assert_called_once()

    @patch("request_render_deploy.request_deploy")
    def test_both_hooks_preflight_before_request(self, request):
        with (
            patch.dict(
                "os.environ",
                {
                    "RELEASE_COMMIT": COMMIT,
                    "RENDER_SERVER_DEPLOY_HOOK": SERVER_HOOK,
                    "RENDER_OFFLINE_DEPLOY_HOOK": "",
                },
            ),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(main(), 1)
        request.assert_not_called()

    @patch("request_render_deploy.request_deploy", return_value="accepted")
    def test_requests_distinct_services(self, request):
        with (
            patch.dict(
                "os.environ",
                {
                    "RELEASE_COMMIT": COMMIT,
                    "RENDER_SERVER_DEPLOY_HOOK": SERVER_HOOK,
                    "RENDER_OFFLINE_DEPLOY_HOOK": OFFLINE_HOOK,
                },
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(main(), 0)
        self.assertEqual(request.call_count, 2)


if __name__ == "__main__":
    unittest.main()
