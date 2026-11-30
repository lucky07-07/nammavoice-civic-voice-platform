import unittest

from app.agent import extract_place


class PlaceExtractionTests(unittest.TestCase):
    def test_preserves_a_landmark_transcribed_in_kannada_script(self):
        utterance = "ಇಂದಿರಾನಗರ ಬಿಡಿಯ ಕಾಂಪ್ಲೆಕ್ಸ್ ಹತ್ತಿರ ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಇದೆ"
        self.assertEqual(extract_place(utterance), "ಇಂದಿರಾನಗರ ಬಿಡಿಯ ಕಾಂಪ್ಲೆಕ್ಸ್ ಹತ್ತಿರ")

    def test_bare_postposition_still_needs_clarification(self):
        self.assertIsNone(extract_place("ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಇದೆ"))


if __name__ == "__main__":
    unittest.main()