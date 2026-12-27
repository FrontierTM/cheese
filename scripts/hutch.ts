/**
 * Runs Hutch even when its install directory is not on the current PATH.
 *
 * The Electrobun bootstrapper adds ~/.hutch/bin to the user PATH, which only
 * applies to terminals opened afterward. IDEs and existing shells therefore
 * often cannot see `hutch` yet. This launcher checks PATH first, then the
 * standard install location, and prepends its directory so nested `hutch`
 * commands spawned by Hutch itself resolve too.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

function findHutch(): string | undefined {
  const onPath = Bun.which("hutch");
  if (onPath) return onPath;

  const executable = process.platform === "win32" ? "hutch.exe" : "hutch";
  const installed = join(homedir(), ".hutch", "bin", executable);
  return existsSync(installed) ? installed : undefined;
}

const hutch = findHutch();
if (!hutch) {
  console.error(
    "Hutch is not installed. Install it from https://docs.electrobun.dev/electrobun/guides/quick-start/ and run this command again.",
  );
  process.exit(1);
}

const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";
const env = {
  ...process.env,
  [pathKey]: `${dirname(hutch)}${delimiter}${process.env[pathKey] ?? ""}`,
};

const result = spawnSync(hutch, process.argv.slice(2), {
  stdio: "inherit",
  env,
});

if (result.error) {
  console.error(`Could not run Hutch: ${result.error.message}`);
  process.exit(1);
}

if (result.signal) {
  process.kill(process.pid, result.signal);
}

process.exit(result.status ?? 1);
