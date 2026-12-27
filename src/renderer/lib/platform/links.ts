export const REPO_URL = "https://github.com/FrontierTM/cheese";
export const ISSUES_URL = "https://github.com/FrontierTM/cheese/issues";

/** Only https links are ever handed to the OS browser. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const MICROSOFT_HOSTS = ["microsoft.com", "live.com", "microsoftonline.com"];

/** Microsoft device-code sign-in must only point at Microsoft-owned https hosts. */
export function isMicrosoftVerificationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return MICROSOFT_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}
