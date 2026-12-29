import unittest

from policy import Counter, Observation, evaluate


def sample(flags=0, temp=51.0, read_only=False, storage=False, db=True):
    return Observation(flags, temp, read_only, storage, db)


class PolicyTest(unittest.TestCase):
    def test_history_is_not_current_undervoltage(self):
        self.assertEqual(evaluate(sample(0x50000), Counter()).counters, Counter())

    def test_sustained_active_undervoltage_latches(self):
        counters = Counter()
        for _ in range(7):
            decision = evaluate(sample(0x50005), counters)
            self.assertIsNone(decision.trip_reason)
            counters = decision.counters
        self.assertEqual(evaluate(sample(0x50005), counters).trip_reason, "sustained_undervoltage")

    def test_recovery_resets_streak(self):
        decision = evaluate(sample(0x50000), Counter(undervoltage=7))
        self.assertEqual(decision.counters.undervoltage, 0)
        self.assertIsNone(decision.trip_reason)

    def test_temperature_and_storage_are_immediate(self):
        self.assertEqual(evaluate(sample(temp=80), Counter()).trip_reason, "temperature_limit")
        self.assertEqual(
            evaluate(sample(read_only=True), Counter()).trip_reason, "root_filesystem_read_only"
        )
        self.assertEqual(evaluate(sample(storage=True), Counter()).trip_reason, "storage_io_error")

    def test_database_and_telemetry_streaks(self):
        self.assertIsNone(evaluate(sample(db=False), Counter(database=1)).trip_reason)
        self.assertEqual(
            evaluate(sample(db=False), Counter(database=2)).trip_reason, "database_unavailable"
        )
        self.assertEqual(
            evaluate(sample(flags=None), Counter(telemetry=2)).trip_reason, "telemetry_unavailable"
        )
        self.assertEqual(
            evaluate(sample(storage=None), Counter(telemetry=2)).trip_reason,
            "telemetry_unavailable",
        )


if __name__ == "__main__":
    unittest.main()
