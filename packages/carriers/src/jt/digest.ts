import { createHash, timingSafeEqual } from "node:crypto";

export const JT_PWD_SALT = "jadada236t2";
const md5 = (s: string) => createHash("md5").update(s, "utf8");

export interface JtCredentials { customerCode: string; password: string; privateKey: string; apiAccount: string }

/** Business Digest (vai dentro do bizContent). */
export function businessDigest(c: Pick<JtCredentials, "customerCode" | "password" | "privateKey">): string {
  const pwd = md5(`${c.password}${JT_PWD_SALT}`).digest("hex").toUpperCase();
  return md5(`${c.customerCode}${pwd}${c.privateKey}`).digest("base64");
}

/** Header Digest: calculado sobre a MESMA string bizContent enviada no corpo. */
export function headerDigest(bizContent: string, privateKey: string): string {
  return md5(`${bizContent}${privateKey}`).digest("base64");
}

/**
 * Confere a assinatura de um push da J&T (webhook de status/trajetória): o header `digest` é
 * Base64(MD5(bizContent + privateKey)) sobre o bizContent EXATO recebido, e `apiAccount` precisa ser o da conta.
 */
export function verifyPushDigest(i: { apiAccount?: string; digest?: string; bizContent: string }, c: Pick<JtCredentials, "apiAccount" | "privateKey">): boolean {
  if (!i.digest || !i.apiAccount || i.apiAccount !== c.apiAccount) return false;
  const a = Buffer.from(i.digest), b = Buffer.from(headerDigest(i.bizContent, c.privateKey));
  return a.length === b.length && timingSafeEqual(a, b);
}
