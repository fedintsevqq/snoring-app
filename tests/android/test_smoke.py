"""Offline parser and identity tests; no subprocess/ADB/emulator interactions."""
import unittest
import xml.etree.ElementTree as ET

from smoke import (
    AVD, PACKAGE, NAV, TABS, Bounds, Failure, matching, nav_nodes, parse_tree,
    destination_header,
    safe_area, unique_visible, verify_identity,
)


def add(parent, *, label="", description="", box="[0,0][0,0]",
        clickable=False, enabled=True, resource="", class_name="android.view.View",
        package=PACKAGE):
    return ET.SubElement(parent, "node", {
        "text": label, "content-desc": description, "bounds": box,
        "clickable": str(clickable).lower(), "enabled": str(enabled).lower(),
        "resource-id": resource, "class": class_name, "package": package,
    })


def fixture(overlap=False, status=True, navbar=True, webview=False):
    tree = ET.Element("hierarchy", rotation="0")
    frame = add(tree, box="[0,0][1080,2340]")
    content = frame
    if webview:
        content = add(frame, box="[0,136][1080,2208]", class_name="android.webkit.WebView")
        content = add(content, box="[0,136][1080,2210]", class_name="android.webkit.WebView")
    # Mirrors observed WebView AX: same header label is not a navigation button.
    add(content, label="Сегодня", box="[24,199][165,246]" if webview else "[24,80][165,130]", class_name="android.widget.TextView")
    nav_top, nav_bottom = (2134, 2318) if overlap else (1990, 2190)
    nav = add(content, label=NAV, box=f"[33,{nav_top}][1050,{nav_bottom}]")
    for idx, label in enumerate(TABS):
        start = 46 + 198 * idx
        add(nav, label=label, box=f"[{start},{nav_top+15}][{start+196},{nav_bottom-15}]",
            clickable=True, class_name="android.widget.Button")
    if navbar:
        add(frame, resource="android:id/navigationBarBackground", box="[0,2208][1080,2340]")
    if status:
        add(frame, resource="android:id/statusBarBackground", box="[0,0][1080,66]")
    return tree, frame, nav


class SmokeTests(unittest.TestCase):
    def test_expected_identity(self):
        verify_identity("emulator-5554", "device", AVD + "\nOK\n", "1")

    def test_physical_serial_rejected(self):
        with self.assertRaises(Failure):
            verify_identity("device-123", "device", AVD, "1")

    def test_wrong_avd_rejected(self):
        with self.assertRaises(Failure):
            verify_identity("emulator-5554", "device", "Other-AVD\nOK", "1")

    def test_non_qemu_rejected(self):
        with self.assertRaises(Failure):
            verify_identity("emulator-5554", "device", AVD, "0")

    def test_offline_rejected(self):
        with self.assertRaises(Failure):
            verify_identity("emulator-5554", "offline", AVD, "1")

    def test_deceptive_avd_prefix_rejected(self):
        with self.assertRaises(Failure):
            verify_identity("emulator-5554", "device", AVD + "-copy", "1")

    def test_malformed_bounds(self):
        with self.assertRaises(Failure):
            Bounds.parse("[0,0][x,20]")

    def test_zero_bounds_never_visible(self):
        self.assertFalse(Bounds.parse("[0,0][0,0]").visible)

    def test_parse_rejects_non_hierarchy(self):
        with self.assertRaises(Failure):
            parse_tree(b"<screen/>")

    def test_parse_rejects_malformed_xml(self):
        with self.assertRaises(Failure):
            parse_tree(b"<hierarchy>")

    def test_safe_viewport_excludes_observed_system_bars(self):
        tree, _, _ = fixture()
        area, seen = safe_area(tree)
        self.assertEqual(area, Bounds(0, 66, 1080, 2208))
        self.assertEqual(len(seen), 2)

    def test_missing_status_bar_is_reported_not_invented(self):
        tree, _, _ = fixture(status=False, webview=True)
        area, seen = safe_area(tree)
        self.assertEqual(area.top, 136)
        self.assertEqual(seen, ["android:id/navigationBarBackground"])

    def test_missing_system_bars_do_not_get_assumed_geometry(self):
        tree, _, _ = fixture(status=False, navbar=False)
        with self.assertRaisesRegex(Failure, "safe viewport"):
            safe_area(tree)

    def test_missing_bars_use_outer_native_webview_not_virtual_inner(self):
        tree, _, _ = fixture(status=False, navbar=False, webview=True)
        self.assertEqual(safe_area(tree), (Bounds(0,136,1080,2208), []))
        self.assertEqual(list(nav_nodes(tree)), list(TABS))

    def test_missing_bars_webview_clipping_rejected(self):
        tree, _, _ = fixture(overlap=True, status=False, navbar=False, webview=True)
        with self.assertRaisesRegex(Failure, "overlaps system bar or app viewport"):
            nav_nodes(tree)

    def test_multiple_independent_webviews_rejected(self):
        tree, frame, _ = fixture(status=False, navbar=False, webview=True)
        add(frame, box="[0,136][1080,2208]", class_name="android.webkit.WebView")
        with self.assertRaises(Failure):
            safe_area(tree)

    def test_destination_headers_match_actual_page_titles(self):
        tree, frame, _ = fixture()
        for tab, title in zip(TABS, ("Сегодня", "Запись ночи", "История", "Динамика", "Настройки")):
            if tab != "Сегодня":
                add(frame, label=title, box="[24,199][225,246]", class_name="android.widget.TextView")
            self.assertIn(title, destination_header(tree, tab).get("text"))
        with self.assertRaises(Failure):
            destination_header(tree, "unknown")


    def test_ambiguous_package_root_rejected(self):
        tree, _, _ = fixture()
        add(tree, box="[0,0][1080,2340]")
        with self.assertRaises(Failure):
            safe_area(tree)

    def test_wrong_foreground_package_rejected(self):
        tree = ET.Element("hierarchy")
        add(tree, package="com.android.settings", box="[0,0][1080,2340]")
        with self.assertRaises(Failure):
            safe_area(tree)

    def test_blank_onboarding_ax_no_tab_guess(self):
        tree = ET.Element("hierarchy")
        add(tree, box="[0,0][1080,2340]")
        with self.assertRaises(Failure):
            nav_nodes(tree)

    def test_nav_scopes_duplicate_header(self):
        tree, _, _ = fixture()
        self.assertEqual(list(nav_nodes(tree)), list(TABS))
        self.assertEqual(len(matching(tree, "Сегодня")), 2)

    def test_nav_system_bar_overlap_is_rejected(self):
        tree, _, _ = fixture(overlap=True)
        with self.assertRaisesRegex(Failure, "overlaps system bar"):
            nav_nodes(tree)

    def test_nav_button_overlap_is_rejected(self):
        tree, _, nav = fixture()
        nav[1].set("bounds", "[150,2005][440,2175]")
        with self.assertRaisesRegex(Failure, "bounds overlap"):
            nav_nodes(tree)

    def test_disabled_button_rejected(self):
        tree, _, nav = fixture()
        nav[0].set("enabled", "false")
        with self.assertRaisesRegex(Failure, "disabled"):
            nav_nodes(tree)

    def test_content_desc_locator(self):
        tree, frame, _ = fixture()
        node = add(frame, description="Как я помогаю", box="[80,500][900,620]", clickable=True)
        self.assertIs(unique_visible(tree, "Как я помогаю", clickable=True), node)

    def test_zero_bounds_ignored(self):
        tree, frame, _ = fixture()
        add(frame, label="Начать запись", clickable=True)
        with self.assertRaisesRegex(Failure, "found 0"):
            unique_visible(tree, "Начать запись", clickable=True)

    def test_duplicate_visible_locator_rejected(self):
        tree, frame, _ = fixture()
        for _ in range(2):
            add(frame, label="Начать запись", box="[80,500][900,620]", clickable=True)
        with self.assertRaisesRegex(Failure, "found 2"):
            unique_visible(tree, "Начать запись", clickable=True)


if __name__ == "__main__":
    unittest.main()
