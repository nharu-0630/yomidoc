import { createRemoteJWKSet, jwtVerify } from "jose";
import { ulid } from "ulid";
import { z } from "zod";
import type { Ctx, UserRow } from "./app";

const providers = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const human = z.object({
  sub: z.string().trim().min(1),
  email: z.email().toLowerCase(),
  type: z.literal("app"),
});

export function usesAccess(c: Ctx) {
  return (
    c.env?.ACCESS_AUD !== undefined ||
    c.env?.ACCESS_ISSUER !== undefined ||
    c.req.header("Cf-Access-Jwt-Assertion") !== undefined
  );
}

export async function verifyAccess(
  token: string,
  audience: string,
  issuer: string,
) {
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))
    throw new Error("Invalid issuer");
  let keys = providers.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    providers.set(issuer, keys);
  }
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience,
    algorithms: ["RS256"],
    requiredClaims: ["exp", "sub", "email", "type"],
  });
  return human.parse(payload);
}

const lookup = `SELECT u.id,u.email,u.role,u.level_band AS levelBand,u.display_name AS displayName,u.support_defaults AS settings
  FROM users u JOIN allowlist a ON a.email=u.email WHERE u.email=? AND u.google_sub=?`;

export async function accessUser(c: Ctx, identity: z.infer<typeof human>) {
  const { DB, OPERATOR_EMAIL } = c.env;
  const { email } = identity;
  const subject = "access:" + identity.sub;
  const query = DB.prepare(lookup).bind(email, subject);
  const row = await query.first<UserRow>();
  if (row) return row;
  const initial = email === OPERATOR_EMAIL?.trim().toLowerCase();
  const statements = [];
  if (initial)
    statements.push(
      DB.prepare(
        "INSERT OR IGNORE INTO allowlist(email) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM users)",
      ).bind(email),
    );
  statements.push(
    DB.prepare(
      `INSERT OR IGNORE INTO users(id,email,google_sub,display_name,role)
      SELECT ?,email,?,email,CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'operator' ELSE 'member' END
      FROM allowlist WHERE email=? AND (? OR EXISTS (SELECT 1 FROM users))`,
    ).bind(ulid(), subject, email, Number(initial)),
    query,
  );
  return (await DB.batch<UserRow>(statements)).at(-1)?.results[0];
}
