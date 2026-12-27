# Responsive QA matrix

The harness in `tests/responsive/` exercises **50 CSS viewport profiles**: 28 native-mobile shell mocks, eight mobile web profiles and 14 desktop web profiles. Includes legacy iPhone 320×480/568, 375×667, tall iPhones, narrow budget Android and foldable outer/inner displays, tablets, landscape, desktop 768×640 through ultrawide 3440×1440, text enlargement (125–200%) and effective viewport sizes for desktop zoom (125–200%). It is a regression test, not a physical-device certification.

## Run locally

Build the frontend first using the repository's existing `npm run build`; the harness serves `out/` itself over random loopback port. Use a QA machine with Playwright and Google Chrome already installed. No browser/dependency download occurs automatically. `PLAYWRIGHT_MODULE` optionally points to an existing absolute local Playwright module directory; otherwise the harness tries the project installation, then the existing local QA tools. Use Node 24.

```sh
node tests/responsive/matrix.mjs --list
node tests/responsive/matrix.mjs --engine chrome,webkit,firefox
node tests/responsive/matrix.mjs --engine chrome --profile iphone-se-1-320x568 --profile desktop-1440x900 --screenshots
```

Each engine starts once; fresh browser context per profile, one at a time. Reports and synthetic screenshots are stored in ignored `.qa/responsive-matrix/<run-id>/`, with a `summary.json` plus each case's `result.json`. Exit nonzero on any FAIL/BLOCKED or no PASS. Missing engines = UNSUPPORTED, unsupported emulation features = PARTIAL, explicitly separate from PASS. Default engines: Chrome and WebKit; Firefox optional.

## Assertions and boundaries

- Fresh isolated browser storage; only local synthetic two-night fixture, silent PCM and fabricated peaks/labels. No real recording, user files, or model upload. Requests other than local GET/HEAD are blocked, no external network, no microphone, no native IPC except simulated recorder status. Native start action is never clicked. Web start CTA tests only the alarm-preparation dialog and Escape cancellation, never recording.
- Onboarding, visible and unobscured primary recording action, native bottom tabs/desktop sidebar, history and diary navigation, empty states, filters, synthetic night detail, timeline zoom keyboard interaction, speaker filter, time fields, settings and Tab/Escape, no horizontal document/container overflow, touch targets, console/page errors. Capture initial CTA clipping before scrolling; measure against the bottom navigation edge rather than merely viewport bottom.
- Actual CSS `env(safe-area-inset-*)` is verified when Chrome CDP supports safe-area override. Other engines report that portion separately. Font stress doubles actual computed text on relevant elements; this is a diagnostic CSS stress layer, not native Dynamic Type or actual browser zoom. Effective zoom profiles use smaller CSS viewports.
- Native mobile is a controlled Tauri shell mock; actual WKWebView, Android WebView, WebView2, GTK/WebKit and OS audio/storage/keyboard/system UI require independent native-device/platform runs. Browser host OS and engine are recorded; a Mac Chrome result cannot certify Windows/Linux/iOS/Android native applications.

## Initial baseline 2026-12-27

Targeted Chrome on macOS, existing exported frontend before this responsive CSS patch (checkout `8a74c48`, `out/index.html` SHA-256 `b7a4bbaa4f2e5ae38909bc107fdfc7e7a8d5e2f89a78eb03106bfa0314d87822`). Evidence run `66d0938a-3d20-44c2-878d-8d539a90ac07`: 3 PASS, 1 FAIL, 457 assertions. Desktop 1440×900, web Android 360×800, native-shell iPhone 12 390×844 passed. Native-shell iPhone SE 320×568 failed initial CTA bounds: y=413.64, h=190, bottom=603.64 >568; reachable after scrolling. No real microphone/network access. New CSS compact layout is not yet browser-verified, and full 50-profile/every-engine execution is pending the unified build. Managed WebKit and Firefox are not installed on this Mac; do not claim those engines pass.

## Cross-OS browser CI

Manually dispatch **Responsive browser QA (cross-OS)** (`.github/workflows/responsive-qa.yml`) from the intended development branch. The matrix runs on Ubuntu 24.04, Windows and macOS hosted runners, independently and without fail-fast. Each job builds and verifies the public-safe frontend, installs exactly Playwright 1.66.0 into runner temporary tooling (not the project lockfile), installs official Chrome/WebKit/Firefox, then exercises all 50 profiles per engine sequentially. A failure/blocked check fails the job. Synthetic PNG/JSON evidence is retained for seven days, including failure evidence; no frontend, model, installer, release or real recordings are uploaded. Report UNSUPPORTED/PARTIAL separately; browser CI does not replace native OS/device testing.

## Follow-up responsive regression fixes

Full original Chrome matrix `dc379198-1e69-4aa1-9b07-9afb28965ca8` found 10 failing profiles (short portrait, landscape, large text, narrow desktop). Root causes included the normal onboarding-success notice shifting the initial CTA, fixed-size text/card layouts, intrinsic grid minimum widths, nowrap player timestamps, fixed-height controls and a sticky header obscuring the center after automatic scrolling. The revised test verifies dismissal of the onboarding notice separately; it still verifies the clean initial CTA for ordinary portrait, and full visibility after scrolling plus actual hit testing for short landscape or enlarged text. No force clicks or ignored overflow. Overflow reports now include measured descendant offenders. An independent synthetic ready-night check measures the morning check-in button's separation from the subsequent heading on both overview/record surfaces (minimum 12 CSS px), wrapping and touch target; baseline `8e59b176-2d35-4afc-986e-08a4e4c792da` showed 0 px in all four cases, the dedicated class produced 16 px and preserved wrapped content.

Final targeted baseline on local macOS Chrome, exported `out/index.html` SHA-256 `ea6f3f3d440e0ab7da62264134bc37b3e6e4070e76cd4338a24743d331a6ce2d`: `fa31e295-a12d-4cfe-a180-e6ef78b677fd` verified five narrow/mobile text profiles PASS; remaining web stress sticky-header case corrected with ordinary centered scroll and repeated hit assertion. `09e33f61-1691-4fad-a33b-90ece0fc0c02` verified seven profiles PASS / 923 assertions including all three native-shell phone landscapes, web landscape, web 320×568 200% text, desktop minimum 768×640 and desktop 1440×900. Complete new 50-profile run must still be recorded independently; no native platform/browser claim beyond actual run.
