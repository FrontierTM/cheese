import type { KeyObject } from "node:crypto";
import { constants, createPublicKey, publicEncrypt, randomBytes, sign } from "node:crypto";
import { createRequire } from "node:module";
import { int64Buffer, loadVersionData, type ProtocolClient } from "@/main/protocol/catalog";

export interface ProfileKeys {
  public: KeyObject;
  private: KeyObject;
  publicDER: Buffer;
  privateDER: Buffer;
  signature?: Buffer;
  signatureV2?: Buffer;
  expiresOn?: Date;
  refreshAfter?: Date;
}

export interface EncryptionIdentity {
  accessToken?: string;
  profileId?: string;
  profileKeys?: ProfileKeys;
}

export interface EncryptionRequest {
  serverId: string;
  publicKey: Buffer;
  verifyToken: Buffer;
  shouldAuthenticate?: boolean;
}

export interface SessionJoinClient {
  join(
    accessToken: string,
    selectedProfile: string,
    serverId: string,
    sharedSecret: Buffer,
    serverPublicKey: Buffer,
    callback: (error: Error | null) => void,
  ): void;
}

const require = createRequire(import.meta.url);

export function createJoinClient(sessionServer?: string): SessionJoinClient {
  const yggdrasil = require("yggdrasil") as {
    server(options?: { host?: string }): SessionJoinClient;
  };
  return yggdrasil.server(sessionServer ? { host: sessionServer } : undefined);
}

function joinServer(
  client: SessionJoinClient,
  accessToken: string,
  profileId: string,
  serverId: string,
  sharedSecret: Buffer,
  publicKey: Buffer,
): Promise<void> {
  return new Promise((resolve, reject) => {
    client.join(accessToken, profileId, serverId, sharedSecret, publicKey, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

/**
 * Answers a server-side encryption request as the upstream client. When an
 * access token is present, the session is registered with Mojang before the
 * encrypted response is sent. The response itself is written unencrypted and
 * encryption is enabled immediately afterward, matching the vanilla flow.
 */
export async function answerEncryptionRequest(
  client: ProtocolClient,
  request: EncryptionRequest,
  identity: EncryptionIdentity,
  version: string,
  joinClient?: SessionJoinClient,
): Promise<void> {
  const sharedSecret = randomBytes(16);

  if (identity.accessToken && identity.profileId && request.shouldAuthenticate !== false) {
    if (!joinClient) {
      throw new Error("No session join client is available for an online account.");
    }
    await joinServer(
      joinClient,
      identity.accessToken,
      identity.profileId,
      request.serverId,
      sharedSecret,
      request.publicKey,
    );
  }

  const serverKey = createPublicKey({ key: request.publicKey, format: "der", type: "spki" });
  const encryptWithServerKey = (value: Buffer) =>
    publicEncrypt({ key: serverKey, padding: constants.RSA_PKCS1_PADDING }, value);
  const encryptedSecret = encryptWithServerKey(sharedSecret);

  const data = loadVersionData(version);
  const profileKeys = identity.profileKeys;

  if (data.supportFeature("signatureEncryption")) {
    const salt = BigInt(Date.now());
    const payload = profileKeys
      ? {
          sharedSecret: encryptedSecret,
          hasVerifyToken: false,
          crypto: {
            salt,
            messageSignature: sign(
              "sha256WithRSAEncryption",
              Buffer.concat([request.verifyToken, int64Buffer(salt)]),
              profileKeys.private,
            ),
          },
        }
      : {
          sharedSecret: encryptedSecret,
          hasVerifyToken: true,
          crypto: {
            verifyToken: encryptWithServerKey(request.verifyToken),
          },
        };
    client.write("encryption_begin", payload);
  } else {
    client.write("encryption_begin", {
      sharedSecret: encryptedSecret,
      verifyToken: encryptWithServerKey(request.verifyToken),
    });
  }

  (client as unknown as { setEncryption(secret: Buffer): void }).setEncryption(sharedSecret);
}
