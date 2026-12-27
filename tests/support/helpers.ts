import { constants, type KeyObject, privateDecrypt } from "node:crypto";
import type { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilterRuleInput } from "@shared/contracts/models";

/**
 * OpenSSL 3 refuses RSA_PKCS1_PADDING in privateDecrypt, which modern Minecraft
 * servers don't use either (they use node-rsa). Tests undo PKCS#1 v1.5 padding
 * manually so the exact wire format produced by the proxy is still verified.
 */
export function decryptPkcs1(privateKey: KeyObject, encrypted: Buffer): Buffer {
  const padded = privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, encrypted);
  if (padded[0] !== 0x00 || padded[1] !== 0x02) throw new Error("Invalid PKCS#1 padding");
  const separator = padded.indexOf(0x00, 2);
  if (separator < 10) throw new Error("Invalid PKCS#1 separator");
  return padded.subarray(separator + 1);
}

export function waitForEvent<T = unknown>(
  emitter: EventEmitter,
  event: string,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}" after ${timeoutMs}ms`));
    }, timeoutMs);

    const onEvent = (value: T) => {
      clearTimeout(timer);
      resolve(value);
    };

    emitter.once(event, onEvent);
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function installConsoleWarningCapture(): { warnings: string[]; restore: () => void } {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(" "));
  };
  return {
    warnings,
    restore: () => {
      console.warn = original;
    },
  };
}

/** Run a synchronous test step that intentionally triggers console warnings. */
export function captureConsoleWarnings<T>(fn: (warnings: string[]) => T): T {
  const { warnings, restore } = installConsoleWarningCapture();
  try {
    return fn(warnings);
  } finally {
    restore();
  }
}

/** Run an asynchronous test step that intentionally triggers console warnings. */
export async function captureConsoleWarningsAsync<T>(
  fn: (warnings: string[]) => Promise<T>,
): Promise<T> {
  const { warnings, restore } = installConsoleWarningCapture();
  try {
    return await fn(warnings);
  } finally {
    restore();
  }
}

export async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 5000,
  label = "condition",
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await delay(20);
  }
}

export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cheese-${prefix}-`));
}

export function removeDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

export function makeFilterRuleInput(overrides: Partial<FilterRuleInput> = {}): FilterRuleInput {
  return {
    name: "Chat",
    description: "",
    query: "packet:*chat*",
    color: "sky",
    enabled: true,
    actions: { highlight: true, alert: "off", capture: "keep" },
    ...overrides,
  };
}
