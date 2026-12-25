import { Button, Group } from "@mantine/core";
import { useEffect, useState } from "react";
import { rpc } from "../../shared/api";
import { notify } from "../../shared/ui";
function NextLesson({ docId }: { docId: string }) {
  const [next, setNext] = useState<{ documentId: string; title: string }>();
  useEffect(() => {
    let active = true;
    rpc
      .learningPaths()
      .then((plans) => {
        const items = plans.find((p) => p.id === "intro")?.items ?? [];
        const index = items.findIndex((item) => item.documentId === docId);
        if (active && index >= 0) setNext(items[index + 1]);
      })
      .catch(notify);
    return () => {
      active = false;
    };
  }, [docId]);
  return next ? (
    <a href={"#read/" + next.documentId}>次へ　{next.title} →</a>
  ) : null;
}
export function Completion({ docId }: { docId: string }) {
  const [completed, setCompleted] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    rpc
      .document({ id: docId })
      .then((d) => {
        if (active) setCompleted(d.status === "completed");
      })
      .catch(notify);
    return () => {
      active = false;
    };
  }, [docId]);
  async function toggle() {
    setSaving(true);
    try {
      await rpc.progress({
        id: docId,
        status: completed ? "reading" : "completed",
      });
      setCompleted(!completed);
    } catch (error) {
      notify(error);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Group mt="md">
      <Button
        disabled={completed === undefined}
        loading={saving}
        variant={completed ? "outline" : "filled"}
        onClick={toggle}
      >
        {completed ? "読了を取り消す" : "読了にする"}
      </Button>
      {docId.startsWith("intro-") && <NextLesson key={docId} docId={docId} />}
      <a href="#learning">学習パスへ</a>
    </Group>
  );
}
