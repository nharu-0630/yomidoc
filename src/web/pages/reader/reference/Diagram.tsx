import { useEffect, useRef, useState } from "react";
import { Button } from "@mantine/core";
import { diagramSources } from "../../../../shared/diagram";
import { rpc } from "../../../shared/api";

type DiagramData = Awaited<ReturnType<typeof rpc.artifacts>>[number];
type Props = { docId: string; passageId: string; go: (id: string) => void };

function Graph({
  diagram,
  passageId,
  go,
}: { diagram: DiagramData } & Pick<Props, "passageId" | "go">) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"pending" | "error" | "ready">(
    "pending",
  );
  const [fit, setFit] = useState(true);
  const [options, setOptions] = useState<ReturnType<typeof diagramSources>>();
  const [overflow, setOverflow] = useState(false);
  const [report, setReport] = useState("");
  const navigate = useRef(go);
  useEffect(() => {
    navigate.current = go;
  }, [go]);
  useEffect(() => {
    let disposed = false;
    async function draw() {
      const sources = diagramSources(diagram.content, diagram.citations);
      const { render } = await import("./render");
      const graph = await render(diagram.content);
      const nodes = graph.querySelectorAll<SVGGElement>(".node[data-id]");
      if (nodes.length !== sources.size) throw new Error("unmapped diagram");
      for (const node of nodes) {
        const source = sources.get(node.dataset.id!);
        if (!source) throw new Error("unmapped node");
        const { label, passageId } = source;
        node.setAttribute("role", "link");
        node.setAttribute("aria-label", label + " の原文へ");
        node.setAttribute("tabindex", "0");
        node.dataset.passage = passageId;
        node.onclick = () => navigate.current(passageId);
        node.onkeydown = (e) => {
          if (e.key === "Enter") navigate.current(passageId);
        };
      }
      if (!disposed && container.current) {
        container.current.replaceChildren(graph);
        setOverflow(
          graph.viewBox.baseVal.width > container.current.clientWidth,
        );
        setOptions(sources);
        setStatus("ready");
      }
    }
    draw().catch(() => {
      if (!disposed) setStatus("error");
    });
    return () => {
      disposed = true;
    };
  }, [diagram]);
  useEffect(() => {
    for (const node of container.current?.querySelectorAll<SVGGElement>(
      ".node",
    ) ?? []) {
      node.classList.toggle("reading-here", node.dataset.passage === passageId);
    }
  }, [status, passageId]);
  return (
    <div>
      {status === "pending" && <p role="status">図を描画中…</p>}
      {status === "error" && (
        <p role="alert">図を表示できません。出典から原文を確認してください。</p>
      )}
      {overflow && (
        <div className="reference-scale">
          <small>{fit ? "全体を表示中" : "左右にスクロールできます"}</small>
          <Button variant="subtle" onClick={() => setFit(!fit)}>
            {fit ? "原寸表示" : "全体表示"}
          </Button>
        </div>
      )}
      <div className="reference-graph" data-fit={fit} ref={container} />
      {overflow && options && (
        <select
          aria-label="図の項目から原文へ"
          defaultValue=""
          className="reference-select"
          onChange={(e) => go(e.target.value)}
        >
          <option disabled value="">
            図の項目から原文へ
          </option>
          {[...options].map(([key, source]) => (
            <option key={key} value={source.passageId}>
              {source.label}
            </option>
          ))}
        </select>
      )}
      <div className="reference-sources">
        {diagram.citations.map((id) => (
          <Button key={id} size="sm" variant="subtle" onClick={() => go(id)}>
            原文 {Number(id.split(":p")[1]) + 1}
          </Button>
        ))}
        <Button
          size="sm"
          variant="subtle"
          color="gray"
          onClick={() => {
            const reason = prompt("誤りの内容を入力してください");
            if (reason?.trim())
              rpc
                .report({ id: diagram.id, reason })
                .then(() => setReport("指摘を記録しました"))
                .catch(() =>
                  setReport("送信できませんでした。再度お試しください。"),
                );
          }}
        >
          誤りを報告
        </Button>
      </div>
      {report && <p role="status">{report}</p>}
    </div>
  );
}

export function Diagram({ docId, passageId, go }: Props) {
  const [diagrams, setDiagrams] = useState<DiagramData[] | null>();
  useEffect(() => {
    rpc
      .artifacts({ id: docId, kind: "diagram" })
      .then(setDiagrams)
      .catch(() => setDiagrams(null));
  }, [docId]);
  if (!diagrams)
    return (
      <p role="status">
        {diagrams === null ? "図解を読み込めませんでした。" : "読み込み中…"}
      </p>
    );
  if (!diagrams.length) return <p>この教材に図解はありません。</p>;
  return (
    <>
      <p>AI 生成の図解です。各項目を選ぶと対応する原文に戻ります。</p>
      {diagrams.map((diagram) => (
        <Graph
          key={diagram.id}
          diagram={diagram}
          passageId={passageId}
          go={go}
        />
      ))}
    </>
  );
}
