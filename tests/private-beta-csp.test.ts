import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";

test("private beta import and receipt validation never probe Function under strict CSP", () => {
  // Fresh process: a previous import could cache Zod's allowsEval result and
  // hide the startup violation. Preload Zod itself, then enforce the CSP-like
  // no-string-code rule before the app's first schema is constructed.
  const script = `
    import assert from 'node:assert/strict';
    import { z } from 'zod';
    assert.notEqual(z.config().jitless, true);
    const Original=globalThis.Function; let attempts=0;
    const deny=()=>{attempts++;throw new EvalError('CSP denies Function')};
    globalThis.Function=new Proxy(Original,{apply:deny,construct:deny});
    try {
      const mod=await import('./src/lib/private-beta-contribution.ts');
      assert.equal(z.config().jitless,true);
      assert.equal(mod.verifyPrivateBetaReceipt({}, {packageId:'invalid',envelopeSha256:'invalid',clipSha256:[]}),false);
      assert.equal(attempts,0,'no dynamic code probe');
    } finally {globalThis.Function=Original;}
  `;
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { encoding: "utf8", timeout: 15_000 },
  );
  assert.equal(
    result.status,
    0,
    result.stderr || result.stdout || String(result.error),
  );
});
