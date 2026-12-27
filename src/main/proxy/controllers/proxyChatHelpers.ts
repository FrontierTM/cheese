import { loadVersionData } from "@/main/protocol/catalog";
import { ChatSigner } from "@/main/proxy/chat/chatSigning";
import type { SessionIdentity } from "./proxySessionTypes";

/** Online-mode servers verify signatures against the assigned UUID, not a spoofed login UUID. */
export function chatSenderUuid(identity: SessionIdentity, effectiveUuid: string): string {
  return identity.mode === "microsoft" ? identity.uuid : effectiveUuid;
}

export function createChatSigner(options: {
  version: string;
  identity: SessionIdentity;
  chatSigning?: boolean;
  effectiveUuid: string;
}): ChatSigner | undefined {
  if (options.chatSigning === false) return undefined;
  return new ChatSigner({
    version: options.version,
    senderUuid: chatSenderUuid(options.identity, options.effectiveUuid),
    profileKeys: options.identity.profileKeys,
  });
}

/** Profile-key signature attached to outgoing login_start on legacy encryption versions. */
export function buildLoginSignature(
  version: string,
  keys: SessionIdentity["profileKeys"],
): unknown {
  if (!keys) return null;

  const data = loadVersionData(version);
  if (data.supportFeature("useChatSessions")) return null;
  if (
    !data.supportFeature("profileKeySignatureV2") &&
    !data.supportFeature("signatureEncryption")
  ) {
    return null;
  }

  const timestamp = keys.expiresOn ? BigInt(keys.expiresOn.getTime()) : 0n;
  const signature = data.supportFeature("profileKeySignatureV2")
    ? keys.signatureV2
    : keys.signature;
  if (!signature) return null;

  return {
    timestamp,
    publicKey: keys.public.export({ type: "spki", format: "der" }),
    signature,
  };
}
