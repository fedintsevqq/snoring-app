import hashlib
import plistlib
import json
from pathlib import Path
import stat
import tempfile
import unittest
import wave
import zipfile

from fixture import seed, validate_archive, executable_receipt


class FixtureTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.container = self.root / "Devices" / "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" / "data" / "Containers" / "Data" / "Application" / "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
        self.container.mkdir(parents=True)

    def write_zip(self, entries):
        path = self.root / "archive.zip"
        with zipfile.ZipFile(path, "w") as archive:
            for name in entries:
                archive.writestr(name, b"test")
        return path

    def test_exact_outer(self):
        validate_archive(self.write_zip(["xrapanet-ios-simulator.zip"]), "outer")

    def test_multiple_outer_rejected(self):
        with self.assertRaises(ValueError):
            validate_archive(self.write_zip(["xrapanet-ios-simulator.zip", "extra"]), "outer")

    def test_inner_app(self):
        validate_archive(self.write_zip(["App.app/Info.plist", "__MACOSX/._App.app"]), "inner")

    def test_unsafe_members(self):
        for name in ("../escape", "/absolute", "App.app/../escape", "App.app/C:/file", "App.app\\escape"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                validate_archive(self.write_zip([name]), "inner")

    def test_case_alias_rejected(self):
        with self.assertRaises(ValueError):
            validate_archive(self.write_zip(["App.app/file", "App.app/FILE"]), "inner")

    def test_symlink_rejected(self):
        path = self.root / "link.zip"
        info = zipfile.ZipInfo("App.app/link")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr(info, "../escape")
        with self.assertRaises(ValueError):
            validate_archive(path, "inner")

    def test_fixture_exact_pcm_and_manifest(self):
        result = seed(self.container, 1)
        session = self.container / "Library" / "Application Support" / "NightRecorder" / result["fixture"]
        self.assertEqual(json.loads((session / "session.json").read_text()), {"state": "recording"})
        self.assertEqual(result["durationMs"], 61300)
        for i, count in enumerate((960000, 20800)):
            with wave.open(str(session / f"{i:04d}.wav"), "rb") as wav:
                self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()), (1, 2, 16000, count))
                self.assertEqual(wav.readframes(count), b"\x00\x00" * count)
        with self.assertRaises(ValueError):
            seed(self.container, 2)

    def test_non_simulator_path_rejected(self):
        with self.assertRaises(ValueError):
            seed(self.root, 1)

    def test_symlinked_storage_rejected(self):
        (self.container / "Library").symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(ValueError):
            seed(self.container, 1)

    def test_cyrillic_executable_and_installed_identity(self):
        apps = []
        for prefix in ("extracted", "installed"):
            app = self.root / prefix / "ХрапаНет.app"
            app.mkdir(parents=True)
            (app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "net.xrapa.hrapanet", "CFBundleExecutable": "ХрапаНет"}))
            (app / "ХрапаНет").write_bytes(b"synthetic executable bytes")
            apps.append(app)
        expected = {"name": "ХрапаНет", "sha256": hashlib.sha256(b"synthetic executable bytes").hexdigest()}
        self.assertEqual(executable_receipt(apps[0]), expected)
        self.assertEqual(executable_receipt(apps[1]), expected)
        (apps[1] / "ХрапаНет").write_bytes(b"different bytes")
        self.assertNotEqual(executable_receipt(apps[1]), expected)

    def test_executable_basename_rejects_traversal_and_control(self):
        app = self.root / "App.app"
        app.mkdir()
        for name in ("../ХрапаНет", "Храпа/Нет", "Храпа\\Нет", "/absolute", "..", ".", "C:foo", "bad\nname", "bad\u202ename", "bad\x00name", "", 42):
            with self.subTest(name=name), self.assertRaises(ValueError):
                (app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "net.xrapa.hrapanet", "CFBundleExecutable": name}, fmt=plistlib.FMT_BINARY))
                executable_receipt(app)

    def test_executable_symlink_and_wrong_bundle_rejected(self):
        app = self.root / "App.app"
        app.mkdir()
        (app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "wrong", "CFBundleExecutable": "App"}))
        with self.assertRaises(ValueError):
            executable_receipt(app)
        (app / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "net.xrapa.hrapanet", "CFBundleExecutable": "App"}))
        target = self.root / "target"
        target.write_bytes(b"not bundled")
        (app / "App").symlink_to(target)
        with self.assertRaises(ValueError):
            executable_receipt(app)

    def test_fixed_supported_runtime(self):
        repo = Path(__file__).resolve().parents[3]
        workflow = (repo / ".github/workflows/ios-native-proof.yml").read_text()
        shell = (repo / "tests/ios/hosted/run-proof.sh").read_text()
        self.assertIn("default: com.apple.CoreSimulator.SimRuntime.iOS-26-2", workflow)
        self.assertIn('[[ "$IOS_RUNTIME" == com.apple.CoreSimulator.SimRuntime.iOS-26-2 ]]', shell)
        self.assertIn('select(.identifier == $runtime and .isAvailable == true)', shell)
        self.assertIn('runtime-availability.json', shell)
        self.assertIn('BLOCKED: requested iOS 26.2 runtime is unavailable', shell)
        self.assertNotIn("iOS-26-3-1", workflow)

    def test_workflow_contract(self):
        repo = Path(__file__).resolve().parents[3]
        workflow = (repo / ".github/workflows/ios-native-proof.yml").read_text()
        shell = (repo / "tests/ios/hosted/run-proof.sh").read_text()
        fetch = (repo / "tests/ios/hosted/fetch-candidate.sh").read_text()
        self.assertIn("workflow_dispatch:", workflow)
        self.assertIn("  push:\n    branches: [feat/mobile-local]\n    paths:\n      - \".github/workflows/ios-native-proof.yml\"\n      - \"tests/ios/hosted/trigger-d713811.json\"", workflow)
        self.assertIn("inputs.runtime || 'com.apple.CoreSimulator.SimRuntime.iOS-26-2'", workflow)
        self.assertIn('cmp "$evidence/extracted-executable.json" "$evidence/installed-executable.json"', shell)
        self.assertIn('simctl get_app_container "$udid" "$bundle" app', shell)
        self.assertNotIn("secrets.", workflow)
        self.assertIn(".skippedTests == 0", shell)
        self.assertIn("keyboard=true, visible dock tabs=0", shell)
        self.assertIn("keyboard=false, visible dock tabs=5", shell)
        self.assertIn('simctl delete "$udid"', shell)
        self.assertNotIn("simctl erase", shell)
        self.assertNotIn("simctl privacy", shell)
        self.assertIn("52214705221", fetch)
        self.assertIn("18018371568", fetch)
        self.assertIn("shasum -a 256 -c -", fetch)


if __name__ == "__main__":
    unittest.main()
