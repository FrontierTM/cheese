import copy from "copy-to-clipboard";
import { action } from "./rpc";

/** Copy through the main process first, then fall back to the web clipboard. */
export async function copyToClipboard(text: string): Promise<boolean> {
  const result = await action("copyText", { text }, { timeoutMs: 8000 });
  if (result.ok) return true;
  try {
    return copy(text);
  } catch {
    return false;
  }
}
