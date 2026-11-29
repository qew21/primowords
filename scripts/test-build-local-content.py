import importlib.util
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("build-local-content.py")
SPEC = importlib.util.spec_from_file_location("build_local_content", SCRIPT)
build_local_content = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_local_content)


class LocalContentSelectionTests(unittest.TestCase):
    def test_keeps_every_quest_through_14_without_an_id_allowlist(self):
        quests = [
            {"id": 10113, "version": "≤1.4.0"},
            {"id": 358, "version": "1.4.0"},
            {"id": 90001, "version": "1.3.0"},
            {"id": 90002, "version": "1.5.0"},
            {"id": 90003, "version": "2.0.0"},
        ]

        selected = build_local_content.select_pre14_quests(quests)

        self.assertEqual([quest["id"] for quest in selected], [10113, 358, 90001])

    def test_rejects_unrecognized_task_versions(self):
        with self.assertRaisesRegex(ValueError, "unrecognized version"):
            build_local_content.select_pre14_quests([{"id": 1, "version": "unknown"}])

    def test_matches_phrase_candidates_without_substring_false_positives(self):
        text = "the four winds guide Mondstadt; wind-up is different from wind."
        candidates = {
            "four winds", "mondstadt", "wind", "winds", "wind up", "the four",
            "four winds guide", "mondstadt wind", "wind-up", "windup",
        }

        present = build_local_content.find_present_terms(text, candidates, max_words=4)

        self.assertEqual(present, {"four winds", "mondstadt", "wind", "winds", "the four", "four winds guide", "wind-up"})

    def test_matches_curated_terms_with_punctuation_using_exact_boundaries(self):
        text = "a winter's night. proper ladies. tea party."
        present = build_local_content.find_present_terms(
            text,
            {"a winter's night. proper ladies. tea party.", "winter's night", "tea party"},
            max_words=12,
        )

        self.assertEqual(present, {"a winter's night. proper ladies. tea party.", "winter's night", "tea party"})


if __name__ == "__main__":
    unittest.main()
