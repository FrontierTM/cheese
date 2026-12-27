/** Parse a ReplayMod `serverName` value (`host:port` or `[ipv6]:port`) into host/port. */
export function parseReplayServerName(serverName: string): { host: string; port: number } {
  const trimmed = serverName.trim();
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]:");
    if (close > 1) {
      const portText = trimmed.slice(close + 2);
      if (/^\d{1,5}$/.test(portText)) {
        const port = Number(portText);
        if (port > 0 && port <= 65535) return { host: trimmed.slice(1, close), port };
      }
    }
  }
  const index = trimmed.lastIndexOf(":");
  if (index > 0 && index === trimmed.indexOf(":")) {
    const port = Number(trimmed.slice(index + 1));
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { host: trimmed.slice(0, index), port };
    }
  }
  return { host: trimmed, port: 0 };
}
