/** A browser that asked for notifications, as the tests play it: its own keys, and reading what arrives (RFC 8291). */
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

export function pushPhone(endpoint: string) {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  const auth = randomBytes(16);
  const p256dh = keys.getPublicKey().toString("base64url");
  return {
    subscription: { endpoint, p256dh, auth: auth.toString("base64url") },
    /** The words inside one request's body. */
    read(body: Uint8Array): { title: string; body: string; url: string; tag: string } {
      const data = Buffer.from(body), salt = data.subarray(0, 16), length = data[20];
      const sender = data.subarray(21, 21 + length), cipher = data.subarray(21 + length);
      const shared = Buffer.from(hkdfSync("sha256", keys.computeSecret(sender), auth,
        Buffer.concat([Buffer.from("WebPush: info\0"), keys.getPublicKey(), sender]), 32));
      const derive = (info: string, bytes: number) => Buffer.from(hkdfSync("sha256", shared, salt, Buffer.from(`Content-Encoding: ${info}\0`), bytes));
      const open = createDecipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
      open.setAuthTag(cipher.subarray(-16));
      const plain = Buffer.concat([open.update(cipher.subarray(0, -16)), open.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"));
    },
  };
}
