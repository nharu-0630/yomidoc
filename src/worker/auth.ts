import { Hono } from "hono";
import {
  getCookie,
  getSignedCookie,
  setCookie,
  setSignedCookie,
  deleteCookie,
} from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { ulid } from "ulid";
import { z } from "zod";
import { error, type Env, type UserRow } from "./app";
import { accessUser, usesAccess, verifyAccess } from "./access";

const cookie = {
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
  path: "/",
} as const;
const random = () => crypto.randomUUID() + crypto.randomUUID();
async function digest(s: string) {
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
      ),
    ),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
const profile = z.object({
  sub: z.string().min(1),
  email: z.email().toLowerCase(),
  email_verified: z.literal(true),
  name: z.string().optional(),
});
export const auth = new Hono<Env>();
auth.use("*", async (c, next) => (usesAccess(c) ? c.notFound() : next()));
auth.get("/google", async (c) => {
  const { APP_ORIGIN, GOOGLE_CLIENT_ID, SESSION_SECRET } = c.env;
  if (!APP_ORIGIN || !GOOGLE_CLIENT_ID || !SESSION_SECRET)
    return error(c, 503, "configuration", "Google ログインは未設定です。");
  const state = random(),
    verifier = random();
  await setSignedCookie(
    c,
    "oauth",
    [state, verifier, Date.now()].join(":"),
    SESSION_SECRET,
    { ...cookie, maxAge: 600 },
  );
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: APP_ORIGIN + "/auth/google/callback",
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: await digest(verifier),
    code_challenge_method: "S256",
  });
  return c.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params);
});
auth.get("/google/callback", async (c) => {
  const {
    DB,
    APP_ORIGIN,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    OPERATOR_EMAIL,
    SESSION_SECRET,
  } = c.env;
  if (
    !GOOGLE_CLIENT_ID ||
    !GOOGLE_CLIENT_SECRET ||
    !SESSION_SECRET ||
    !APP_ORIGIN
  )
    return error(c, 503, "configuration", "Google ログインは未設定です。");
  const flow = await getSignedCookie(c, SESSION_SECRET, "oauth");
  deleteCookie(c, "oauth", cookie);
  const [state, verifier, started] = (flow || "").split(":");
  const code = c.req.query("code");
  if (
    !code ||
    !state ||
    state !== c.req.query("state") ||
    Date.now() - Number(started) > 600000
  )
    return error(c, 400, "state", "ログインをやり直してください。");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: APP_ORIGIN + "/auth/google/callback",
    }),
  });
  if (!response.ok)
    return error(c, 401, "oauth", "Google 認証に失敗しました。");
  const { access_token } = z
    .object({ access_token: z.string().min(1) })
    .parse(await response.json());
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: "Bearer " + access_token },
  });
  const parsed = info.ok && profile.safeParse(await info.json());
  if (!parsed || !parsed.success)
    return error(c, 403, "unverified", "確認済みメールアドレスが必要です。");
  const { email, sub, name } = parsed.data;
  const initial = email === OPERATOR_EMAIL?.trim().toLowerCase();
  const token = random(),
    session = await digest(token),
    maxAge = 7 * 86400;
  const queries = [];
  if (initial)
    queries.push(
      DB.prepare(
        "INSERT OR IGNORE INTO allowlist(email) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM users)",
      ).bind(email),
    );
  queries.push(
    DB.prepare(
      `INSERT INTO users(id,email,google_sub,display_name,role)
SELECT ?,email,?,?,CASE WHEN ? AND NOT EXISTS (SELECT 1 FROM users) THEN 'operator' ELSE 'member' END FROM allowlist WHERE email=?
ON CONFLICT(email) DO UPDATE SET display_name=excluded.display_name WHERE users.google_sub=excluded.google_sub`,
    ).bind(ulid(), sub, name || email, Number(initial), email),
    DB.prepare(
      "INSERT INTO sessions(id,user_id,expires_at) SELECT ?,u.id,? FROM users u JOIN allowlist a ON u.email=a.email WHERE u.email=? AND google_sub=?",
    ).bind(
      session,
      new Date(Date.now() + maxAge * 1000).toISOString(),
      email,
      sub,
    ),
  );
  const result = await DB.batch(queries);
  if (!result.at(-1)?.meta.changes)
    return error(
      c,
      403,
      "invitation",
      "招待された Google アカウントでログインしてください。",
    );
  setCookie(c, "session", token, { ...cookie, maxAge });
  return c.redirect("/");
});
auth.post("/logout", async (c) => {
  const token = getCookie(c, "session");
  if (token)
    await c.env.DB.prepare("DELETE FROM sessions WHERE id=?")
      .bind(await digest(token))
      .run();
  deleteCookie(c, "session", cookie);
  return c.json({ ok: true });
});
export const requireUser = createMiddleware<Env>(async (c, next) => {
  if (usesAccess(c)) {
    const audience = c.env?.ACCESS_AUD?.trim();
    const issuer = c.env?.ACCESS_ISSUER?.trim();
    if (!audience || !issuer)
      return error(c, 503, "configuration", "Cloudflare Access は未設定です。");
    const token = c.req.header("Cf-Access-Jwt-Assertion");
    const identity =
      token && (await verifyAccess(token, audience, issuer).catch(() => null));
    if (!identity)
      return error(
        c,
        401,
        "unauthorized",
        "Cloudflare Access でログインしてください。",
      );
    const row = await accessUser(c, identity);
    if (!row)
      return error(
        c,
        403,
        "invitation",
        "招待されたアカウントでログインしてください。",
      );
    c.set("user", {
      ...row,
      settings: JSON.parse(row.settings),
      authMode: "access",
    });
    return next();
  }
  const token = getCookie(c, "session");
  if (!token) return error(c, 401, "unauthorized", "ログインしてください。");
  const session = await digest(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id,u.email,u.role,u.level_band AS levelBand,u.display_name AS displayName,u.support_defaults AS settings
FROM sessions s JOIN users u ON u.id=s.user_id JOIN allowlist a ON a.email=u.email WHERE s.id=? AND s.expires_at>?`,
  )
    .bind(session, new Date().toISOString())
    .first<UserRow>();
  if (!row) return error(c, 401, "unauthorized", "ログインしてください。");
  c.set("user", {
    ...row,
    settings: JSON.parse(row.settings),
    authMode: "google",
  });
  c.set("session", session);
  await next();
});
