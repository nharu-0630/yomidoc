import { Button, Group } from "@mantine/core";
import { useEffect, useState } from "react";
import { rpc } from "../../shared/api";
import { notify } from "../../shared/ui";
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
      <a href="#learning">学習パスへ</a>
    </Group>
  );
}
