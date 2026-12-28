# Synthetic lifecycle and print proof

**QA-only** Chromium fixture, no production route or app behavior change.
The `Synthetic browser lifecycle and print proof` workflow runs only on
`feat/mobile-local` after a change to this exact workflow or the reviewed
`run-request.json` marker (manual dispatch is also branch-guarded). The marker
pins the entire `src` Git tree, package/lock and TypeScript config to the
reviewed d713 source; the runner verifies actual checkout commit, source pins
and clean source/proof paths before any browser execution. An unrelated native
QA-only commit can therefore reuse this source pin; it is not falsely labelled
as the earlier commit. Updates to the marker require independent review. No training scripts, model weights, user recordings,
accounts or health data, native permissions, real print dialogs, or actual
file export. The fixture bundles the actual private-beta contribution and night
print components plus their production styles using the project lock. Only the
fixture runs; no pages or files are read from a live user browser.

## Genuine restoration

Playwright 1.66.0 Chromium launches with `chromiumSandbox: true`. The only
ignored default flag is `--disable-back-forward-cache`; this restores Chromium's
normal feature behavior rather than forcing an entry eligible. Fresh isolated
contexts block service workers, downloads and all non-loopback requests; the
loopback fixture sets strict CSP including `connect-src 'none'`. Only localhost
GET/HEAD, local blob playback and generated fixture assets are allowed.

Two separate contexts test reviewed preview/consent and one-time key lifecycle.
The component receives one second of synthetic silence via the existing callback;
playback is muted and awaited through the actual media `ended` state. The actual
component encrypts that synthetic clip locally, but the injected save callback
only increments a synthetic counter and discards the blob. No archive is written.

Navigate to a separate same-origin document, then actual `goBack`. PASS requires
same document sentinel and genuine `pagehide.persisted` and `pageshow.persisted`
true; a new document, absent event or cache eviction is BLOCKED, never PASS.
The later observer checks that preview, consent, label and key were cleared
synchronously on pagehide, and remain cleared after pageshow; prior saved receipt
presence is preserved only in the key scenario. URL revocation is observed by
forwarding the original native method. No actual key, receipt ID, token, blob URL,
audio or page screenshot is saved. Diagnostic reasons are bounded Chromium reason
codes only. Never dispatch fake lifecycle events or weaken cache/safety settings
to produce a passing result.

## Print PDF

Synthetic repeated civil hour in `America/New_York` exercises actual `PrintNightReportButton`.
A no-op `window.print` guard prevents the OS dialog, while Chromium renders the
actual print CSS and generates an A4 PDF **in memory only**. At 320 and 1280 CSS
viewport widths, period/import and the 60-second rhythm interval must preserve
both offsets, source-zone uncertainty and medical limitations. Poppler verifies
exact extracted text, no synthetic private markers, and all word bounding boxes
within physical page bounds. This checks text/word geometry, not all visual
properties (e.g. overlapping words); does not claim native print or iOS/Android
WebView evidence. No PDF, trace, screenshot, archive or raw data is uploaded.

Only `.qa/browser-lifecycle-print-proof/summary.json` is uploaded, with Boolean
checks, bounded counts, fixed status and reason codes. Any FAIL or BLOCKED exits
nonzero. Browser dependencies use pinned Playwright and project lock. No retry
or `continue-on-error` suppression; use separate native QA for real devices.

## R3 diagnostic-only follow-up

The first hosted run was BLOCKED at Chromium launch after successful source pin,
fixture bundle, loopback and official browser installation. No browser case ran.
R3 preserves all launch options, checks and sandbox protection. A fixed diagnostic
category may distinguish explicit sandbox, executable/dependency, timeout and process
exit errors; unknown stays unknown. It never writes raw error text, stack, paths,
command lines or environment contents. Classification is a routing hint, not proof
of the underlying host cause. Any supported host/browser setup change requires
separate review; no weakening of the sandbox or OS security policy to obtain PASS.

## R4 official Chrome Stable host route

The R3 hosted run reported `sandbox-unavailable` before any browser cases. R4
uses Playwright's documented `channel: "chrome"` with the preinstalled official
Chrome Stable. It does not install a different browser. Source pin checks precede
a read-only host gate: Linux non-root process, root-owned non-writable executable
and parents, installed `google-chrome-stable` package/ownership and exact version,
root-owned package-owned existing Ubuntu `/etc/apparmor.d/chrome` profile with the
exact executable and `userns` rule, enabled AppArmor and system userns restriction,
and the actually loaded profile. If necessary the hosted runner reads the kernel
profile list using a fixed read-only command. No sysctl or profile changes.

After launch with the same sandbox options, the actual browser version must
match the package binary. A separate fresh context checks Chrome's internal
`chrome://sandbox` adequacy indicator; only Boolean proof is retained. The official
Chrome implementation requires first-layer and seccomp-BPF protection for that
indicator. The sandbox proof is mandatory before any of the four existing
synthetic BFCache/PDF cases, whose assertions are unchanged. Any missing host
prerequisite, launch or runtime sandbox confirmation is BLOCKED, never a fallback.

Primary references: [Ubuntu 24.04 release notes](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions),
[Chromium AppArmor guidance](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md),
[Chromium sandbox status implementation](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/ui/webui/sandbox/sandbox_internals_ui.cc),
[Playwright browsers](https://playwright.dev/docs/browsers). Host availability is
only proven by the actual workflow run.
