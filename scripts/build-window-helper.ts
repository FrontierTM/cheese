/**
 * Builds the tiny Windows-only native helper used for the custom title bar
 * (Windows 11 Snap Layouts hit-testing and top-edge resizing).
 *
 * The resulting DLL is copied next to the packaged main process by
 * electrobun.config.ts. Non-Windows builds skip this step entirely.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "native", "window-helper", "cheese-window-helper.cpp");
const OUT_DIR = join(ROOT, "native", "win-x64");
const OUTPUT = join(OUT_DIR, "cheese-window-helper.dll");
const OBJECT_DIR = join(OUT_DIR, "obj");

function runVsWhere(): string | null {
  if (process.platform !== "win32") return null;
  const candidates = [
    process.env["ProgramFiles(x86)"]
      ? join(
          process.env["ProgramFiles(x86)"],
          "Microsoft Visual Studio",
          "Installer",
          "vswhere.exe",
        )
      : null,
    process.env.ProgramFiles
      ? join(process.env.ProgramFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe")
      : null,
  ].filter((value): value is string => Boolean(value && existsSync(value)));

  for (const vswhere of candidates) {
    const result = spawnSync(
      vswhere,
      [
        "-latest",
        "-products",
        "*",
        "-requires",
        "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
        "-property",
        "installationPath",
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const path = result.stdout?.trim();
    if (result.status === 0 && path) return path;
  }
  return null;
}

function findVsDevCmd(): string | null {
  const fromVsWhere = runVsWhere();
  if (fromVsWhere) {
    const candidate = join(fromVsWhere, "Common7", "Tools", "VsDevCmd.bat");
    if (existsSync(candidate)) return candidate;
  }

  const programFiles = [
    process.env["ProgramFiles(x86)"],
    process.env.ProgramFiles,
    process.env.VSINSTALLDIR,
  ].filter((value): value is string => Boolean(value));
  for (const base of programFiles) {
    for (const edition of ["BuildTools", "Community", "Professional", "Enterprise"]) {
      const candidate = join(
        base,
        "Microsoft Visual Studio",
        "2022",
        edition,
        "Common7",
        "Tools",
        "VsDevCmd.bat",
      );
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function main(): number {
  if (process.platform !== "win32") {
    console.log("[window-helper] Skipping native helper build on non-Windows.");
    return 0;
  }
  if (!existsSync(SOURCE)) {
    console.error(`[window-helper] Missing source: ${SOURCE}`);
    return 1;
  }

  const vsDevCmd = findVsDevCmd();
  if (!vsDevCmd) {
    console.error(
      "[window-helper] Visual Studio C++ Build Tools (Desktop development with C++) are required to build the Windows title-bar helper.",
    );
    return 1;
  }

  mkdirSync(OBJECT_DIR, { recursive: true });
  const scriptPath = join(OBJECT_DIR, "build.cmd");
  const script = [
    "@echo off",
    `call "${vsDevCmd}" -arch=x64 -host_arch=x64 >nul`,
    "if errorlevel 1 exit /b %errorlevel%",
    [
      "cl",
      "/nologo",
      "/std:c++20",
      "/O2",
      "/MT",
      "/EHsc",
      "/DUNICODE",
      "/D_UNICODE",
      "/LD",
      `"${SOURCE}"`,
      `/Fo"${join(OBJECT_DIR, "cheese-window-helper.obj")}"`,
      `/Fe"${OUTPUT}"`,
      "user32.lib",
      "gdi32.lib",
      "comctl32.lib",
      "/link",
      `/OUT:"${OUTPUT}"`,
      `/IMPLIB:"${join(OBJECT_DIR, "cheese-window-helper.lib")}"`,
      `/PDB:"${join(OBJECT_DIR, "cheese-window-helper.pdb")}"`,
    ].join(" "),
  ].join("\r\n");
  writeFileSync(scriptPath, `${script}\r\n`, "utf8");

  const result = spawnSync("cmd.exe", ["/d", "/c", scriptPath], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.status !== 0 || !existsSync(OUTPUT)) {
    console.error("[window-helper] Native helper build failed.");
    return result.status || 1;
  }
  console.log(`[window-helper] Built ${OUTPUT}`);
  // Keep the output directory small; the .lib/.exp/.obj/.pdb are build byproducts.
  for (const leftover of ["cheese-window-helper.exp", "cheese-window-helper.lib"]) {
    rmSync(join(OUT_DIR, leftover), { force: true });
  }
  return 0;
}

process.exit(main());
