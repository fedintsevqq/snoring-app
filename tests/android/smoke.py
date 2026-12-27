#!/usr/bin/env python3
"""Read-only-profile Android UI smoke journey for the dedicated synthetic AVD."""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid
import xml.etree.ElementTree as ET

PACKAGE = "net.xrapa.hrapanet"
AVD = "Xrapa-QA-ARM64"
NAV = "Основная мобильная навигация"
TABS = ("Сегодня", "Запись", "История", "Динамика", "Настройки")
PAGE_HEADERS = {
    "Сегодня": "Сегодня",
    "Запись": "Запись ночи",
    "История": "История",
    "Динамика": "Динамика",
    "Настройки": "Настройки",
}
VOX_TOGGLE = "Как я помогаю"
VOX_EMPTY = "После записи я помогу разобраться в акустической картине и дневнике сна."
VOX_DISCLAIMER = ("Вокс объясняет локальные акустические наблюдения и записи дневника. "
                  "Это не диагноз, не оценка риска апноэ и не замена консультации врача.")
VOX_LOCAL = "На вашем устройстве · Не медицинская диагностика"
HISTORY_EMPTY = "Ваша история начнётся с первой ночи"


class Failure(RuntimeError):
    """A clear, fail-closed test outcome."""


@dataclass(frozen=True)
class Bounds:
    left: int
    top: int
    right: int
    bottom: int

    @classmethod
    def parse(cls, value: str) -> "Bounds":
        match = re.fullmatch(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", value)
        if not match:
            raise Failure("Malformed AX bounds")
        return cls(*(int(x) for x in match.groups()))

    @property
    def visible(self) -> bool:
        return self.right > self.left and self.bottom > self.top

    def contains(self, other: "Bounds") -> bool:
        return (other.visible and self.left <= other.left < other.right <= self.right
                and self.top <= other.top < other.bottom <= self.bottom)

    @property
    def center(self) -> tuple[int, int]:
        if not self.visible:
            raise Failure("Zero-size AX element")
        return ((self.left + self.right) // 2, (self.top + self.bottom) // 2)


def bounds(node: ET.Element) -> Bounds:
    return Bounds.parse(node.get("bounds", ""))


def labels(node: ET.Element) -> set[str]:
    return {node.get("text", ""), node.get("content-desc", "")} - {""}


def parse_tree(xml: bytes) -> ET.Element:
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise Failure("Invalid uiautomator XML") from exc
    if root.tag != "hierarchy":
        raise Failure("Expected uiautomator hierarchy")
    return root


def safe_area(tree: ET.Element) -> tuple[Bounds, list[str]]:
    roots = [node for node in tree.findall("node")
             if node.get("package") == PACKAGE and bounds(node).visible]
    if len(roots) != 1:
        raise Failure("No unique foreground app frame (wrong app, dialog or empty AX)")
    frame = bounds(roots[0])
    left, top, right, bottom = frame.left, frame.top, frame.right, frame.bottom
    seen = []
    for node in tree.iter("node"):
        resource = node.get("resource-id")
        if resource not in ("android:id/navigationBarBackground", "android:id/statusBarBackground"):
            continue
        bar = bounds(node)
        if not bar.visible:
            continue
        seen.append(resource)
        if bar.right <= left or bar.left >= right or bar.bottom <= top or bar.top >= bottom:
            continue
        if bar.left <= left and bar.right >= right:
            if bar.top <= top:
                top = max(top, bar.bottom)
            elif bar.bottom >= bottom:
                bottom = min(bottom, bar.top)
            else:
                raise Failure("Unexpected interior full-width system bar")
        elif bar.top <= top and bar.bottom >= bottom:
            if bar.left <= left:
                left = max(left, bar.right)
            elif bar.right >= right:
                right = min(right, bar.left)
            else:
                raise Failure("Unexpected interior full-height system bar")
        else:
            raise Failure("System-bar geometry cannot be proven safe")
    # Native inset layout may omit system bar AX nodes. The outer native WebView
    # is the measured content viewport; its nested virtual document may extend
    # a pixel or two beyond the actual drawable surface.
    def outer_webviews(node: ET.Element):
        if (node.get("package") == PACKAGE
                and node.get("class") == "android.webkit.WebView"
                and bounds(node).visible):
            yield node
            return
        for child in node.findall("node"):
            yield from outer_webviews(child)

    webviews = list(outer_webviews(roots[0]))
    if webviews:
        if len(webviews) != 1:
            raise Failure("No unique native WebView safe viewport")
        web = bounds(webviews[0])
        if not frame.contains(web):
            raise Failure("Native WebView extends beyond app frame")
        if len(set(seen)) < 2 and web == frame:
            raise Failure("No inset WebView or complete system-bar safe viewport")
        left, top = max(left, web.left), max(top, web.top)
        right, bottom = min(right, web.right), min(bottom, web.bottom)
    elif len(set(seen)) < 2:
        raise Failure("No native WebView or complete system-bar safe viewport")
    result = Bounds(left, top, right, bottom)
    if not result.visible:
        raise Failure("System bars leave no safe viewport")
    return result, sorted(set(seen))


def matching(tree: ET.Element, label: str, *, clickable: bool = False,
             class_name: str | None = None) -> list[ET.Element]:
    return [node for node in tree.iter("node")
            if node.get("package") == PACKAGE and label in labels(node)
            and (not clickable or node.get("clickable") == "true")
            and (class_name is None or node.get("class") == class_name)]


def unique_visible(tree: ET.Element, label: str, *, clickable: bool = False,
                   class_name: str | None = None,
                   scope: ET.Element | None = None) -> ET.Element:
    safe, _ = safe_area(tree)
    candidates = [n for n in matching(tree if scope is None else scope, label,
                                     clickable=clickable, class_name=class_name)
                  if bounds(n).visible]
    if len(candidates) != 1:
        raise Failure(f"Expected one visible AX locator {label!r}, found {len(candidates)}")
    node = candidates[0]
    if not safe.contains(bounds(node)):
        raise Failure(f"Locator {label!r} overlaps system bar or app viewport")
    if clickable and node.get("enabled") != "true":
        raise Failure(f"Locator {label!r} is disabled")
    return node


def destination_header(tree: ET.Element, tab: str) -> ET.Element:
    if tab not in PAGE_HEADERS:
        raise Failure("Unknown mobile destination")
    return unique_visible(tree, PAGE_HEADERS[tab], class_name="android.widget.TextView")


def nav_nodes(tree: ET.Element) -> dict[str, ET.Element]:
    nav = unique_visible(tree, NAV)
    result = {label: unique_visible(tree, label, clickable=True,
                                   class_name="android.widget.Button", scope=nav)
              for label in TABS}
    # Buttons must be distinct and ordered, not merely a matching unrelated header.
    boxes = [bounds(result[label]) for label in TABS]
    for previous, current in zip(boxes, boxes[1:]):
        if previous.right > current.left:
            raise Failure("Mobile tab bounds overlap")
    return result


def verify_identity(serial: str, state: str, avd_output: str, qemu: str) -> None:
    if not re.fullmatch(r"emulator-\d+", serial):
        raise Failure("Refusing a physical or non-emulator adb serial")
    if state.strip() != "device":
        raise Failure("Explicit emulator serial is not online")
    lines = [line.strip() for line in avd_output.splitlines() if line.strip()]
    if lines not in ([AVD], [AVD, "OK"]) or qemu.strip() != "1":
        raise Failure("Refusing an emulator other than the dedicated synthetic Xrapa-QA-ARM64 AVD")


class Runner:
    def __init__(self, adb: str, serial: str, output: Path):
        if not re.fullmatch(r"emulator-\d+", serial):
            raise Failure("Refusing a physical or non-emulator adb serial")
        self.adb, self.serial, self.output = adb, serial, output
        self.token = uuid.uuid4().hex
        self.latest: bytes | None = None

    def command(self, *args: str, timeout: float = 20) -> bytes:
        try:
            result = subprocess.run([self.adb, "-s", self.serial, *args],
                                    capture_output=True, timeout=timeout, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise Failure("adb unavailable or command timed out") from exc
        if result.returncode:
            # Do not echo arbitrary device output, profile values or file paths.
            raise Failure(f"adb {args[0]} failed ({result.returncode})")
        return result.stdout

    def identity(self) -> None:
        state = self.command("get-state").decode("utf-8", "replace")
        avd = self.command("emu", "avd", "name").decode("utf-8", "replace")
        qemu = self.command("shell", "getprop", "ro.kernel.qemu").decode("utf-8", "replace")
        verify_identity(self.serial, state, avd, qemu)

    def tree(self) -> ET.Element:
        self.identity()
        self.latest = None
        remote = f"/data/local/tmp/xrapa-qa-{self.token}.xml"
        # Only our uniquely named temporary diagnostic file, never app data.
        try:
            self.command("shell", "uiautomator", "dump", remote)
            self.latest = self.command("exec-out", "cat", remote)
        finally:
            self.command("shell", "rm", "-f", remote)
        return parse_tree(self.latest)

    def wait(self, assertion, seconds: float = 15):
        deadline = time.monotonic() + seconds
        last = "AX data unavailable"
        while True:
            try:
                return assertion(self.tree())
            except Failure as exc:
                last = str(exc)
            if time.monotonic() >= deadline:
                raise Failure(last)
            time.sleep(0.25)

    def tap(self, tree: ET.Element, node: ET.Element) -> None:
        if not safe_area(tree)[0].contains(bounds(node)):
            raise Failure("Refusing to tap outside safe area")
        if node.get("enabled") != "true" or node.get("clickable") != "true":
            raise Failure("Refusing to tap disabled/non-clickable element")
        # The harness never touches record, settings fields, permissions or exports.
        if not labels(node).intersection((*TABS, VOX_TOGGLE, "Ночи")):
            raise Failure("Tap not on the smoke journey's allowlist")
        x, y = bounds(node).center
        self.identity()
        self.command("shell", "input", "tap", str(x), str(y))

    def navigate(self, label: str) -> None:
        tree, node = self.wait(lambda t: (t, nav_nodes(t)[label]))
        self.tap(tree, node)
        self.wait(lambda t: destination_header(t, label))

    def scroll_to(self, label: str, clickable: bool = False, direction: str = "down"):
        # Observe actual safe viewport and nav bounds for every swipe; no hardcoded coordinates.
        last = "Locator not visible"
        for _ in range(7):
            tree = self.tree()
            try:
                return tree, unique_visible(tree, label, clickable=clickable)
            except Failure as exc:
                last = str(exc)
            safe, _ = safe_area(tree)
            nav = unique_visible(tree, NAV)
            top = safe.top + (safe.bottom - safe.top) // 5
            bottom = min(bounds(nav).top, safe.bottom) - (safe.bottom - safe.top) // 12
            if bottom - top < 100:
                raise Failure("No safe scroll region above the tab bar")
            x = (safe.left + safe.right) // 2
            self.identity()
            start, end = (bottom, top) if direction == "down" else (top, bottom)
            self.command("shell", "input", "swipe", str(x), str(start), str(x), str(end), "350")
            time.sleep(0.3)
        raise Failure(last)

    def precondition(self):
        def verify(tree):
            if not matching(tree, NAV):
                raise Failure("Dedicated empty QA profile must be open after manually choosing "
                              "«Пропустить» on onboarding. Blank AX is not permission to guess coordinates.")
            return nav_nodes(tree)
        self.wait(verify, seconds=12)

    def record(self):
        self.navigate("Запись")
        self.wait(lambda t: unique_visible(t, "Начать запись", clickable=True,
                                           class_name="android.widget.Button"))
        # Do not press Start or change permissions.

    def history(self):
        self.navigate("История")
        tree = self.tree()
        if not matching(tree, HISTORY_EMPTY):
            # History may reopen on the diary subtab; the only safe fallback is its explicit Nights button.
            node = unique_visible(tree, "Ночи", clickable=True, class_name="android.widget.Button")
            self.tap(tree, node)
        tree = self.wait(lambda t: (unique_visible(t, HISTORY_EMPTY), t)[1])
        if matching(tree, "Открыть запись"):
            raise Failure("Expected the dedicated empty history; no recording may be opened")

    def vox(self):
        self.navigate("Сегодня")
        tree, node = self.scroll_to(VOX_TOGGLE, clickable=True)
        if matching(tree, VOX_EMPTY):
            self.tap(tree, node)
            self.wait(lambda t: self.assert_absent(t, VOX_EMPTY))
            tree, node = self.scroll_to(VOX_TOGGLE, clickable=True)
        self.tap(tree, node)
        self.scroll_to(VOX_EMPTY)
        self.scroll_to(VOX_DISCLAIMER)
        self.scroll_to(VOX_LOCAL)
        self.evidence("vox-expanded")
        tree, node = self.scroll_to(VOX_TOGGLE, clickable=True, direction="up")
        self.tap(tree, node)
        self.wait(lambda t: self.assert_absent(t, VOX_EMPTY))
        self.wait(lambda t: self.assert_absent(t, VOX_DISCLAIMER))
        self.scroll_to(VOX_LOCAL)

    @staticmethod
    def assert_absent(tree: ET.Element, label: str):
        if matching(tree, label):
            raise Failure(f"Unexpected AX element {label!r}")

    def evidence(self, step: str, strict: bool = True) -> dict:
        self.identity()
        notes: dict = {}
        try:
            tree = self.tree()
            area, bars = safe_area(tree)
            notes["safe_area"] = area.__dict__
            notes["system_bars_observed"] = bars
        except Failure as exc:
            notes["ax_error"] = str(exc)
            if self.latest is None:
                raise Failure("Cannot save screenshot without a fresh foreground app AX tree") from exc
            tree = parse_tree(self.latest)
            if not any(n.get("package") == PACKAGE for n in tree.findall("node")):
                raise Failure("Refusing evidence from another foreground app") from exc
        if self.latest:
            (self.output / f"{step}.xml").write_bytes(self.latest)
        raw = self.command("exec-out", "screencap", "-p")
        if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise Failure("Screenshot is not PNG")
        (self.output / f"{step}.png").write_bytes(raw)
        if strict and "ax_error" in notes:
            raise Failure(f"Evidence AX check failed: {notes['ax_error']}")
        return notes

    def run(self) -> int:
        steps = [
            ("precondition-tabs-insets", self.precondition),
            ("history-empty", self.history),
            ("record-start-visible-no-mic", self.record),
            ("trends", lambda: self.navigate("Динамика")),
            ("settings", lambda: self.navigate("Настройки")),
            ("today-vox-disclosure", self.vox),
        ]
        records = []
        failed = False
        for name, action in steps:
            row = {"id": name, "status": "SKIPPED" if failed else "PASS"}
            if not failed:
                try:
                    action()
                    row["evidence"] = self.evidence(name)
                except Failure as exc:
                    failed = True
                    row["status"], row["reason"] = "FAIL", str(exc)
                    try:
                        row["evidence"] = self.evidence(name, strict=False)
                    except Failure as evidence_error:
                        row["evidence_error"] = str(evidence_error)
            records.append(row)
            self.report(records)
        return 1 if failed else 0

    def report(self, records: list[dict]) -> None:
        summary = {"avd": AVD, "serial": self.serial,
                   "synthetic_empty_profile": True, "steps": records}
        (self.output / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--adb", default=shutil.which("adb") or str(Path.home()/"Library/Android/sdk/platform-tools/adb"))
    parser.add_argument("--synthetic-empty-profile", action="store_true", required=True,
                        help="Confirm dedicated disposable QA AVD has no personal/profile/recording data")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    base = (repo/".qa"/"android-smoke").resolve()
    if not base.is_relative_to(repo/".qa"):
        parser.error("QA output must be inside ignored repository .qa")
    output = base / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:8])
    try:
        runner = Runner(args.adb, args.serial, output)
        runner.identity()  # refuse wrong devices before creating evidence or issuing input
        output.mkdir(parents=True, exist_ok=False)
        result = runner.run()
    except Failure as exc:
        parser.exit(1, f"Android QA refused: {exc}\n")
    print(f"Android smoke report: {output / 'report.json'}")
    return result


if __name__ == "__main__":
    raise SystemExit(main())
