import { Button, NativeSelect, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { rpc, type User } from "../../../shared/api";
import { notify, Results } from "../../../shared/ui";
import "./Admin.css";

const roles = { member: "利用者", operator: "運営" };
const roleOptions = Object.entries(roles).map(([value, label]) => ({
  value,
  label,
}));
const limits = [
  ["dailyCredits", "日次上限"],
  ["monthlyCredits", "月次上限"],
] as const;
type Settings = {
  role: keyof typeof roles;
  dailyCredits: number;
  monthlyCredits: number;
};
const actions = {
  "allowlist.add": "追加",
  "allowlist.remove": "削除",
  "user.update": "設定変更",
};
const taskNames: Record<string, string> = {
  qa: "質問",
  explain: "解説",
  proposal_wording: "学習パスの提案",
  free_text_feedback: "自由記述の添削",
};
const statuses: Record<string, string> = {
  success: "成功",
  failed: "失敗",
  pending: "処理中",
  unknown: "状態不明",
};

const { allowlist, reports, audit, aiRequests } = rpc.admin;
type Entry = Awaited<ReturnType<typeof allowlist>>[number];

function useList<T>(load: () => Promise<T[]>) {
  const [items, set] = useState<T[] | null>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    load()
      .then((rows) => {
        if (current) set(rows);
      })
      .catch((error) => {
        if (current) {
          set(null);
          notify(error);
        }
      });
    return () => {
      current = false;
    };
  }, [load, revision]);
  return { items, reload: () => refresh((n) => n + 1) };
}

function Members({ user }: { user: User }) {
  const { items, reload } = useList(allowlist);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function save(
    request: Promise<unknown>,
    message: string,
    ownAccount = false,
  ) {
    setBusy(true);
    setStatus("");
    try {
      await request;
      if (ownAccount) {
        const me = await rpc.me().catch(() => null);
        if (me?.role !== "operator") {
          location.reload();
          return;
        }
        Object.assign(user, me);
      }
      setStatus(message);
      reload();
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form
        className="invite"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const email = String(new FormData(form).get("email"));
          void save(
            rpc.admin.invite({ email }).then(() => form.reset()),
            "メールアドレスを追加しました。",
          );
        }}
      >
        <TextInput
          size="md"
          label="Google アカウントのメールアドレス"
          type="email"
          name="email"
          autoComplete="off"
          required
          withAsterisk={false}
          disabled={busy}
        />
        <Button size="md" type="submit" disabled={busy}>
          追加
        </Button>
      </form>
      <div role="status" className="muted">
        {status}
      </div>
      <h2>権限と AI クレジット</h2>
      {items === undefined && (
        <p className="pending" role="status">
          読み込み中…
        </p>
      )}
      {items === null && (
        <Button size="md" variant="default" onClick={reload}>
          再読み込み
        </Button>
      )}
      {items?.map((entry) => (
        <Member
          key={JSON.stringify(entry)}
          entry={entry}
          self={entry.id === user.id}
          busy={busy}
          save={save}
        />
      ))}
    </>
  );
}

function Member({
  entry,
  self,
  busy,
  save,
}: {
  entry: Entry;
  self: boolean;
  busy: boolean;
  save: (
    request: Promise<unknown>,
    message: string,
    ownAccount: boolean,
  ) => Promise<void>;
}) {
  const [changes, setChanges] = useState<Partial<Settings>>({});
  const changed = Object.keys(changes).length > 0;
  return (
    <form
      className="member"
      aria-label={entry.email}
      onChange={(event) => {
        if (entry.id === null) return;
        const data = new FormData(event.currentTarget);
        const role = data.get("role") as Settings["role"];
        const patch: Partial<Settings> = {};
        if (role !== entry.role) patch.role = role;
        for (const [name] of limits) {
          const value = Number(data.get(name));
          if (value !== entry[name]) patch[name] = value;
        }
        setChanges(patch);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (entry.id === null || !changed) return;
        const leave = self && changes.role === "member";
        if (
          leave &&
          !confirm(
            "自分の運営権限を外すと、管理画面を開けなくなります。続けますか？",
          )
        )
          return;
        void save(
          rpc.admin.updateUser({ id: entry.id, ...changes }),
          entry.email + " の設定を保存しました。",
          self,
        );
      }}
    >
      <span>{entry.email}</span>
      {entry.id === null ? (
        <small>初回ログイン待ち</small>
      ) : (
        <>
          <NativeSelect
            size="md"
            label="権限"
            name="role"
            defaultValue={entry.role}
            disabled={busy}
            data={roleOptions}
          />
          {limits.map(([name, label]) => (
            <TextInput
              key={name}
              size="md"
              label={label}
              name={name}
              type="number"
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              defaultValue={entry[name]}
              required
              withAsterisk={false}
              disabled={busy}
            />
          ))}
          <Button
            size="md"
            type="submit"
            variant="default"
            disabled={busy || !changed}
          >
            保存
          </Button>
        </>
      )}
      <Button
        size="md"
        type="button"
        variant="subtle"
        color="#823424"
        disabled={busy}
        onClick={() => {
          if (
            confirm(
              entry.email +
                " の利用を停止します。" +
                (entry.role === "operator" ? "運営権限も外れます。" : "") +
                "ログイン中の端末からもログアウトします。削除しますか？",
            )
          )
            void save(
              rpc.admin.revoke({ email: entry.email }),
              entry.email + " を削除しました。",
              self,
            );
        }}
      >
        削除
      </Button>
    </form>
  );
}

function timestamp(iso: string) {
  return (
    <time className="muted" dateTime={iso}>
      {new Date(iso).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}
    </time>
  );
}

function Reports() {
  const { items } = useList(reports);
  return (
    <Results items={items} empty="誤りの指摘はありません。">
      {(report) => (
        <section className="card" key={report.id}>
          <a
            href={
              "#read/" +
              report.documentId +
              (report.passageId ? "/" + report.passageId : "")
            }
          >
            {report.title}
          </a>
          {timestamp(report.createdAt)}
          <p>
            <strong>指摘内容</strong>　{report.reason}
          </p>
          <p>
            <strong>対象の記述</strong>　{report.content}
          </p>
        </section>
      )}
    </Results>
  );
}

function AuditLog() {
  const { items } = useList(audit);
  return (
    <Results items={items} empty="管理操作の履歴はありません。">
      {({ id, createdAt, actor, target, action, detail }) => (
        <section className="audit-entry" key={id}>
          {timestamp(createdAt)}
          <strong>{actions[action]}</strong>
          <span>操作した人　{actor}</span>
          <span>対象　{target}</span>
          {Object.keys(detail).length > 0 && (
            <div>
              {detail.role && <span>権限　{roles[detail.role]}</span>}
              {limits.map(
                ([name, label]) =>
                  detail[name] !== undefined && (
                    <span key={name}>
                      {label}　{detail[name]}
                    </span>
                  ),
              )}
            </div>
          )}
        </section>
      )}
    </Results>
  );
}

function AiRequests() {
  const { items } = useList(aiRequests);
  return (
    <Results items={items} empty="AI の利用履歴はありません。">
      {(request) => (
        <section className="audit-entry" key={request.id}>
          {timestamp(request.createdAt)}
          <strong>{taskNames[request.task] ?? "その他"}</strong>
          <span>{request.email}</span>
          <span>{request.model || "モデル不明"}</span>
          <div>
            <strong>{statuses[request.status] ?? "状態不明"}</strong>
            {request.elapsedMs !== null && (
              <span>{request.elapsedMs.toLocaleString("ja-JP")} ms</span>
            )}
            <span>{request.credits} クレジット</span>
            <span>推定 {request.neurons.toLocaleString("ja-JP")} Neurons</span>
            {request.tokensIn || request.tokensOut ? (
              <>
                <span>
                  入力 {request.tokensIn.toLocaleString("ja-JP")} トークン
                </span>
                <span>
                  出力 {request.tokensOut.toLocaleString("ja-JP")} トークン
                </span>
              </>
            ) : (
              <span>トークン数不明</span>
            )}
          </div>
        </section>
      )}
    </Results>
  );
}

const pages = {
  "#admin": "利用者",
  "#admin/ai": "AI 利用履歴",
  "#admin/reports": "誤りの指摘",
  "#admin/audit": "監査履歴",
};
export function Admin({ user }: { user: User }) {
  const page = Object.hasOwn(pages, location.hash) ? location.hash : "#admin";
  return (
    <div className="admin">
      <h1>管理</h1>
      <nav aria-label="管理">
        {Object.entries(pages).map(([href, label]) => (
          <a
            key={href}
            href={href}
            aria-current={page === href ? "page" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      {page === "#admin/ai" ? (
        <AiRequests />
      ) : page === "#admin/reports" ? (
        <Reports />
      ) : page === "#admin/audit" ? (
        <AuditLog />
      ) : (
        <Members user={user} />
      )}
    </div>
  );
}
