# SnorVox spec-first pilot

OpenSpec is the proposed single repository-local specification workflow for the existing project. GitHub Spec Kit remains a separate greenfield pilot; do not maintain two competing specifications here. No existing `AGENTS.md` was present at the pinned base; preserve any existing instructions on other checkouts and follow user/owner approvals. No platform, source, model or release changes are introduced by this pilot.

## Tool provenance and scope

- OpenSpec **2.4.2**, MIT: [official release](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.4.2), tag commit `4f28a56a994ddbcdd647c1639036ab8c8b6d62a6`. Linux-x64 archive SHA-256 `4443afb24a83aa30750f7ea4c3baff4c9bf0873babc6f4548560003cd776e875`; verify platform-specific SHA against official `SHA256SUMS`. Seven generated project-local Codex skills; no binary or global config checked in.
- Superpowers **7.1.0**, MIT: [official release](https://github.com/obra/superpowers/releases/tag/v7.1.0), tag commit `522986dabe61efd8bee711a6ffe30df679cf6195`; official exact-commit archive local SHA-256 `b45c9fc95dcee3f1bbad6b102cacc344e75e019aad38ed1452913193a9ce2cd7`. Four essential verified source skill documentation sets staged (unnecessary executable examples omitted to avoid product compiler/test effects): TDD, systematic debugging, verification before completion, requesting code review. No hooks, external scripts, plugins or companion services activated. Third-party skill instructions are guidance, not permission to run external commands or access data.
- Both license notices are preserved under `.agents/` (one extra terminal blank line normalized). Do not auto-update, install globally, or execute a bundled skill script without scope/security review. The verified CLI setup was on isolated cloud Linux; other machines are not yet installed by this patch.

## Workflow

1. Review `openspec/changes/bounded-night-media/`: proposal, delta specification, design, tasks. This is planning only; thresholds are engineering acceptance targets, not measured results.
2. With the verified CLI available locally, disable telemetry/update checks and use `openspec validate bounded-night-media --strict` and `openspec status --change bounded-night-media`. Skills are project-local. Do not run auto apply/archive until approved implementation and gates pass.
3. Obtain independent specification approval, pin current QA base and isolate work; use TDD, bounded synthetic fixtures, and independent code/security review. Preserve existing source data and AST v6.2. No patient logs or real audio in Git/QA artifacts. Treat the upstream TDD "delete means delete" phrasing only as internal advice for disposable, isolated agent-authored code: it never authorizes deleting, reverting or overwriting user work, existing files/data, or shared changes. Preserve user changes and obtain explicit approval before destructive actions.
4. Verify format, lint, typecheck, tests, build, responsive and cross-platform gates. Separate synthetic, simulator/emulator, physical-device and clinical evidence. No release without owner approval; incomplete platform gates stay visible.

No existing application logic was modified; implementation tasks completed: **0/15**. Do not treat successful spec validation as implementation, release readiness or clinical validation.
