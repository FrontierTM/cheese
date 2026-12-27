import { describe, expect, test } from "bun:test";
import {
  buildUpstreamHandshakeHost,
  MAX_HANDSHAKE_HOST_LENGTH,
  MAX_HANDSHAKE_HOST_LENGTH_26_4,
  maxHandshakeHostLength,
  parseClientHandshakeHost,
  supportsHandshakeQueryProperties,
  versionSupportsHandshakeQueryProperties,
} from "@shared/protocol/handshake";

describe("handshake host fidelity helpers", () => {
  test("detects 26.4 query-property support by protocol and version label", () => {
    expect(supportsHandshakeQueryProperties(777)).toBe(false);
    expect(supportsHandshakeQueryProperties(778)).toBe(true);
    expect(maxHandshakeHostLength(777)).toBe(MAX_HANDSHAKE_HOST_LENGTH);
    expect(maxHandshakeHostLength(778)).toBe(MAX_HANDSHAKE_HOST_LENGTH_26_4);
    expect(versionSupportsHandshakeQueryProperties("1.20.4")).toBe(false);
    expect(versionSupportsHandshakeQueryProperties("26.3")).toBe(false);
    expect(versionSupportsHandshakeQueryProperties("26.4")).toBe(true);
    expect(versionSupportsHandshakeQueryProperties("26.4.1")).toBe(true);
    expect(versionSupportsHandshakeQueryProperties("26.5")).toBe(true);
  });

  test("parses known Forge markers and query properties without unknown suffixes", () => {
    expect(parseClientHandshakeHost("play.example.com\u0000FML3\u0000", 765)).toEqual({
      host: "play.example.com",
      forgeFml: "FML3",
      queryProperties: "",
      queryBeforeMarker: false,
    });
    expect(parseClientHandshakeHost("play.example.com\u0000FORGE", 765).forgeFml).toBe("FORGE");
    expect(parseClientHandshakeHost("play.example.com\u0000FORGE2", 765).forgeFml).toBe("FORGE2");
    expect(parseClientHandshakeHost("play.example.com\u0000FML\u0000", 765).forgeFml).toBe("FML");

    const forwarding =
      'play.example.com\u0000198.51.100.7\u0000uuid\u0000{"url":"https://example.test/?x=1"}';
    expect(parseClientHandshakeHost(forwarding, 778)).toMatchObject({
      forgeFml: null,
      queryProperties: "",
    });

    expect(parseClientHandshakeHost("play.example.com?x=1", 765).queryProperties).toBe("");
    expect(parseClientHandshakeHost("play.example.com?x=1", 778).queryProperties).toBe("?x=1");

    expect(parseClientHandshakeHost("play.example.com?x=1\u0000FML3\u0000", 778)).toMatchObject({
      forgeFml: "FML3",
      queryProperties: "?x=1",
      queryBeforeMarker: true,
    });
    expect(parseClientHandshakeHost("play.example.com\u0000FML3\u0000?x=1", 778)).toMatchObject({
      forgeFml: "FML3",
      queryProperties: "?x=1",
      queryBeforeMarker: false,
    });
    expect(parseClientHandshakeHost("play.example.com\u0000FORGE?x=1", 778)).toMatchObject({
      forgeFml: "FORGE",
      queryProperties: "?x=1",
      queryBeforeMarker: false,
    });
  });

  test("preserves client Forge markers and overrides them when configured", () => {
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1\u0000FML3\u0000",
        protocolVersion: 765,
      }),
    ).toBe("play.example.com\u0000FML3\u0000");
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1\u0000FML3\u0000",
        configuredForgeFml: "FML2",
        protocolVersion: 765,
      }),
    ).toBe("play.example.com\u0000FML2\u0000");
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1\u0000FORGE",
        protocolVersion: 765,
      }),
    ).toBe("play.example.com\u0000FORGE");
  });

  test("preserves 26.4 query properties and Forge 26.4 FORGE property", () => {
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1?_id=abc&_o=play.example.com%3A25565&custom=yes",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com?_id=abc&_o=play.example.com%3A25565&custom=yes");

    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1?FORGE=0",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com?FORGE=0");

    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1?_id=a&FORGE=2",
        configuredForgeFml: "FORGE",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com?_id=a&FORGE=0");

    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        configuredForgeFml: "FORGE2",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com?FORGE=2");

    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1?x=1\u0000FML3\u0000",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com?x=1\u0000FML3\u0000");
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: "127.0.0.1\u0000FML3\u0000?x=1",
        protocolVersion: 778,
      }),
    ).toBe("play.example.com\u0000FML3\u0000?x=1");
  });

  test("drops client suffixes when spoofing the host, but keeps an explicit marker", () => {
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        spoofHost: "virtual.example.org",
        clientServerHost: "127.0.0.1\u0000FML3\u0000?_id=abc",
        protocolVersion: 778,
      }),
    ).toBe("virtual.example.org");
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        spoofHost: "virtual.example.org",
        configuredForgeFml: "FML3",
        protocolVersion: 765,
      }),
    ).toBe("virtual.example.org\u0000FML3\u0000");
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        spoofHost: "virtual.example.org",
        configuredForgeFml: "FORGE",
        protocolVersion: 778,
      }),
    ).toBe("virtual.example.org?FORGE=0");
  });

  test("drops suffixes that would exceed the version handshake length limit", () => {
    const longTarget = "a".repeat(254);
    expect(
      buildUpstreamHandshakeHost({
        targetHost: longTarget,
        clientServerHost: "127.0.0.1\u0000FML3\u0000",
        protocolVersion: 765,
      }),
    ).toBe(longTarget);
    const longQuery = `?x=${"a".repeat(1030)}`;
    expect(
      buildUpstreamHandshakeHost({
        targetHost: "play.example.com",
        clientServerHost: `127.0.0.1${longQuery}`,
        protocolVersion: 778,
      }),
    ).toBe("play.example.com");
  });
});
