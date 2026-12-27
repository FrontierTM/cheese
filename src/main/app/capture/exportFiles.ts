import { constants as fsConstants } from "node:fs";
import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { DEFAULT_EXPORT_LOCATION_LABEL } from "@shared/contracts/exports";

export interface ResolvedExportDirectory {
  directory: string;
  /** User-facing folder name used in errors and toasts. */
  label: string;
}

export function resolveExportDirectory(
  downloadsDir: string,
  selected: string | null,
): { ok: true; target: ResolvedExportDirectory } | { ok: false; message: string } {
  if (!selected) {
    return {
      ok: true,
      target: { directory: join(downloadsDir, "Cheese"), label: DEFAULT_EXPORT_LOCATION_LABEL },
    };
  }
  let expanded = selected;
  if (selected === "~") expanded = homedir();
  else if (/^~[\\/]/.test(selected)) expanded = join(homedir(), selected.slice(2));
  if (!isAbsolute(expanded)) {
    return {
      ok: false,
      message:
        "The export folder must be an absolute path. Pick a folder again or leave it blank to use Downloads/Cheese.",
    };
  }
  const directory = resolve(expanded);
  return { ok: true, target: { directory, label: directory } };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function writeUniqueFile(
  directory: string,
  baseName: string,
  extension: string,
  data: Buffer,
): Promise<{ path: string; filename: string } | null> {
  await mkdir(directory, { recursive: true });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const filename =
      attempt === 0 ? `${baseName}.${extension}` : `${baseName}-${attempt + 1}.${extension}`;
    const path = join(directory, filename);
    if (await fileExists(path)) continue;
    try {
      await writeFile(path, data, { flag: "wx" });
      return { path, filename };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      await unlink(path).catch(() => undefined);
      throw error;
    }
  }
  return null;
}
