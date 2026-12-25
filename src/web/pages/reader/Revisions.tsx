import { useEffect, useState } from "react";
import { rpc } from "../../shared/api";
import { jump, notify } from "../../shared/ui";

export function Revisions({
  docId,
  onJump = jump,
}: {
  docId: string;
  onJump?: (id: string) => void;
}) {
  const [revision, set] = useState<Awaited<ReturnType<typeof rpc.revision>>>();
  useEffect(() => {
    if (!docId.includes("@")) return;
    rpc.revision({ id: docId }).then(set).catch(notify);
  }, [docId]);
  if (!revision?.changes.length) return null;
  return (
    <details className="thread">
      <summary>
        第{revision.version}版の変更箇所を再読（{revision.changes.length}件）
      </summary>
      {revision.changes.map((p) => (
        <button key={p.id} onClick={() => onJump(p.id)}>
          原文 {p.ordinal + 1}　
          <span lang="en">
            {p.text.slice(0, 64)}
            {p.text.length > 64 ? "…" : ""}
          </span>
        </button>
      ))}
    </details>
  );
}
