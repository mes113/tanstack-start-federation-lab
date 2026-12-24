import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function summarizeOracleResults(results) {
  const baseline = results.baseline.filter((file) => !file.ordinary);
  const count = (outcome) =>
    results.results.filter((mutant) => mutant.outcome === outcome).length;
  const regressions = results.results.filter((mutant) => mutant.authored);
  return {
    version: 1,
    files: baseline.length,
    passed: baseline.reduce((sum, file) => sum + file.passed, 0),
    failed: baseline.reduce((sum, file) => sum + file.failed, 0),
    skipped: baseline.reduce((sum, file) => sum + file.skipped, 0),
    mutants: results.results.length,
    killed: count("killed"),
    gaps: count("survived"),
    other: results.results.length - count("killed") - count("survived"),
    provisional: results.provisional,
    regressionsPassed:
      [
        "original-json-key",
        "constant-mount-key",
        "original-cleanup-overrides-render",
        "mutable-release-manifest",
        "rehydrate-destroyed-dom",
        "unawaited-buffered-html",
        "lost-disposal-barrier",
        "stale-retry-alert",
      ].every((id) => regressions.some((mutant) => mutant.authoredId === id)) &&
      regressions.every((mutant) => mutant.outcome === "killed"),
  };
}

async function main() {
  const destination = resolve("test-results/oracles");
  await mkdir(destination, { recursive: true });
  await rm(join(destination, "report.json"), { force: true });
  const output = await mkdtemp(join(tmpdir(), "mfa-oracle-ci-"));
  const child = spawn(
    process.execPath,
    [
      "node_modules/@tanstack/oracles/oracle-gaps/index.mjs",
      "--package",
      ".",
      "--source",
      "packages/bridge-ssr/src/react.tsx,packages/bridge-ssr/src/producer.ts,packages/bridge-ssr/src/protocol.ts,packages/bridge-ssr/src/release.ts",
      "--config",
      "vitest.oracle.config.ts",
      // Keep concurrent jsdom workers within the per-mutant time budget.
      "--contexts",
      "2",
      "--seed",
      "281208",
      "--mutants",
      "oracles/mutants",
      "--out",
      output,
    ],
    { stdio: "inherit" },
  );
  const [code] = await once(child, "exit");
  for (const file of [
    "summary.md",
    "results.json",
    "stream.log",
    "test-output.log",
  ]) {
    try {
      await copyFile(join(output, file), join(destination, file));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  if (code !== 0) {
    process.exitCode = code ?? 1;
    return;
  }
  const results = JSON.parse(
    await readFile(join(output, "results.json"), "utf8"),
  );
  const report = summarizeOracleResults(results);
  await writeFile(
    join(destination, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  // Open gaps remain visible; failures, incomplete evidence and a lost original
  // defect control must fail CI even though oracle-gaps can exit zero for RED.
  if (
    report.provisional ||
    report.files === 0 ||
    report.failed ||
    report.skipped ||
    report.other ||
    !report.regressionsPassed
  )
    process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
