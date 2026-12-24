import { stripVTControlCharacters } from "node:util";
export function testCounter() {
  let pending = "";
  const totals = { passed: 0, failed: 0, skipped: 0, cancelled: 0, todo: 0 };
  function parse(line) {
    const text = stripVTControlCharacters(line).trim();
    const ui = /^UI tests: (\d+)\/(\d+) passed$/.exec(text);
    if (ui) {
      totals.passed += Number(ui[1]);
      totals.failed += Number(ui[2]) - Number(ui[1]);
      return;
    }
    const stat = /^(?:#|ℹ) (pass|fail|skipped|cancelled|todo) (\d+)$/.exec(
      text,
    );
    if (stat)
      totals[
        stat[1] === "pass" ? "passed" : stat[1] === "fail" ? "failed" : stat[1]
      ] += Number(stat[2]);
  }
  return {
    append(chunk) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop().slice(-1024);
      lines.forEach(parse);
    },
    finish() {
      parse(pending);
      return totals;
    },
  };
}
