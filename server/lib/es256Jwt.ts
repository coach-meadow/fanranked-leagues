/**
 * The one ES256 JWT signer. Apple wants one for APNs provider tokens and another for Sign in with Apple client
 * secrets: same algorithm, different claims. `privateKey` is the .p8 PEM.
 */
import crypto from "crypto";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function signEs256Jwt(privateKey: string, header: Record<string, unknown>, claims: Record<string, unknown>): string {
  const unsigned = `${b64({ alg: "ES256", ...header })}.${b64(claims)}`;
  const signature = crypto
    .sign("sha256", Buffer.from(unsigned), { key: privateKey, dsaEncoding: "ieee-p1363" })
    .toString("base64url");
  return `${unsigned}.${signature}`;
}
