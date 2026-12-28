import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  BOT_RENDER_BEDROCK_PATHS,
  BOT_RENDER_BEDROCK_REF,
  BOT_RENDER_BEDROCK_URL,
} from "./constants";
import { BotError } from "./errors";
import type { InstallAssetsResult, RenderAssetsStatus } from "./types";

const ASSET_HINT =
  "Player/mob Bedrock models need the optional bedrock-samples pack; until it is installed, those entities render as simplified proxy bodies. Call install_bot_render_assets or set BEDROCK_SAMPLES_PATH. Display entities, falling blocks, projectiles, items, nametags, terrain, and the full HUD render without it.";

export function bedrockSamplesDirectory(dataDir: string): string {
  return join(dataDir, "bot-rendering", "bedrock-samples");
}

export function hasBedrockAssets(root: string): boolean {
  const resourcePack = join(root, "resource_pack");
  return existsSync(join(resourcePack, "models")) && existsSync(join(resourcePack, "entity"));
}

export function resolveRenderAssets(
  dataDir: string,
  configuredPath?: string | null,
): RenderAssetsStatus {
  const candidates: Array<{ path: string; source: RenderAssetsStatus["source"] }> = [];
  if (configuredPath) {
    candidates.push({ path: resolve(configuredPath), source: "configured" });
  }
  if (process.env.BEDROCK_SAMPLES_PATH) {
    candidates.push({ path: resolve(process.env.BEDROCK_SAMPLES_PATH), source: "environment" });
  }
  candidates.push({ path: bedrockSamplesDirectory(dataDir), source: "data" });
  const cwdCandidate = resolve(process.cwd(), "bedrock-samples");
  if (cwdCandidate !== candidates[candidates.length - 1]!.path) {
    candidates.push({ path: cwdCandidate, source: "working-directory" });
  }
  const selected =
    candidates.find((candidate) => hasBedrockAssets(candidate.path)) ?? candidates[0]!;
  return {
    path: selected.path,
    source: selected.source,
    ready: hasBedrockAssets(selected.path),
    entityModelsPath: join(selected.path, "resource_pack", "models"),
    entityDefinitionsPath: join(selected.path, "resource_pack", "entity"),
    hint: ASSET_HINT,
  };
}

const execFileAsync = promisify(execFile);

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runGit(args: string[], cwd?: string, timeoutMs = 180_000): Promise<GitResult> {
  try {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (error) {
    const failure = error as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
      killed?: boolean;
    };
    const stdout = typeof failure.stdout === "string" ? failure.stdout : "";
    const stderr = typeof failure.stderr === "string" ? failure.stderr : "";
    return {
      code: typeof failure.code === "number" ? failure.code : -1,
      stdout,
      stderr:
        stderr || (failure.killed ? `Timed out after ${timeoutMs}ms.` : (failure.message ?? "")),
    };
  }
}

async function ensureGit(
  args: string[],
  cwd: string | undefined,
  timeoutMs?: number,
): Promise<void> {
  const result = await runGit(args, cwd, timeoutMs);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split(/\r?\n/).slice(-4).join(" ");
    throw new BotError(
      "bot_asset_install_failed",
      "Could not install entity render assets",
      `git ${args[0]} failed${detail ? `: ${detail}` : "."}`,
      "Check that git is installed and this machine can reach github.com, then try again.",
    );
  }
}

function describeDirectory(path: string): string {
  try {
    return readdirSync(path).length === 0 ? "empty" : "non-empty";
  } catch {
    return "missing";
  }
}

/**
 * Fetch the optional Mojang bedrock-samples pack (sparse checkout, a few MB)
 * so the rasterizer can draw players and mobs with Bedrock models/textures.
 */
export async function installBedrockAssets(destination: string): Promise<InstallAssetsResult> {
  const path = resolve(destination);
  const alreadyPresent = hasBedrockAssets(path);
  if (alreadyPresent) {
    return {
      installed: false,
      alreadyPresent: true,
      path,
      filesChecked: ["resource_pack/models", "resource_pack/entity"],
      message: "Entity render assets are already installed.",
    };
  }

  const gitDirectory = join(path, ".git");
  if (!existsSync(gitDirectory) && existsSync(path) && describeDirectory(path) !== "empty") {
    throw new BotError(
      "bot_asset_install_failed",
      "Could not install entity render assets",
      `The render asset folder already exists and is not a bedrock-samples checkout: ${path}`,
      "Move or remove that folder, or point BEDROCK_SAMPLES_PATH at an existing bedrock-samples checkout.",
    );
  }

  await mkdir(dirname(path), { recursive: true });
  if (!existsSync(gitDirectory)) {
    await ensureGit(
      [
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--branch",
        BOT_RENDER_BEDROCK_REF,
        "--depth",
        "1",
        BOT_RENDER_BEDROCK_URL,
        path,
      ],
      undefined,
    );
  }
  await ensureGit(["sparse-checkout", "init", "--no-cone"], path);
  await ensureGit(["sparse-checkout", "set", ...BOT_RENDER_BEDROCK_PATHS], path);
  await ensureGit(["checkout", BOT_RENDER_BEDROCK_REF], path);

  if (!hasBedrockAssets(path)) {
    throw new BotError(
      "bot_asset_install_failed",
      "Could not install entity render assets",
      "The bedrock-samples checkout finished but the expected model folders are missing.",
      "Check the git output or set BEDROCK_SAMPLES_PATH to a valid bedrock-samples checkout.",
    );
  }
  return {
    installed: true,
    alreadyPresent: false,
    path,
    filesChecked: ["resource_pack/models", "resource_pack/entity"],
    message: "Entity render assets installed. Players and mobs will now render.",
  };
}
