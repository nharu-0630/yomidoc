import { Button } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { rpc, type Passage } from "../../shared/api";
import "./selection-translation.css";

type Props = {
  docId: string;
  passage: Passage;
  selection: string;
  startOffset?: number;
};

const languages = { sourceLanguage: "en", targetLanguage: "ja" };
type TranslatorAPI = {
  availability(
    options: typeof languages,
  ): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  create(
    options: typeof languages & {
      signal: AbortSignal;
      monitor: (monitor: EventTarget) => void;
    },
  ): Promise<{
    translate(text: string, options: { signal: AbortSignal }): Promise<string>;
    destroy(): void;
  }>;
};
const browser = window as Window & { Translator?: TranslatorAPI };

function sentenceIds({ passage, selection, startOffset }: Props) {
  const { text, sentences } = passage;
  let start = startOffset;
  if (start === undefined || !text.startsWith(selection, start)) {
    start = text.indexOf(selection);
    if (start < 0 || start !== text.lastIndexOf(selection)) return [];
  }
  const ids: string[] = [];
  let cursor = 0;
  for (const sentence of sentences) {
    const left = text.indexOf(sentence.text, cursor);
    if (left === -1) return [];
    cursor = left + sentence.text.length;
    if (left < start + selection.length && cursor > start)
      ids.push(sentence.id);
  }
  return ids;
}

function SavedTranslation(props: Props) {
  const [translations, set] = useState<string[] | null>();
  const ids = sentenceIds(props);
  const sentence = ids.length > 0;
  useEffect(() => {
    const targets = sentence ? ids : [props.passage.id];
    rpc
      .artifacts({
        id: props.docId,
        kind: "translation",
        granularity: sentence ? "sentence" : "paragraph",
      })
      .then((items) => {
        const pairs = new Map(
          items.map((item) => [item.targetId, item.content]),
        );
        set(targets.flatMap((id) => pairs.get(id) ?? []));
      })
      .catch(() => set(null));
  }, []);
  if (translations === undefined) return <small>保存済みの対訳を確認中…</small>;
  if (translations === null)
    return <small>保存済みの対訳を取得できませんでした。</small>;
  if (!translations.length)
    return <small>この箇所に保存済みの対訳はありません。</small>;
  return (
    <>
      <strong>
        {sentence
          ? "選択を含む文の保存済み対訳"
          : "選択を含む段落の保存済み対訳"}
      </strong>
      {translations.map((item, index) => (
        <p key={index}>{item}</p>
      ))}
    </>
  );
}

type State =
  | { kind: "checking" | "ready" | "unavailable" | "error" | "translating" }
  | { kind: "downloading"; percent: number }
  | { kind: "translated"; text: string };

function Translation(props: Props) {
  const [state, set] = useState<State>({ kind: "checking" });
  const controller = useRef<AbortController | null>(null);
  async function translate(
    api: TranslatorAPI,
    signal: AbortSignal,
    download: boolean,
  ) {
    set(
      download ? { kind: "downloading", percent: 0 } : { kind: "translating" },
    );
    try {
      const translator = await api.create({
        ...languages,
        signal,
        monitor(monitor) {
          monitor.addEventListener("downloadprogress", (event) => {
            if (!signal.aborted)
              set({
                kind: "downloading",
                percent: Math.round((event as ProgressEvent).loaded * 100),
              });
          });
        },
      });
      try {
        if (signal.aborted) return;
        set({ kind: "translating" });
        const text = await translator.translate(props.selection, { signal });
        if (!signal.aborted)
          set(text.trim() ? { kind: "translated", text } : { kind: "error" });
      } finally {
        translator.destroy();
      }
    } catch {
      if (!signal.aborted) set({ kind: "error" });
    }
  }
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    const { signal } = active;
    async function check() {
      const api = browser.Translator;
      const availability = await api?.availability(languages);
      if (signal.aborted) return;
      if (!api || !availability || availability === "unavailable")
        set({ kind: "unavailable" });
      else if (availability === "available")
        await translate(api, signal, false);
      else set({ kind: "ready" });
    }
    check().catch(() => {
      if (!signal.aborted) set({ kind: "unavailable" });
    });
    return () => active.abort();
  }, []);
  return (
    <div lang="ja" className="selection-translation" aria-live="polite">
      {state.kind === "checking" && <small>端末の翻訳機能を確認中…</small>}
      {state.kind === "ready" && (
        <>
          <small>
            選択範囲だけを訳すには、初回に英日翻訳のデータが必要です。
          </small>
          <Button
            color="orange.9"
            radius="xl"
            size="xs"
            onClick={() => {
              if (browser.Translator && controller.current)
                void translate(
                  browser.Translator,
                  controller.current.signal,
                  true,
                );
            }}
          >
            英日翻訳をダウンロード
          </Button>
        </>
      )}
      {state.kind === "downloading" && (
        <small>英日翻訳をダウンロード中… {state.percent}%</small>
      )}
      {state.kind === "translating" && <small>端末で翻訳中…</small>}
      {state.kind === "translated" && (
        <>
          <strong>選択範囲の翻訳 · この端末</strong>
          <p>{state.text}</p>
        </>
      )}
      {state.kind === "unavailable" && (
        <small>このブラウザーでは範囲翻訳を利用できません。</small>
      )}
      {state.kind === "error" && <small>端末での翻訳に失敗しました。</small>}
      {["ready", "unavailable", "error", "downloading"].includes(
        state.kind,
      ) && <SavedTranslation {...props} />}
    </div>
  );
}

export function SelectionTranslation(props: Props) {
  if (!props.selection.trim()) return null;
  return (
    <Translation
      key={JSON.stringify([
        props.docId,
        props.passage.id,
        props.startOffset,
        props.selection,
      ])}
      {...props}
    />
  );
}
