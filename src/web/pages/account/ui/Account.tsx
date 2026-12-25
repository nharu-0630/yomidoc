import { useState } from "react";
import { Button, Group, Stack, TextInput } from "@mantine/core";
import { rpc, type User } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import "./account.css";

async function download() {
  const data = await rpc.exportLearning();
  const file = new Blob([JSON.stringify(data, null, 2) + "\n"], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `yomidoc-${data.exportedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Account({ user }: { user: User }) {
  const [busy, setBusy] = useState<"export" | "delete">();
  const [confirming, confirm] = useState(false);
  const [email, setEmail] = useState("");
  const matches = email.trim().toLowerCase() === user.email;
  async function run(action: "export" | "delete") {
    if (busy) return;
    setBusy(action);
    try {
      if (action === "export") await download();
      else if (matches) {
        await rpc.deleteAccount({});
        location.replace(
          user.authMode === "access" ? "/cdn-cgi/access/logout" : "/",
        );
      }
    } catch (e) {
      notify(e);
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <Stack className="account" maw={680} mx="auto" gap="var(--space-4)">
      <div>
        <h1>アカウント</h1>
        {user.email}
      </div>
      <section>
        <h2>学習データの保存</h2>
        <p>
          語彙、ハイライト、メモ、質問履歴、学習進捗、設定を JSON
          でダウンロードできます。ファイルには個人情報が含まれます。
        </p>
        <p>
          データの保持は Cloudflare
          の標準範囲に限られます。独自の定期バックアップはありません。必要に応じて手元に保存してください。
        </p>
        <Button
          loading={busy === "export"}
          disabled={!!busy}
          onClick={() => void run("export")}
        >
          JSON をダウンロード
        </Button>
      </section>
      <section>
        <h2>アカウントの削除</h2>
        <p>
          自分の学習データと設定がすべて削除され、全端末でログアウトします。元に戻せません。再利用には新たな招待が必要です。
        </p>
        {user.role === "operator" && (
          <p>最後の運営者は、先に別の利用者へ運営権限を付与してください。</p>
        )}
        {!confirming ? (
          <Button
            variant="outline"
            color="red"
            disabled={!!busy}
            onClick={() => confirm(true)}
          >
            削除手続きに進む
          </Button>
        ) : (
          <Stack>
            <TextInput
              label="確認のため自分のメールアドレスを入力"
              autoComplete="off"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <Group gap="var(--space-2)">
              <Button
                variant="default"
                disabled={!!busy}
                onClick={() => {
                  setEmail("");
                  confirm(false);
                }}
              >
                キャンセル
              </Button>
              <Button
                color="red"
                disabled={!matches || !!busy}
                loading={busy === "delete"}
                onClick={() => void run("delete")}
              >
                アカウントを削除する
              </Button>
            </Group>
          </Stack>
        )}
      </section>
    </Stack>
  );
}
