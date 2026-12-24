#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = path.join(root, "tests");
const files = (await readdir(testsDir))
  .filter((name) => /\.test\.tsx?$/.test(name))
  .sort();
const scenarios = [];
for (const file of files) {
  const source = await readFile(path.join(testsDir, file), "utf8");
  const names = [...source.matchAll(/^\s*test\(\s*(["'])(.*?)\1/gm)].map(
    (match) => match[2],
  );
  const dynamicLoop =
    /for\s*\(\s*const\s*\[name,\s*run\]\s*of\s*scenarios\s*\)\s*test\(\s*`([^`]*)\$\{name\}([^`]*)`,\s*run\s*\)/.exec(
      source,
    );
  if (/^\s*test\(\s*`/m.test(source) && !dynamicLoop)
    throw new Error(
      `${file} uses an unsupported template-based test title registration.`,
    );
  if (dynamicLoop) {
    const declaration = source.lastIndexOf(
      "const scenarios",
      dynamicLoop.index,
    );
    const arrayStart = source.indexOf("= [", declaration);
    const end = source.indexOf("\n];", arrayStart);
    if (declaration < 0 || end < 0)
      throw new Error(
        `${file} has a dynamic test loop without a readable scenarios array.`,
      );
    const entries = [
      ...source
        .slice(declaration, end)
        .matchAll(/^  \[\s*\n    "((?:[^"\\]|\\.)*)",/gm),
    ].map((match) => JSON.parse(`"${match[1]}"`));
    if (!entries.length)
      throw new Error(
        `${file} has a dynamic test loop but no static scenario names.`,
      );
    names.push(
      ...entries.map((name) => `${dynamicLoop[1]}${name}${dynamicLoop[2]}`),
    );
  }
  if (!names.length)
    throw new Error(`${file} declares no named node:test scenarios.`);
  for (const title of names) scenarios.push({ file, title });
}
const keys = scenarios.map(({ title }) => title);
if (new Set(keys).size !== keys.length)
  throw new Error("Duplicate named scenario title detected.");
if (scenarios.length < 200)
  throw new Error(
    `Only ${scenarios.length} distinct named cases; stage 17 requires at least 200.`,
  );
const parameterized = scenarios.filter(({ title }) =>
  /matrix covers|exhaustive .*truth table|fixture nights|\b\d+ pause\/resume cycles/i.test(
    title,
  ),
);
if (process.argv.includes("--markdown")) {
  for (const [index, { file, title }] of scenarios.entries())
    console.log(`| ${index + 1} | \`${file}\` | ${title} |`);
} else {
  console.log(
    `Stage 17 catalog PASS: ${scenarios.length} distinct named test cases across ${files.length} test files.`,
  );
  console.log(
    `Parameterized suites are each counted once by their test title (not once per combination): ${parameterized.length}.`,
  );
  for (const scenario of parameterized)
    console.log(`  once: ${scenario.file} — ${scenario.title}`);
  for (const [file, rows] of Object.entries(
    Object.groupBy(scenarios, (scenario) => scenario.file),
  ))
    console.log(`${file}: ${rows.length}`);
}
