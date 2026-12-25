import { jump } from "../../../shared/ui";
import type { rpc } from "../../../shared/api";
export type Answer = Awaited<ReturnType<typeof rpc.explain>>;
export const scopes = {
  selection: "選択箇所",
  section: "セクション",
  document: "教材全体",
  library: "全教材",
};
export function Citation({ pid }: { pid: string }) {
  const [id, n] = pid.split(":p");
  return (
    <a href={"#read/" + id + "/" + pid} onClick={() => jump(pid)}>
      原文 {Number(n) + 1}
    </a>
  );
}
export function AnswerView({
  result,
  archived = [],
}: {
  result: Answer;
  archived?: { id: string; version: number }[];
}) {
  return (
    <div className="aid">
      <strong>{result.citations.length ? "AI 回答" : "根拠なし"}</strong>
      <p>{result.answer}</p>
      {result.inference && (
        <>
          <strong>推論・補足</strong>
          <p>{result.inference}</p>
        </>
      )}
      <div className="citations">
        {result.citations.map((pid) =>
          archived.some((a) => a.id === pid) ? (
            <small key={pid}>旧版の原文 {Number(pid.split(":p")[1]) + 1}</small>
          ) : (
            <Citation key={pid} pid={pid} />
          ),
        )}
      </div>
    </div>
  );
}
