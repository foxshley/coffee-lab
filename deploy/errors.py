"""Exit statuses exchanged between the installer and its terminal interface."""

RECOVERY_REQUIRED_EXIT = 42


class RecoveryRequired(ValueError):
    """A database is missing or a previous recovery must be completed."""
