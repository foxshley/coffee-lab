"""Coffee Lab's terminal target picker. It never performs installation itself."""

from __future__ import annotations

import curses
import os
import sys
from dataclasses import dataclass
from typing import Sequence

STEAM = (
    ("   (   (   )   ", "    )   ) (    "),
    ("    ) (   (    ", "   (   )   )   "),
    ("   (   ) (     ", "    ) (   )    "),
)
CUP = (
    "   .-----------.",
    "   |           |---.",
    "   | C O F F E E   |",
    "   |    L A B  |---'",
    "   '-----------'",
    "    \\_________/",
    "  =================",
)


@dataclass(frozen=True)
class Option:
    value: str
    title: str
    description: str


TARGETS = (
    Option("pi", "Raspberry Pi", "Run on your Pi: native release, systemd and power watchdog"),
    Option("docker", "Local Docker", "Private container stack with persistent PostgreSQL"),
    Option("ssh", "Remote Linux / AWS EC2", "Deploy through SSH to an existing Docker host"),
    Option("exit", "Leave the lab", "Exit without making changes"),
)
ACTIONS = (
    Option("check", "Check prerequisites", "Inspect the host without writing or starting anything"),
    Option("install", "Install only", "Prepare the deployment and leave services inactive"),
    Option("start", "Install and start", "Prepare the deployment and verify the app endpoint"),
    Option("exit", "Cancel", "Return without making changes"),
)
CONTAINER_ACTIONS = (
    *ACTIONS[:-1],
    Option("stop", "Stop deployment", "Keep the volume and credentials"),
    ACTIONS[-1],
)


def plain_picker(title: str, options: Sequence[Option]) -> str:
    print(f"\nCOFFEE LAB  /  {title}\n")
    for number, option in enumerate(options, 1):
        print(f"  {number}. {option.title}")
        print(f"     {option.description}")

    while True:
        answer = input("\nChoose a number (q to quit): ").strip().lower()
        if answer == "q":
            return "exit"
        if answer.isdigit() and 1 <= int(answer) <= len(options):
            return options[int(answer) - 1].value


def put(window, row: int, column: int, text: str, style: int = 0) -> None:
    height, width = window.getmaxyx()
    if 0 <= row < height and 0 <= column < width - 1:
        window.addnstr(row, column, text, width - column - 1, style)


def palette() -> tuple[int, int, int]:
    if not curses.has_colors() or os.environ.get("NO_COLOR") is not None:
        return curses.A_BOLD, curses.A_NORMAL, curses.A_REVERSE

    curses.start_color()
    curses.use_default_colors()
    curses.init_pair(1, curses.COLOR_YELLOW, -1)
    curses.init_pair(2, curses.COLOR_WHITE, -1)
    curses.init_pair(3, curses.COLOR_BLACK, curses.COLOR_YELLOW)

    return (
        curses.color_pair(1) | curses.A_BOLD,
        curses.color_pair(2),
        curses.color_pair(3) | curses.A_BOLD,
    )


def draw(window, title: str, options: Sequence[Option], selected: int, frame: int, colors) -> None:
    window.erase()
    height, width = window.getmaxyx()
    accent, normal, highlight = colors

    # Compact terminals still get a complete, navigable menu.
    compact = height < 30 or width < 64
    margin = max(2, (width - 66) // 2)
    put(window, 1, margin, "COFFEE LAB  /  DEPLOYMENT STUDIO", accent)
    put(window, 2, margin, "─" * min(62, width - margin - 2), accent)

    row = 4
    if not compact:
        center = max(margin, (width - 20) // 2)
        for line in (*STEAM[frame % len(STEAM)], *CUP):
            put(window, row, center, line, accent)
            row += 1
        row += 1

    put(window, row, margin, title.upper(), accent)
    row += 2

    for index, option in enumerate(options):
        marker = "›" if index == selected else " "
        label = f" {marker} {index + 1:>2}. {option.title}"
        style = highlight if index == selected else normal
        put(window, row, margin, label.ljust(min(60, width - margin - 2)), style)
        row += 1

        if not compact:
            put(window, row, margin + 6, option.description, normal | curses.A_DIM)
            row += 1

    put(window, height - 2, margin, "↑ ↓  Move    Enter  Select    Q  Quit", accent)
    window.refresh()


def graphical_picker(window, title: str, options: Sequence[Option]) -> str:
    try:
        curses.curs_set(0)
    except curses.error:
        pass

    if window.getmaxyx()[0] < 13:
        raise curses.error("Terminal is too short for the menu")

    window.keypad(True)
    window.timeout(240)
    colors = palette()
    selected = 0
    frame = 0

    while True:
        draw(window, title, options, selected, frame, colors)
        key = window.getch()

        if key in (ord("q"), ord("Q"), 27):
            return "exit"
        if key in (curses.KEY_ENTER, 10, 13):
            return options[selected].value
        if key in (curses.KEY_UP, ord("k")):
            selected = (selected - 1) % len(options)
        elif key in (curses.KEY_DOWN, ord("j")):
            selected = (selected + 1) % len(options)
        elif ord("1") <= key <= ord("0") + len(options):
            return options[key - ord("1")].value

        if not os.environ.get("COFFEE_LAB_REDUCED_MOTION"):
            frame += 1


def pick(title: str, options: Sequence[Option]) -> str:
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        return plain_picker(title, options)

    try:
        return curses.wrapper(graphical_picker, title, options)
    except curses.error:
        return plain_picker(title, options)
