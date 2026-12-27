// WebStorm's ES6UnusedImports false-positives on `test` when a literal contains the word "test".
//noinspection ES6UnusedImports
import { describe, expect, test } from "bun:test";
//noinspection ES6UnusedImports
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { int64Buffer, type ProtocolClient } from "@/main/protocol/catalog";
import {
  answerEncryptionRequest,
  type EncryptionRequest,
  type SessionJoinClient,
} from "@/main/proxy/upstreamEncryption";
import { decryptPkcs1 } from "../support/helpers";

function makeFakeClient() {
  const writes: Array<{ name: string; params: Record<string, unknown> }> = [];
  let enabledSecret: Buffer | undefined;
  const setEncryption = (secret: Buffer) => {
    enabledSecret = secret;
  };
  const client = {
    write(name: string, params: Record<string, unknown>) {
      writes.push({ name, params });
    },
    setEncryption,
  };
  return {
    client: client as unknown as ProtocolClient,
    writes,
    getSecret: () => enabledSecret,
  };
}

function makeRequest(publicKeyDer: Buffer) {
  return {
    serverId: "test-server",
    publicKey: publicKeyDer,
    verifyToken: randomBytes(4),
  } satisfies EncryptionRequest;
}

function makeJoinRecorder(calls: unknown[][]): SessionJoinClient {
  return {
    join(accessToken, selectedProfile, serverId, sharedSecret, publicKey, callback) {
      calls.push([accessToken, selectedProfile, serverId, sharedSecret, publicKey]);
      callback(null);
    },
  };
}

describe("upstream encryption response", () => {
  test("handles legacy encrypted verify tokens and joins with an access token", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const publicKeyDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const request = makeRequest(publicKeyDer);
    const fake = makeFakeClient();
    const joins: unknown[][] = [];

    await answerEncryptionRequest(
      fake.client,
      request,
      { accessToken: "access", profileId: "0123456789abcdef0123456789abcdef" },
      "1.20.4",
      makeJoinRecorder(joins),
    );

    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]?.name).toBe("encryption_begin");
    const payload = fake.writes[0]?.params as { sharedSecret: Buffer; verifyToken: Buffer };
    expect(fake.getSecret()).toBeInstanceOf(Buffer);
    expect(fake.getSecret()?.length).toBe(16);

    expect(decryptPkcs1(privateKey, payload.sharedSecret).equals(fake.getSecret() as Buffer)).toBe(
      true,
    );
    expect(decryptPkcs1(privateKey, payload.verifyToken).equals(request.verifyToken)).toBe(true);

    expect(joins).toHaveLength(1);
    const join = joins[0];
    expect(join?.[0]).toBe("access");
    expect(join?.[1]).toBe("0123456789abcdef0123456789abcdef");
    expect(join?.[2]).toBe("test-server");
    const joinSecret = join?.[3];
    expect(joinSecret).toBeInstanceOf(Buffer);
    expect((joinSecret as Buffer).equals(fake.getSecret() as Buffer)).toBe(true);
  });

  test("signs the verify token with profile keys for 1.19 signature encryption", async () => {
    const serverKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const profileKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const serverPublicDer = serverKeys.publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const profilePublicDer = profileKeys.publicKey.export({
      type: "spki",
      format: "der",
    }) as Buffer;
    const request = makeRequest(serverPublicDer);
    const fake = makeFakeClient();
    const joins: unknown[][] = [];

    await answerEncryptionRequest(
      fake.client,
      request,
      {
        accessToken: "access",
        profileId: "profile",
        profileKeys: {
          public: profileKeys.publicKey,
          private: profileKeys.privateKey,
          publicDER: profilePublicDer,
          privateDER: Buffer.alloc(0),
        },
      },
      "1.19.2",
      makeJoinRecorder(joins),
    );

    const payload = fake.writes[0]?.params as {
      sharedSecret: Buffer;
      hasVerifyToken: boolean;
      crypto: { salt: bigint; messageSignature: Buffer };
    };
    expect(payload.hasVerifyToken).toBe(false);
    expect(
      decryptPkcs1(serverKeys.privateKey, payload.sharedSecret).equals(fake.getSecret() as Buffer),
    ).toBe(true);

    const signable = Buffer.concat([request.verifyToken, int64Buffer(payload.crypto.salt)]);
    expect(
      verify(
        "sha256WithRSAEncryption",
        signable,
        profileKeys.publicKey,
        payload.crypto.messageSignature,
      ),
    ).toBe(true);
  });

  test("sends an encrypted verify token when no profile keys exist for 1.19", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const request = makeRequest(publicKey.export({ type: "spki", format: "der" }) as Buffer);
    const fake = makeFakeClient();

    await answerEncryptionRequest(fake.client, request, {}, "1.19.2");

    const payload = fake.writes[0]?.params as {
      hasVerifyToken: boolean;
      crypto: { verifyToken: Buffer };
    };
    expect(payload.hasVerifyToken).toBe(true);
    expect(decryptPkcs1(privateKey, payload.crypto.verifyToken).equals(request.verifyToken)).toBe(
      true,
    );
  });

  test("skips session join when the server sends shouldAuthenticate=false", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const request = {
      ...makeRequest(publicKey.export({ type: "spki", format: "der" }) as Buffer),
      shouldAuthenticate: false,
    };
    const fake = makeFakeClient();
    const joins: unknown[][] = [];

    await answerEncryptionRequest(
      fake.client,
      request,
      { accessToken: "access", profileId: "profile" },
      "1.20.5",
      makeJoinRecorder(joins),
    );

    expect(joins).toHaveLength(0);
    const payload = fake.writes[0]?.params as { sharedSecret: Buffer; verifyToken: Buffer };
    expect(decryptPkcs1(privateKey, payload.sharedSecret).equals(fake.getSecret() as Buffer)).toBe(
      true,
    );
    expect(decryptPkcs1(privateKey, payload.verifyToken).equals(request.verifyToken)).toBe(true);
  });

  test("does not write a response when join-server authentication fails", async () => {
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const request = makeRequest(publicKey.export({ type: "spki", format: "der" }) as Buffer);
    const fake = makeFakeClient();
    const failingJoin: SessionJoinClient = {
      join(_token, _profile, _serverId, _secret, _key, callback) {
        callback(new Error("forbidden"));
      },
    };

    await expect(
      answerEncryptionRequest(
        fake.client,
        request,
        { accessToken: "access", profileId: "profile" },
        "1.20.4",
        failingJoin,
      ),
    ).rejects.toThrow("forbidden");
    expect(fake.writes).toHaveLength(0);
    expect(fake.getSecret()).toBeUndefined();
  });
});
