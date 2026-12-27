import copy
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import numpy as np

spec = importlib.util.spec_from_file_location("prep", Path(__file__).resolve().parents[2] / "scripts/snore-training/prepare_temporal_research.py")
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.clinical = {"format": "snorvox-clinical-reference-v1", "splitLockedBeforeWindowing": True, "recordings": []}
        self.features = {"format": "snorvox-ast-temporal-features-v1", "astSha256": p.AST_SHA256, "physicalFields": [], "windowSeconds": 5, "windowsPerBlock": 12, "recordings": []}
        for i, split in enumerate(p.PARTITIONS):
            rid = f"r{i}"
            self.clinical["recordings"].append({"recordingId": rid, "participantId": f"p{i}", "householdId": f"h{i}", "audioSha256": str(i) * 64, "durationSeconds": 60, "split": split, "kind": "reference", "consent": {"authorizationId": f"c{i}", "status": "active", "rightsCleared": True, "clinicalResearchAuthorized": True}, "reference": {"modality": "PSG", "expertReviewed": True, "physiologicSignalsVerified": True, "annotationsComplete": True, "annotationSha256": "a" * 64, "scoringProtocol": "synthetic", "alignment": {"method": "shared-clock", "completeRecordingVerified": True, "maxResidualSeconds": 0, "offsetSeconds": 0}, "scorable": [{"start": 0, "end": 60}], "events": [{"start": 10, "end": 20, "kind": "apnea"}]}})
            feature = {"recordingId": rid, "file": rid + ".npy", "sha256": "c" * 64, "blockStartsSeconds": [0]}
            self.features["recordings"].append(feature)
            if split != "holdout":
                self.write(i, np.full((1, 12, 768), i, dtype="<f4"))

    def write(self, index, matrix):
        feature = self.features["recordings"][index]
        file = self.directory / feature["file"]
        np.save(file, matrix)
        feature["sha256"] = hashlib.sha256(file.read_bytes()).hexdigest()

    def run_prep(self):
        return p.prepare(self.clinical, self.features, self.directory)

    def test_prep_without_holdout_file(self):
        result = self.run_prep()
        self.assertEqual(result["train"]["positiveWindows"], 2)
        self.assertNotIn("positiveWindows", result["holdout"])

    def test_split_leakage(self):
        self.clinical["recordings"][2]["householdId"] = "h0"
        with self.assertRaises(ValueError): self.run_prep()

    def test_checksum(self):
        self.features["recordings"][0]["sha256"] = "f" * 64
        with self.assertRaises(ValueError): self.run_prep()

    def test_shape(self):
        self.write(0, np.zeros((1, 11, 768), dtype="<f4"))
        with self.assertRaises(ValueError): self.run_prep()

    def test_nonfinite(self):
        self.write(0, np.full((1, 12, 768), np.nan, dtype="<f4"))
        with self.assertRaises(ValueError): self.run_prep()

    def test_rights(self):
        self.clinical["recordings"][0]["consent"]["clinicalResearchAuthorized"] = False
        with self.assertRaises(ValueError): self.run_prep()

    def test_pinned_sha(self):
        self.features["astSha256"] = "0" * 64
        with self.assertRaises(ValueError): self.run_prep()

    def test_unscorable(self):
        self.clinical["recordings"][0]["reference"]["scorable"][0]["end"] = 55
        with self.assertRaises(ValueError): self.run_prep()

    def test_masks(self):
        self.features["physicalFields"] = list(p.PHYSICAL)
        for i in range(2):
            a = np.zeros((1, 12, 776), dtype="<f4")
            a[:, :, :768] = i
            self.write(i, a)
        self.assertEqual(self.run_prep()["calibration"]["positiveWindows"], 2)
        a[:, :, 768] = 1  # missing measurement with nonzero imputation
        self.write(1, a)
        with self.assertRaises(ValueError): self.run_prep()

    def test_calibration_fixed_grid_and_holdout_refusal(self):
        row = {"split": "calibration", "analyzed": [(0, 60)], "events": [(10, 20)], "probabilities": [[.1, .1, .9, .9, .1, .1, .8, .1, .1, .1, .1, .1]]}
        result = p.select_calibration_threshold([row], .9, 0)
        self.assertEqual(result["threshold"], .9)
        self.assertEqual(result["falseEventsPerHour"], 0)
        with self.assertRaises(ValueError): p.select_calibration_threshold([{**row, "split": "holdout"}], .9, 0)
        self.assertIsNone(p.select_calibration_threshold([{**row, "probabilities": [[0] * 12]}], .9, 0))
        self.assertIsNone(p.select_calibration_threshold([{**row, "probabilities": [[1] * 12]}], .9, 0))


if __name__ == "__main__": unittest.main()
