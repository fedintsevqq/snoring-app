# macOS signing and notarization

A macOS DMG intended for distribution must contain a Developer ID-signed, Apple-notarized app. The signed CI and release workflows stop before producing/uploading a distribution DMG if signing or notarization credentials are missing. A separate manual `unsigned_test` mode can create an explicitly unsigned, short-lived development artifact for a developer's own Mac; it is not a safe public installer and may be blocked by Gatekeeper or Chrome. Do not distribute unsigned DMGs or remove quarantine from an unverified download.

## One-time Apple setup

The repository owner needs an Apple Developer Program membership and a **Developer ID Application** certificate with its private key exported as a password-protected PKCS#12 (`.p12`) file. Create an app-specific password for the Apple ID used for notarization. Do not use the Apple ID account password.

Add these repository Actions secrets under **Settings → Secrets and variables → Actions → New repository secret**:

| Secret                       | Value                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | Base64-encoded Developer ID Application `.p12` file, including its private key                 |
| `APPLE_CERTIFICATE_PASSWORD` | Password used to export/import that `.p12` file                                                |
| `APPLE_SIGNING_IDENTITY`     | Exact certificate identity, for example `Developer ID Application: Organization Name (TEAMID)` |
| `APPLE_ID`                   | Apple ID email associated with the developer account                                           |
| `APPLE_PASSWORD`             | Apple app-specific password for notarization                                                   |
| `APPLE_TEAM_ID`              | Apple Developer Team ID                                                                        |

On macOS, a base64 value can be copied directly to the clipboard without printing it to the terminal:

```bash
base64 -i DeveloperID.p12 | pbcopy
```

Paste that value only into the `APPLE_CERTIFICATE` GitHub secret. Never commit the certificate or put any secret value in chat, issue text, workflow logs, or repository files. Rotate/revoke a credential if it is accidentally exposed.

## Build and verification

The **Signed macOS DMG** workflow runs for the Arena branch and can also be started from **Actions → Signed macOS DMG → Run workflow**. The build signs the app, submits it to Apple notarization, signs and notarizes the DMG, staples tickets, and verifies the signatures/tickets before uploading an artifact. The desktop release workflow applies the same gate before publishing macOS installers. If a required secret is absent or verification fails, the workflow stops and uploads no macOS installer.

Only use an artifact from a successful run of the signed workflow. In the run, verify both architecture jobs are successful and download the `*-signed-notarized` artifact. The DMG contains the notarized app; a successful build alone does not test microphone permission or Finder UI behavior on a user's Mac.

## Personal unsigned testing

The **Signed macOS DMG** workflow also has an explicitly acknowledged `unsigned_test` mode for personal testing. It is manual-only, labels artifacts as unsigned, and retains them for three days. Select Apple Silicon or Intel to match the Mac. The artifact includes a checksum and source commit, but neither the checksum nor a successful container check makes it signed, notarized, or safe for general distribution. Use it only for personal testing of this repository's own build; Chrome and Gatekeeper may block it. Do not put these artifacts on the public Releases page.

## A previously downloaded unsigned app

Delete the old downloaded DMG and app. Do not open it, do not run `xattr -d/-r` to bypass Gatekeeper, and do not choose **Open Anyway** for an artifact that macOS calls damaged. A previously built unsigned file cannot be made safe by changing the warning or renaming it; it must be replaced with a newly signed and notarized build.

Notarization addresses macOS Gatekeeper. Chrome Safe Browsing uses its own reputation checks and may still show a warning for a new or uncommon download; code signing/notarization does not guarantee an immediate reputation change. Publish downloads from the official repository/release and include SHA-256 checksums.
