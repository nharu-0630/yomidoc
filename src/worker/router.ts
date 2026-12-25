import { paths } from "./paths";
import { coach } from "./coaching";
import { revisions } from "./revisions";
import { account } from "./account";
import { diagnosis } from "./diagnosis";
import { reference } from "./reference";
import { checks } from "./checks";
import { vocabulary } from "./vocabulary";
import { admin, operator } from "./admin";
import { chat } from "./ai/chat";
import { ai } from "./ai/routes";
import { artifacts } from "./artifacts";
import { reader } from "./reader";
type AIRequest = {
  id: string;
  email: string;
  task: string;
  model: string;
  status: string;
  credits: number;
  neurons: number;
  tokensIn: number;
  tokensOut: number;
  createdAt: string;
  elapsedMs: number | null;
};
const aiRequests = operator
  .route({ method: "GET", path: "/admin/ai-requests" })
  .handler(
    async ({ context: { c } }) =>
      (
        await c.env.DB.prepare(
          `SELECT a.id,u.email,a.task,a.model,a.status,a.credits,a.neurons,
 a.tokens_in AS tokensIn,a.tokens_out AS tokensOut,a.created_at AS createdAt,a.elapsed_ms AS elapsedMs
 FROM ai_usage a JOIN users u ON a.user_id=u.id ORDER BY a.created_at DESC,a.rowid DESC`,
        ).all<AIRequest>()
      ).results,
  );
export const router = {
  ...reader,
  ...coach,
  ...paths,
  ...account,
  ...revisions,
  ...diagnosis,
  ...reference,
  ...checks,
  ...vocabulary,
  ...artifacts,
  ...chat,
  ...ai,
  admin: { ...admin, aiRequests },
};
export type Router = typeof router;
