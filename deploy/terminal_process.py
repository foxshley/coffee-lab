"""Run a non-interactive deployment command and retain bounded terminal output."""

from __future__ import annotations

import codecs
import os
import re
import signal
import subprocess
import time
from collections import deque

ANSI_ESCAPE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07")
MAX_LINES = 500
MAX_LINE_LENGTH = 4096
CANCEL_GRACE_SECONDS = 8


def clean_line(text: str) -> str:
    """Treat deployment output as text, never as terminal control instructions."""
    text = ANSI_ESCAPE.sub("", text)
    return "".join(character if character.isprintable() else " " for character in text).expandtabs(
        4
    )


class OutputBuffer:
    def __init__(self) -> None:
        self.lines: deque[str] = deque(maxlen=MAX_LINES)
        self.partial = ""
        self.decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")

    def append(self, data: bytes, *, final: bool = False) -> None:
        decoded = self.decoder.decode(data, final=final).replace("\r\n", "\n").replace("\r", "\n")
        complete = (self.partial + decoded).split("\n")

        for line in complete[:-1]:
            self.lines.append(clean_line(line[:MAX_LINE_LENGTH]))

        self.partial = complete[-1][:MAX_LINE_LENGTH]
        if final and self.partial:
            self.lines.append(clean_line(self.partial))
            self.partial = ""

    def snapshot(self) -> list[str]:
        return [*self.lines, clean_line(self.partial)] if self.partial else list(self.lines)


class TerminalOperation:
    """Own a subprocess and its output without blocking terminal interaction."""

    def __init__(self, command: list[str]) -> None:
        environment = dict(os.environ)
        environment.update(
            TERM="dumb",
            NO_COLOR="1",
            BUILDKIT_PROGRESS="plain",
            GIT_TERMINAL_PROMPT="0",
        )
        self.process = subprocess.Popen(
            command,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        assert self.process.stdout is not None
        self.stream = self.process.stdout
        os.set_blocking(self.stream.fileno(), False)

        self.output = OutputBuffer()
        self.eof = False
        self.cancelled_at: float | None = None
        self.started_at = time.monotonic()

    @property
    def returncode(self) -> int | None:
        return self.process.poll()

    @property
    def complete(self) -> bool:
        return self.returncode is not None and self.eof

    def poll(self) -> None:
        """Read a bounded amount of available output and check cancellation."""
        if not self.eof:
            for _ in range(12):
                try:
                    data = os.read(self.stream.fileno(), 8192)
                except BlockingIOError:
                    break
                if not data:
                    self.output.append(b"", final=True)
                    self.eof = True
                    self.stream.close()
                    break
                self.output.append(data)

        if (
            self.cancelled_at is not None
            and self.returncode is None
            and time.monotonic() - self.cancelled_at > CANCEL_GRACE_SECONDS
        ):
            os.killpg(self.process.pid, signal.SIGKILL)

    def cancel(self) -> None:
        if self.returncode is not None or self.cancelled_at is not None:
            return

        self.cancelled_at = time.monotonic()
        try:
            os.killpg(self.process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass

    def close(self) -> None:
        """Do not leave a foreground operation running if the wizard exits."""
        if self.returncode is None:
            self.cancel()
            try:
                self.process.wait(timeout=CANCEL_GRACE_SECONDS)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait(timeout=2)

        if not self.eof:
            self.stream.close()
            self.eof = True
