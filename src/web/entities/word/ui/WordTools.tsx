import { Button, TextInput } from "@mantine/core";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { wordMatcher } from "../../../../shared/vocabulary";
import { rpc, type Passage } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import "./words.css";

type Rate = Awaited<ReturnType<typeof rpc.knownRate>>;
const Words = createContext<{
  rate?: Rate;
  match: ReturnType<typeof wordMatcher>;
  refresh: () => void;
} | null>(null);

export function WordProvider({
  docId,
  children,
}: {
  docId: string;
  children: ReactNode;
}) {
  const [rate, setRate] = useState<Rate>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    rpc
      .knownRate({ id: docId })
      .then((data) => {
        if (active) setRate(data);
      })
      .catch(notify);
    return () => {
      active = false;
    };
  }, [docId, revision]);
  const match = useMemo(() => wordMatcher(rate?.terms ?? []), [rate]);
  return (
    <Words.Provider
      value={{ rate, match, refresh: () => setRevision((n) => n + 1) }}
    >
      {children}
    </Words.Provider>
  );
}

const labels = { known: "既知", learning: "学習中" };
export function WordStatus({
  state,
  count,
}: {
  state: keyof typeof labels;
  count?: number;
}) {
  return (
    <span className={"term-" + state}>
      {labels[state]} {count}
    </span>
  );
}

export function WordText({ text }: { text: string }) {
  const words = useContext(Words);
  if (!words?.rate?.terms.length) return text;
  const { matches } = words.match(text);
  let end = 0;
  const parts: ReactNode[] = [];
  for (const m of matches) {
    parts.push(
      text.slice(end, m.start),
      <span key={m.start} className={"term-" + m.state} title={labels[m.state]}>
        {text.slice(m.start, m.end)}
      </span>,
    );
    end = m.end;
  }
  return (
    <>
      {parts}
      {text.slice(end)}
    </>
  );
}

type ToolsProps = {
  docId: string;
  passageId: string;
  selection: string;
  sentences: Passage["sentences"];
};
export function WordRate() {
  const { rate } = useContext(Words)!;
  return (
    <div className="word-tools">
      {rate && (
        <div
          className="word-rate"
          title="教材内の英単語の延べ数に占める既知語の割合"
        >
          <strong>既知語率 {Number((rate.rate * 100).toFixed(1))}%</strong>
          <WordStatus state="known" count={rate.known} />
          <WordStatus state="learning" count={rate.learning} />
        </div>
      )}
    </div>
  );
}
export function WordTools(props: ToolsProps) {
  return (
    <div className="word-tools">
      <WordForm
        key={[props.docId, props.passageId, props.selection].join("/")}
        {...props}
      />
    </div>
  );
}

function WordForm({ selection, sentences }: ToolsProps) {
  const { refresh } = useContext(Words)!;
  const [surface, choose] = useState(selection);
  const [meaning, define] = useState("");
  const [pending, wait] = useState(false);
  const [saved, confirm] = useState("");
  const term = surface.trim();
  const [sentenceId, setSentenceId] = useState("");
  const candidates = sentences.filter((s) => term && s.text.includes(term));
  const source = candidates.find((s) => s.id === sentenceId) ?? candidates[0];
  async function save() {
    if (!source || pending) return;
    wait(true);
    try {
      await rpc.saveWord({ sentenceId: source.id, surface: term, meaning });
      confirm(term);
      choose("");
      define("");
      refresh();
    } catch (e) {
      notify(e);
    } finally {
      wait(false);
    }
  }
  return (
    <div>
      {sentences.length ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <TextInput
            label="英単語・フレーズ"
            value={surface}
            onChange={(e) => choose(e.currentTarget.value)}
            maxLength={160}
            description="選択中の段落から語句を選ぶか、入力してください。"
            error={
              term && !source
                ? "同じ文に含まれる語句を入力してください。"
                : undefined
            }
          />
          {candidates.length > 1 && (
            <label>
              出典の文
              <select
                value={source.id}
                onChange={(e) => setSentenceId(e.currentTarget.value)}
              >
                {candidates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.ordinal + 1} 文目
                  </option>
                ))}
              </select>
            </label>
          )}
          {source && <p lang="en">{source.text}</p>}
          <TextInput
            label="意味（任意）"
            maxLength={500}
            value={meaning}
            onChange={(e) => define(e.currentTarget.value)}
          />
          <Button type="submit" disabled={!source} loading={pending}>
            語彙帳に保存
          </Button>
          {saved && (
            <div role="status">
              「{saved}」を保存しました。<a href="#vocabulary">復習する</a>
            </div>
          )}
        </form>
      ) : (
        <p>本文の段落を選ぶと語句を保存できます。</p>
      )}
    </div>
  );
}
