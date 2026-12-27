import { dlopen, FFIType, JSCallback, type Pointer } from "bun:ffi";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TitleBarMaxOverlayRect } from "./titleBarOverlay";

export interface WindowsOverlayHelper {
  /** Returns true when the native overlay was installed on the window. */
  attach(parent: Pointer, onState: (state: number) => void): boolean;
  update(
    parent: Pointer,
    rect: TitleBarMaxOverlayRect | null,
    pageZoom: number,
    minWidth: number,
    minHeight: number,
  ): void;
  detach(parent: Pointer): void;
}

const DLL_NAME = "cheese-window-helper.dll";

function helperCandidates(): string[] {
  const candidates: string[] = [];
  try {
    const moduleDir = import.meta.dir || dirname(fileURLToPath(import.meta.url));
    candidates.push(join(moduleDir, "..", "native", DLL_NAME));
    candidates.push(join(moduleDir, DLL_NAME));
  } catch {
    // Fall back to the packaged-resource paths below.
  }
  const resourcesApp = join(process.cwd(), "..", "Resources", "app");
  candidates.push(join(resourcesApp, "native", DLL_NAME));
  candidates.push(join(resourcesApp, "bun", DLL_NAME));
  candidates.push(join(process.cwd(), "native", "win-x64", DLL_NAME));
  return [...new Set(candidates)];
}

function resolveHelperPath(): string | null {
  for (const candidate of helperCandidates()) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Loads the Windows-only native title-bar helper. Returns null on other
 * platforms, when the helper hasn't been built, or if loading fails — in all
 * cases the app continues with its HTML window controls.
 */
export function loadWindowsOverlayHelper(): WindowsOverlayHelper | null {
  if (process.platform !== "win32") return null;
  const dllPath = resolveHelperPath();
  if (!dllPath) return null;

  try {
    const library = dlopen(dllPath, {
      cheeseWindowOverlayAttach: {
        args: [FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
      cheeseWindowOverlayUpdate: {
        args: [
          FFIType.ptr,
          FFIType.i32,
          FFIType.f64,
          FFIType.f64,
          FFIType.f64,
          FFIType.f64,
          FFIType.f64,
          FFIType.f64,
          FFIType.f64,
        ],
        returns: FFIType.void,
      },
      cheeseWindowOverlayDetach: {
        args: [FFIType.ptr],
        returns: FFIType.void,
      },
    });

    let notifyCallback: JSCallback | null = null;
    let attachedParent: Pointer | null = null;

    return {
      attach(parent, onState) {
        if (attachedParent !== null) this.detach(attachedParent);
        notifyCallback = new JSCallback((state: number) => onState(state >>> 0), {
          args: ["u32"],
          returns: "void",
          threadsafe: true,
        });
        const attached =
          library.symbols.cheeseWindowOverlayAttach(parent, notifyCallback.ptr) !== 0;
        if (attached) attachedParent = parent;
        else {
          notifyCallback.close();
          notifyCallback = null;
        }
        return attached;
      },
      update(parent, rect, pageZoom, minWidth, minHeight) {
        library.symbols.cheeseWindowOverlayUpdate(
          parent,
          rect ? 1 : 0,
          rect?.top ?? 0,
          rect?.right ?? 0,
          rect?.width ?? 0,
          rect?.height ?? 0,
          Number.isFinite(pageZoom) && pageZoom > 0 ? pageZoom : 1,
          minWidth,
          minHeight,
        );
      },
      detach(parent) {
        library.symbols.cheeseWindowOverlayDetach(parent);
        if (attachedParent === parent) attachedParent = null;
      },
    };
  } catch (error) {
    console.warn("[window-helper] Could not load Windows title-bar helper:", error);
    return null;
  }
}
