import type { Context } from "hono";
export type User = {
  authMode: "google" | "access";
  id: string;
  email: string;
  role: "operator" | "member";
  displayName: string;
  levelBand: string | null;
  settings: {
    glosses?: boolean;
    summary?: string;
    support?: string;
    language?: "ja" | "en";
    fadeOut?: boolean;
  };
};
export type UserRow = Omit<User, "settings" | "authMode"> & {
  settings: string;
};
export type Env = {
  Bindings: {
    DB: D1Database;
    AI: Ai;
    APP_ORIGIN: string;
    ACCESS_AUD?: string;
    ACCESS_ISSUER?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    OPERATOR_EMAIL: string;
    SESSION_SECRET?: string;
  };
  Variables: { user: User; session?: string };
};
export type Ctx = Context<Env>;
export function error(
  c: Ctx,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message } }, status);
}
