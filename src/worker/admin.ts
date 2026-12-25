import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import type { Ctx, User } from "./app";
import { procedure } from "./procedure";

export const operator = procedure.use(async ({ context: { c }, next }) => {
  if (c.get("user").role !== "operator")
    throw new ORPCError("FORBIDDEN", { message: "運営権限が必要です。" });
  return next();
});

type Entry = { email: string; dailyCredits: number; monthlyCredits: number } & (
  | { id: string; role: User["role"] }
  | { id: null; role: null }
);

const allowlist = operator
  .route({ method: "GET", path: "/admin/allowlist" })
  .handler(async ({ context: { c } }) => {
    const { results } = await c.env.DB.prepare(
      `SELECT a.email, u.id, u.role, coalesce(q.daily_credits, 50) AS dailyCredits,
            coalesce(q.monthly_credits, 500) AS monthlyCredits
     FROM allowlist a LEFT JOIN users u USING(email)
     LEFT JOIN ai_allocations q ON q.user_id = u.id ORDER BY a.email`,
    ).all<Entry>();
    return results;
  });

const invitation = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
});
const credits = z.int().nonnegative().optional();
const userPatch = z
  .strictObject({
    id: z.string().min(1),
    role: z.enum(["member", "operator"]).optional(),
    dailyCredits: credits,
    monthlyCredits: credits,
  })
  .refine(
    (p) =>
      p.role !== undefined ||
      p.dailyCredits !== undefined ||
      p.monthlyCredits !== undefined,
  );

type Patch = Omit<z.infer<typeof userPatch>, "id">;

type Change =
  | { action: "allowlist.add" | "allowlist.remove"; email: string }
  | { action: "user.update"; id: string; patch: Patch };

const invite = operator
  .route({ method: "POST", path: "/admin/allowlist", successStatus: 201 })
  .input(invitation)
  .handler(({ context: { c }, input }) =>
    change(c, { action: "allowlist.add", ...input }),
  );

const revoke = operator
  .route({ method: "DELETE", path: "/admin/allowlist" })
  .input(invitation)
  .handler(({ context: { c }, input }) =>
    change(c, { action: "allowlist.remove", ...input }),
  );

const updateUser = operator
  .route({ method: "PATCH", path: "/admin/users/{id}" })
  .input(userPatch)
  .handler(({ context: { c }, input: { id, ...patch } }) =>
    change(c, { action: "user.update", id, patch }),
  );

const targets = {
  "allowlist.add":
    "SELECT ?1 AS email, NULL AS role WHERE NOT EXISTS (SELECT 1 FROM allowlist WHERE email = ?1)",
  "allowlist.remove":
    "SELECT email, role FROM allowlist LEFT JOIN users USING(email) WHERE email = ?1",
  "user.update":
    "SELECT email, role FROM allowlist JOIN users USING(email) WHERE id = ?1",
};

async function change(c: Ctx, request: Change) {
  const { DB } = c.env;
  const id = ulid();
  const { action } = request;
  const target = action === "user.update" ? request.id : request.email;
  const patch = action === "user.update" ? request.patch : {};
  const role = action === "allowlist.remove" ? "member" : patch.role;

  // The audit row authorizes the writes in this same D1 transaction.
  const actor = c.get("user");
  const statements = [
    DB.prepare(targets[action]).bind(target),
    DB.prepare(
      `INSERT INTO audit_log(id, actor_user_id, action, target, detail)
       SELECT ?2, actor.id, ?3, t.email,
              CASE WHEN ?3 = 'allowlist.remove' AND t.role = 'operator'
                   THEN json_object('role', 'member') ELSE ?4 END
       FROM (${targets[action]}) t CROSS JOIN users actor
       JOIN allowlist a ON a.email = actor.email
       WHERE actor.id=?5 AND actor.role='operator'
         AND (?7='access' OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=actor.id
           AND s.id=?8 AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
         AND (coalesce(?6, '') != 'member' OR EXISTS (
           SELECT 1 FROM users JOIN allowlist USING(email)
           WHERE role = 'operator' AND email != t.email
         ))`,
    ).bind(
      target,
      id,
      action,
      JSON.stringify(patch),
      actor.id,
      role ?? null,
      actor.authMode,
      c.get("session") ?? null,
    ),
  ];
  if (role)
    statements.push(
      DB.prepare(
        "UPDATE users SET role = ? WHERE email = (SELECT target FROM audit_log WHERE id = ?)",
      ).bind(role, id),
    );
  if (action === "allowlist.add")
    statements.push(
      DB.prepare(
        "INSERT INTO allowlist(email, added_by) SELECT target, actor_user_id FROM audit_log WHERE id = ?",
      ).bind(id),
    );
  if (action === "allowlist.remove")
    statements.push(
      DB.prepare(
        "DELETE FROM allowlist WHERE email = (SELECT target FROM audit_log WHERE id = ?)",
      ).bind(id),
    );
  if (patch.dailyCredits !== undefined || patch.monthlyCredits !== undefined)
    statements.push(
      DB.prepare(
        `INSERT INTO ai_allocations(user_id, daily_credits, monthly_credits)
       SELECT u.id, coalesce(?1, 50), coalesce(?2, 500)
       FROM audit_log l JOIN users u ON u.email = l.target WHERE l.id = ?3
       ON CONFLICT(user_id) DO UPDATE SET daily_credits = coalesce(?1, daily_credits),
         monthly_credits = coalesce(?2, monthly_credits)`,
      ).bind(patch.dailyCredits ?? null, patch.monthlyCredits ?? null, id),
    );

  const [candidate, audit] = await DB.batch(statements);
  if (!candidate.results.length) {
    if (action === "allowlist.add")
      throw new ORPCError("CONFLICT", { message: "すでに招待済みです。" });
    throw new ORPCError("NOT_FOUND", { message: "利用者が見つかりません。" });
  }
  if (!audit.meta.changes)
    throw new ORPCError("CONFLICT", {
      message: "変更できません。運営者を少なくとも1人残してください。",
    });
  return { ok: true };
}

const reports = operator
  .route({ method: "GET", path: "/admin/artifact-reports" })
  .handler(async ({ context: { c } }) => {
    const { results } = await c.env.DB.prepare(
      `SELECT r.id, d.title, r.reason, a.content, r.created_at AS createdAt,
            a.passage_id AS passageId, d.id AS documentId
     FROM artifact_reports r JOIN artifacts a ON a.id = r.artifact_id
     JOIN published d ON d.id = a.document_id
     ORDER BY r.created_at DESC, r.rowid DESC`,
    ).all<{
      id: string;
      title: string;
      reason: string;
      content: string;
      createdAt: string;
      passageId: string | null;
      documentId: string;
    }>();
    return results;
  });

const audit = operator
  .route({ method: "GET", path: "/admin/audit-log" })
  .handler(async ({ context: { c } }) => {
    const { results } = await c.env.DB.prepare(
      `SELECT l.id, coalesce(u.email, '削除済み') AS actor, l.action, l.target,
            l.detail, l.created_at AS createdAt
     FROM audit_log l LEFT JOIN users u ON u.id = l.actor_user_id
     ORDER BY l.created_at DESC, l.rowid DESC`,
    ).all<{
      id: string;
      actor: string;
      action: Change["action"];
      target: string;
      detail: string;
      createdAt: string;
    }>();
    return results.map((row) => ({
      ...row,
      detail: JSON.parse(row.detail) as Patch,
    }));
  });

export const admin = { allowlist, invite, revoke, updateUser, reports, audit };
