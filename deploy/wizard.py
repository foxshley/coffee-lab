"""Full-screen deployment wizard. Installation is dispatched after confirmation."""

from __future__ import annotations

import curses
import os
import textwrap
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from deploy.errors import RECOVERY_REQUIRED_EXIT
from deploy.terminal_process import TerminalOperation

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
    Option(
        "dependencies",
        "Install host dependencies",
        "Install missing packages and optional Tailscale",
    ),
    Option("exit", "Cancel", "Return without making changes"),
)
RECOVERY_ACTIONS = (
    Option("recover-restore", "Restore database backup", "Recover a missing volume and start"),
    Option("recover-empty", "Initialize empty database", "Create a blank replacement and start"),
    Option("exit", "Cancel", "Keep the current deployment unchanged"),
)
CONTAINER_ACTIONS = (
    *ACTIONS[:-1],
    Option("stop", "Stop deployment", "Keep the volume and credentials"),
    *RECOVERY_ACTIONS[:-1],
    ACTIONS[-1],
)


@dataclass(frozen=True)
class Field:
    key: str
    label: str
    initial: str = ""
    hint: str = ""
    required: bool = True
    choices: tuple[str, ...] = ()


@dataclass(frozen=True)
class Selection:
    target: str
    action: str
    values: dict[str, str]


@dataclass
class FormState:
    fields: Sequence[Field]
    values: list[str] = field(init=False)
    selected: int = 0
    cursor: int = field(init=False)
    error: str = ""

    def __post_init__(self) -> None:
        self.values = [item.initial for item in self.fields]
        self.cursor = len(self.values[0])

    def result(self) -> dict[str, str]:
        return {item.key: value.strip() for item, value in zip(self.fields, self.values)}

    def focus(self, index: int) -> None:
        self.selected = index % len(self.fields)
        self.cursor = len(self.values[self.selected])
        self.error = ""

    def handle_key(self, key: str | int | None) -> str | None:
        """Update the active field or return a navigation event."""
        if key == "\x1b":
            return "back"
        if key in ("\n", "\r", curses.KEY_ENTER):
            if self.selected == len(self.fields) - 1:
                return "review"
            self.focus(self.selected + 1)
            return None
        if key in ("\t", curses.KEY_DOWN):
            self.focus(self.selected + 1)
            return None
        if key in (curses.KEY_UP, curses.KEY_BTAB):
            self.focus(self.selected - 1)
            return None

        value = self.values[self.selected]
        choices = self.fields[self.selected].choices
        if choices:
            if key in (curses.KEY_LEFT, curses.KEY_RIGHT, " "):
                step = -1 if key == curses.KEY_LEFT else 1
                self.values[self.selected] = choices[(choices.index(value) + step) % len(choices)]
                self.cursor = len(self.values[self.selected])
                self.error = ""
            return None
        if key == curses.KEY_LEFT:
            self.cursor = max(0, self.cursor - 1)
        elif key == curses.KEY_RIGHT:
            self.cursor = min(len(value), self.cursor + 1)
        elif key in (curses.KEY_HOME, "\x01"):
            self.cursor = 0
        elif key in (curses.KEY_END, "\x05"):
            self.cursor = len(value)
        elif key == "\x15":
            self.values[self.selected] = ""
            self.cursor = 0
            self.error = ""
        elif key in (curses.KEY_BACKSPACE, "\b", "\x7f") and self.cursor > 0:
            self.values[self.selected] = value[: self.cursor - 1] + value[self.cursor :]
            self.cursor -= 1
            self.error = ""
        elif key == curses.KEY_DC:
            self.values[self.selected] = value[: self.cursor] + value[self.cursor + 1 :]
            self.error = ""
        elif isinstance(key, str) and key.isprintable() and len(value) < 4096:
            self.values[self.selected] = value[: self.cursor] + key + value[self.cursor :]
            self.cursor += len(key)
            self.error = ""

        return None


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


def draw(
    window,
    title: str,
    options: Sequence[Option],
    selected: int,
    frame: int,
    colors,
    *,
    back: bool = False,
) -> None:
    window.erase()
    height, width = window.getmaxyx()
    accent, normal, highlight = colors

    # Compact terminals still get a complete, navigable menu.
    compact = height < max(30, 19 + 2 * len(options)) or width < 64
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

    rows_per_option = 1 if compact else 2
    visible = max(1, (height - row - 3) // rows_per_option)
    first = max(0, min(selected, len(options) - visible))
    for index in range(first, min(first + visible, len(options))):
        option = options[index]
        marker = "›" if index == selected else " "
        label = f" {marker} {index + 1:>2}. {option.title}"
        style = highlight if index == selected else normal
        put(window, row, margin, label.ljust(min(60, width - margin - 2)), style)
        row += 1

        if not compact:
            put(window, row, margin + 6, option.description, normal | curses.A_DIM)
            row += 1

    footer = "↑↓ Move  Enter Select  Esc Back  Q Quit" if back else "↑↓ Move  Enter Select  Q Quit"
    put(window, height - 2, margin, footer, accent)
    window.refresh()


def set_cursor(visible: bool) -> None:
    try:
        curses.curs_set(1 if visible else 0)
    except curses.error:
        pass


def read_key(window) -> str | int | None:
    try:
        return window.get_wch()
    except curses.error:
        return None


def graphical_picker(
    window, title: str, options: Sequence[Option], colors, *, back: bool = False
) -> str:
    set_cursor(False)
    selected = 0
    frame = 0

    while True:
        height, width = window.getmaxyx()
        if height < 12 or width < 32:
            window.erase()
            put(window, 0, 0, "Resize terminal or press Q.")
            window.refresh()
        else:
            draw(window, title, options, selected, frame, colors, back=back)

        key = read_key(window)
        if key is None:
            if not os.environ.get("COFFEE_LAB_REDUCED_MOTION"):
                frame += 1
            continue
        if key in ("q", "Q"):
            return "exit"
        if key == "\x1b":
            return "back" if back else "exit"
        if key in (curses.KEY_ENTER, "\n", "\r"):
            return options[selected].value
        if key in (curses.KEY_UP, "k"):
            selected = (selected - 1) % len(options)
        elif key in (curses.KEY_DOWN, "j"):
            selected = (selected + 1) % len(options)
        elif isinstance(key, str) and key in "123456789" and int(key) <= len(options):
            return options[int(key) - 1].value


def draw_header(window, title: str, subtitle: str, colors) -> int:
    """Draw a shared panel header and return its left margin."""
    window.erase()
    _, width = window.getmaxyx()
    accent, normal, _ = colors
    margin = max(2, (width - 76) // 2)
    put(window, 1, margin, "COFFEE LAB  /  DEPLOYMENT STUDIO", accent)
    put(window, 2, margin, "─" * min(72, width - margin - 2), accent)
    put(window, 4, margin, title.upper(), accent)
    put(window, 5, margin, subtitle, normal | curses.A_DIM)
    return margin


def draw_form(window, target: str, form: FormState, colors) -> None:
    height, width = window.getmaxyx()
    accent, normal, highlight = colors
    margin = draw_header(
        window, "Configuration", f"{target}  ({form.selected + 1}/{len(form.fields)})", colors
    )
    if height < 13 or width < 34:
        set_cursor(False)
        put(window, 0, 0, "Resize terminal or press Esc.")
        window.refresh()
        return

    available = max(1, (height - 10) // 2)
    first = max(0, min(form.selected, len(form.fields) - available))
    row = 7
    field_width = max(8, min(72, width - margin - 4))
    active_position = None

    for index in range(first, min(first + available, len(form.fields))):
        item = form.fields[index]
        value = form.values[index]
        active = index == form.selected
        put(
            window,
            row,
            margin,
            item.label + (" *" if item.required else ""),
            accent if active else normal,
        )

        # Keep the edit cursor visible even when a long path exceeds the field.
        offset = max(0, form.cursor - field_width + 1) if active else 0
        visible = value[offset : offset + field_width]
        style = highlight if active else normal | curses.A_REVERSE
        put(window, row + 1, margin, visible.ljust(field_width), style)
        if active and not item.choices:
            active_position = (row + 1, margin + form.cursor - offset)
        row += 2

    hint = form.error or form.fields[form.selected].hint
    put(window, height - 3, margin, hint, accent if form.error else normal | curses.A_DIM)
    footer = (
        "Tab/↑↓ Field  Enter Next  Esc Back"
        if width < 60
        else "Tab/↑↓ Field  Enter Next  Ctrl+U Clear  Esc Back"
    )
    put(window, height - 2, margin, footer, accent)
    set_cursor(active_position is not None)
    if active_position is not None:
        set_cursor(True)
        try:
            window.move(*active_position)
        except curses.error:
            pass
    window.refresh()


def edit_form(
    window, target: str, form: FormState, validate: Callable[[dict[str, str]], None], colors
) -> dict[str, str] | None:
    while True:
        draw_form(window, target, form, colors)
        event = form.handle_key(read_key(window))
        if event == "back":
            return None
        if event != "review":
            continue

        values = form.result()
        try:
            for index, item in enumerate(form.fields):
                if item.required and not values[item.key]:
                    form.focus(index)
                    raise ValueError(f"{item.label} is required")
            validate(values)
        except (OSError, ValueError) as error:
            form.error = str(error)
            continue
        return values


def shortened(text: str, width: int) -> str:
    if len(text) <= width:
        return text
    half = (width - 1) // 2
    return text[:half] + "…" + text[-half:]


def draw_review(
    window,
    target: str,
    action: str,
    fields: Sequence[Field],
    values: dict[str, str],
    selected: int,
    colors,
) -> bool:
    height, width = window.getmaxyx()
    accent, normal, highlight = colors
    target_title = next(option.title for option in TARGETS if option.value == target)
    operation = next(option.title for option in CONTAINER_ACTIONS if option.value == action)
    margin = draw_header(window, "Review deployment", f"{target_title} / {operation}", colors)
    if height < len(fields) + 12 or width < 34:
        put(window, 0, 0, "Resize terminal to review, or press Esc.")
        window.refresh()
        return False

    row = 7
    for item in fields:
        value = values[item.key] or "(default)"
        label = f"{item.label}: "
        available = max(8, width - margin - len(label) - 2)
        put(window, row, margin, label + shortened(value, available), normal)
        row += 1

    if action == "check":
        note = "Read-only prerequisite check. No installation."
    elif action == "dependencies":
        note = "Installs host packages only. No app deployment or login."
    elif action == "stop":
        note = "Stops this deployment. Database and credentials are kept."
    elif action == "recover-empty":
        note = "Missing volume only. Creates an empty database, not a restore."
    elif action == "recover-restore":
        note = "Missing volume only. Restores the chosen backup before starting."
    else:
        note = "No cloud resources or public ports."
    put(window, height - 5, margin, note, normal | curses.A_DIM)

    buttons = ("[ Proceed ]", "[ Edit fields ]", "[ Cancel ]")
    if width < 52:
        put(window, height - 4, margin, buttons[selected], highlight)
        put(window, height - 2, margin, "1 Proceed   2 Edit   3 Cancel", accent)
    else:
        column = margin
        for index, label in enumerate(buttons):
            put(window, height - 4, column, label, highlight if index == selected else normal)
            column += len(label) + 3
        put(window, height - 2, margin, "← →  Move    Enter  Select    Esc  Edit", accent)

    window.refresh()
    return True


def review(window, selection: Selection, fields: Sequence[Field], colors) -> str:
    set_cursor(False)
    selected = 0 if selection.action == "check" else 1
    if selection.action == "recover-empty":
        selected = 2
    choices = ("proceed", "edit", "cancel")

    while True:
        visible = draw_review(
            window, selection.target, selection.action, fields, selection.values, selected, colors
        )
        key = read_key(window)
        if key in ("q", "Q"):
            return "cancel"
        if key == "\x1b":
            return "edit"
        if key in ("\n", "\r", curses.KEY_ENTER):
            if choices[selected] != "proceed" or visible:
                return choices[selected]
        if key in (curses.KEY_LEFT, curses.KEY_UP, "h"):
            selected = (selected - 1) % len(choices)
        elif key in (curses.KEY_RIGHT, curses.KEY_DOWN, "\t", "l"):
            selected = (selected + 1) % len(choices)
        elif isinstance(key, str) and key in ("1", "2", "3"):
            choice = choices[int(key) - 1]
            if choice != "proceed" or visible:
                return choice


def operation_lines(operation: TerminalOperation, width: int) -> list[str]:
    lines = []
    for entry in operation.output.snapshot():
        lines.extend(textwrap.wrap(entry, width=width, replace_whitespace=False) or [""])
    return lines


def draw_operation(
    window,
    operation: TerminalOperation,
    selection: Selection,
    offset: int,
    confirm_cancel: bool,
    colors,
) -> int:
    height, width = window.getmaxyx()
    accent, normal, highlight = colors
    elapsed = int(time.monotonic() - operation.started_at)
    status = "Running"
    if operation.complete:
        if operation.cancelled_at is not None:
            status = "Cancelled"
        elif operation.returncode == 0:
            status = "Completed"
        else:
            status = f"Failed (exit {operation.returncode})"
    elif operation.cancelled_at is not None:
        status = "Stopping"

    margin = draw_header(
        window,
        f"Deployment / {status}",
        f"{selection.target}  /  {selection.action}  /  {elapsed}s",
        colors,
    )
    if height < 12 or width < 34:
        put(window, 0, 0, f"{status}. Resize terminal for output.", accent)
        window.refresh()
        return 0

    line_width = min(72, width - margin - 2)
    lines = operation_lines(operation, line_width)
    visible_count = max(1, height - 11)
    maximum = max(0, len(lines) - visible_count)
    offset = min(maximum, max(0, offset))
    end = len(lines) - offset
    start = max(0, end - visible_count)

    put(window, 7, margin, "OUTPUT", accent)
    for row, line in enumerate(lines[start:end], 8):
        put(window, row, margin, line, normal)

    if confirm_cancel and not operation.complete:
        put(window, height - 3, margin, "Cancel? Partial installation data may remain.", highlight)
        put(window, height - 2, margin, "Y Stop   N Continue", accent)
    elif operation.complete:
        summary = (
            "Operation finished successfully."
            if operation.returncode == 0 and operation.cancelled_at is None
            else status
        )
        put(window, height - 3, margin, summary, accent)
        put(window, height - 2, margin, "↑↓ Scroll  Enter Back  Q Quit", accent)
    else:
        put(
            window,
            height - 3,
            margin,
            "Following output" if offset == 0 else "Scrolled output",
            normal | curses.A_DIM,
        )
        put(window, height - 2, margin, "↑↓ Scroll  End Live  Esc Cancel", accent)

    window.refresh()
    return offset


def run_operation(window, selection: Selection, command: list[str], colors) -> str:
    """Keep process output, confirmation and its result inside the wizard."""
    set_cursor(False)
    operation = TerminalOperation(command)
    offset = 0
    confirm_cancel = False

    try:
        while True:
            operation.poll()
            if (
                operation.complete
                and operation.cancelled_at is None
                and operation.returncode == RECOVERY_REQUIRED_EXIT
                and selection.target in ("docker", "ssh")
                and selection.action in ("start", "install", "check")
            ):
                return "recover"
            offset = draw_operation(window, operation, selection, offset, confirm_cancel, colors)
            try:
                key = read_key(window)
            except KeyboardInterrupt:
                key = "\x1b"

            if operation.complete:
                if key in ("q", "Q"):
                    return "exit"
                if key in ("\x1b", "\n", "\r", curses.KEY_ENTER):
                    return "back"
            elif confirm_cancel:
                if key in ("y", "Y"):
                    operation.cancel()
                    confirm_cancel = False
                elif key in ("n", "N", "\x1b"):
                    confirm_cancel = False
                continue
            elif key in ("\x1b", "q", "Q") and operation.cancelled_at is None:
                confirm_cancel = True
                continue

            if key in (curses.KEY_UP, curses.KEY_PPAGE):
                offset += 1 if key == curses.KEY_UP else 10
            elif key in (curses.KEY_DOWN, curses.KEY_NPAGE):
                offset = max(0, offset - (1 if key == curses.KEY_DOWN else 10))
            elif key in (curses.KEY_END, "f"):
                offset = 0
    finally:
        operation.close()


def recover_in_place(window, selection: Selection, fields_for, validate, command_for, colors):
    """Keep the target and port from the blocked operation during recovery."""

    while True:
        action = graphical_picker(
            window, "Database recovery required", RECOVERY_ACTIONS, colors, back=True
        )
        if action in ("exit", "back"):
            return "back"

        fields = fields_for(selection.target, action)
        values = {item.key: selection.values.get(item.key, item.initial) for item in fields}
        backup_fields = tuple(item for item in fields if item.key == "backup")
        if backup_fields:
            backup_form = FormState(backup_fields)

            def validate_backup(edited):
                validate(Selection(selection.target, action, {**values, **edited}))

            edited = edit_form(
                window, "Restore database backup", backup_form, validate_backup, colors
            )
            if edited is None:
                continue
            values.update(edited)

        recovery_selection = Selection(selection.target, action, values)
        validate(recovery_selection)
        decision = review(window, recovery_selection, fields, colors)
        if decision == "cancel":
            return "back"
        if decision == "proceed":
            return run_operation(
                window, recovery_selection, command_for(recovery_selection), colors
            )


def graphical_wizard(
    window,
    fields_for: Callable[[str, str], Sequence[Field]],
    validate: Callable[[Selection], None],
    command_for: Callable[[Selection], list[str]],
) -> None:
    """Keep the menu, fields and review in one curses session."""
    window.keypad(True)
    window.timeout(240)
    colors = palette()

    while True:
        target = graphical_picker(window, "Choose a deployment target", TARGETS, colors)
        if target == "exit":
            return None

        while True:
            actions = ACTIONS if target == "pi" else CONTAINER_ACTIONS
            action = graphical_picker(window, "Choose an operation", actions, colors, back=True)
            if action == "exit":
                return None
            if action == "back":
                break

            form = FormState(fields_for(target, action))
            target_title = next(option.title for option in TARGETS if option.value == target)
            action_title = next(option.title for option in actions if option.value == action)
            while True:
                values = edit_form(
                    window,
                    f"{target_title} / {action_title}",
                    form,
                    lambda data: validate(Selection(target, action, data)),
                    colors,
                )
                if values is None:
                    break

                selected = Selection(target, action, values)
                decision = review(window, selected, form.fields, colors)
                if decision == "proceed":
                    outcome = run_operation(window, selected, command_for(selected), colors)
                    if outcome == "recover":
                        outcome = recover_in_place(
                            window, selected, fields_for, validate, command_for, colors
                        )
                    if outcome == "exit":
                        return None
                    break
                if decision == "cancel":
                    return None


def run(
    fields_for: Callable[[str, str], Sequence[Field]],
    validate: Callable[[Selection], None],
    command_for: Callable[[Selection], list[str]],
) -> None:
    try:
        curses.wrapper(graphical_wizard, fields_for, validate, command_for)
    except curses.error as error:
        raise RuntimeError(
            "Unsupported terminal. Use setup.py --help for non-interactive arguments."
        ) from error
