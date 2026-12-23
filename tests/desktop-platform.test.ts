import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isMacOSPlatform,
  usesMacNativeServices,
} from "../src/lib/desktop-platform";

test("Mac-only native services are not selected for Windows, Linux, or browsers", () => {
  assert.equal(isMacOSPlatform("MacIntel"), true);
  assert.equal(isMacOSPlatform("macOS"), true);
  assert.equal(isMacOSPlatform("Win32"), false);
  assert.equal(isMacOSPlatform("Linux x86_64"), false);
  assert.equal(isMacOSPlatform(undefined), false);
  assert.equal(usesMacNativeServices(true, "MacIntel"), true);
  assert.equal(usesMacNativeServices(true, "Win32"), false);
  assert.equal(usesMacNativeServices(true, "Linux x86_64"), false);
  assert.equal(usesMacNativeServices(false, "MacIntel"), false);
});
