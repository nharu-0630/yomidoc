import { ulid } from "ulid";

const credits = {
  qa: 3,
  explain: 2,
  free_text_feedback: 2,
  proposal_wording: 1,
};

type Totals = {
  dailyUsed: number;
  monthlyUsed: number;
  dailyLimit: number;
  monthlyLimit: number;
  neuronsRemaining: number;
};

const totals = `
  SELECT coalesce(sum(credits) FILTER (WHERE created_at >= date('now')), 0) AS dailyUsed,
         coalesce(sum(credits), 0) AS monthlyUsed,
         coalesce((SELECT daily_credits FROM ai_allocations WHERE user_id = ?1), 50) AS dailyLimit,
         coalesce((SELECT monthly_credits FROM ai_allocations WHERE user_id = ?1), 500) AS monthlyLimit,
         max(0, 10000
           - (SELECT total(neurons) FROM ai_usage WHERE created_at >= date('now'))
           - (SELECT total(neurons) FROM anonymous_usage WHERE day = date('now'))) AS neuronsRemaining
  FROM ai_usage
  WHERE user_id = ?1 AND created_at >= date('now', 'start of month')`;

export async function usage(db: D1Database, userId: string) {
  const row = (await db.prepare(totals).bind(userId).first<Totals>())!;
  return {
    ...row,
    dailyRemaining: Math.max(0, row.dailyLimit - row.dailyUsed),
    monthlyRemaining: Math.max(0, row.monthlyLimit - row.monthlyUsed),
  };
}

export async function reserve(
  db: D1Database,
  userId: string,
  task: keyof typeof credits,
  neurons: number,
  model = "",
): Promise<string | null> {
  if (!Number.isFinite(neurons) || neurons <= 0) return null;
  return db
    .prepare(
      `INSERT INTO ai_usage (id, user_id, task, credits, neurons, model, status)
       SELECT ?2, ?1, ?3, ?4, ?5, ?6, 'pending' FROM (${totals})
       WHERE dailyUsed + ?4 <= dailyLimit
         AND monthlyUsed + ?4 <= monthlyLimit
         AND ?5 <= neuronsRemaining
       RETURNING id`,
    )
    .bind(userId, ulid(), task, credits[task], neurons, model)
    .first<string>("id");
}

export async function finish(
  db: D1Database,
  usageId: string,
  tokensIn: number,
  tokensOut: number,
  neurons: number,
  elapsedMs = 0,
) {
  await db
    .prepare(
      `UPDATE ai_usage
       SET status = 'success', elapsed_ms = ?, tokens_in = ?, tokens_out = ?, neurons = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(elapsedMs, tokensIn, tokensOut, neurons, usageId)
    .run();
}

export async function fail(db: D1Database, usageId: string, elapsedMs = 0) {
  // A failed response may still have consumed the provider's shared quota.
  await db
    .prepare(
      `UPDATE ai_usage SET status = 'failed', elapsed_ms = ?, credits = 0
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(elapsedMs, usageId)
    .run();
}
