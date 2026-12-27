import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import numpy as np

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "scripts/snore-training"))
import train_temporal_research as trainer


class TrainerPolicies(unittest.TestCase):
    def test_device_gating_requires_hip_and_bf16(self):
        fake = SimpleNamespace(version=SimpleNamespace(hip=None), cuda=SimpleNamespace(is_available=lambda: True, is_bf16_supported=lambda: True))
        self.assertEqual(trainer.check_device(fake, "cpu"), "cpu")
        with self.assertRaises(ValueError): trainer.check_device(fake, "rocm")
        fake.version.hip = "6.4"
        fake.cuda.is_bf16_supported = lambda: False
        with self.assertRaises(ValueError): trainer.check_device(fake, "rocm")
        fake.cuda.is_bf16_supported = lambda: True
        self.assertEqual(trainer.check_device(fake, "rocm"), "cuda:0")

    def test_output_must_be_exclusive_and_outside_repo(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve()
            repo = base / "repo"
            repo.mkdir()
            good = base / "temporal-head-test"
            self.assertEqual(trainer.output_path(good, repo), good)
            with self.assertRaises(ValueError): trainer.output_path(repo / "temporal-head-test", repo)
            good.mkdir()
            with self.assertRaises(ValueError): trainer.output_path(good, repo)
            link = base / "link"
            link.symlink_to(repo, target_is_directory=True)
            with self.assertRaises(ValueError): trainer.output_path(link / "temporal-head-test", repo)

    def test_train_stats_never_read_calibration_or_holdout(self):
        records = {split: {"split": split, "feature": {"recordingId": split}} for split in ("train", "calibration", "holdout")}
        x = np.zeros((1,12,776), dtype=np.float32)
        x[0, :2, 768] = [2, 4]
        x[0, :2, 772] = 1
        with patch.object(trainer.prep, "open_features", return_value=x) as opened:
            stats = trainer.fit_physical_normalization(records, Path("."), trainer.prep.PHYSICAL)
            self.assertEqual([call.args[1]["recordingId"] for call in opened.call_args_list], ["train"])
        self.assertEqual(stats["counts"], [2, 0, 0, 0])
        self.assertEqual(stats["mean"][0], 3)
        check = x[0].copy()
        check[0,769] = 500
        check[0,773] = 1
        transformed = trainer.transform_block(check, trainer.prep.PHYSICAL, stats)
        self.assertEqual(transformed[0,768], -1)
        self.assertEqual(transformed[1,768], 1)
        self.assertEqual(transformed[0,769], 0)
        self.assertEqual(transformed[0,773], 0)
        self.assertEqual(check[0,769], 500) # original frozen input unchanged

    def test_frozen_dataset_refuses_holdout(self):
        with self.assertRaises(ValueError): trainer.FrozenBlocks({}, Path("."), [], {}, "holdout")

    def test_labels_only_from_expert_events(self):
        row = {"analyzed": [(0,60)], "events": [(10,20)]}
        np.testing.assert_array_equal(trainer.labels_for(row, 0), [0,0,1,1,0,0,0,0,0,0,0,0])

    def test_sampler_deterministic_bounded_unique_epochs(self):
        rows = {str(i): {"split":"train", "analyzed":[(j*60,(j+1)*60) for j in range(3+i)]} for i in range(6)}
        dataset = trainer.FrozenBlocks(rows, Path("."), [], {}, "train")
        a, b = trainer.EpochBlockSampler(dataset), trainer.EpochBlockSampler(dataset)
        first = list(a)
        self.assertEqual(first, list(b))
        self.assertEqual(sorted(first), list(range(len(dataset))))
        second = list(a)
        self.assertEqual(second, list(b))
        self.assertNotEqual(first, second)

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch not installed; run on authorized training host")
    def test_cpu_head_forward_backward_synthetic(self):
        import torch
        torch.manual_seed(trainer.SEED)
        model = trainer.build_head(torch, 776)
        optimizer = torch.optim.AdamW(model.parameters(), lr=3e-4)
        x = torch.zeros(2, 12, 776, dtype=torch.float32)
        y = torch.zeros(2, 12)
        y[:, 2:4] = 1
        logits = model(x)
        self.assertEqual(tuple(logits.shape), (2, 12))
        loss = torch.nn.functional.binary_cross_entropy_with_logits(logits, y)
        loss.backward()
        self.assertTrue(all(torch.isfinite(parameter.grad).all() for parameter in model.parameters() if parameter.grad is not None))
        optimizer.step()
        model.eval()
        with torch.inference_mode():
            self.assertTrue(torch.isfinite(model(x)).all())


if __name__ == "__main__": unittest.main()
