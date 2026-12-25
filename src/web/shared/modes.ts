export const modes = {
  none: "原文のみ",
  word: "語注",
  phrase: "フレーズ",
  sentence: "文ごとに対訳",
  paragraph: "段落の翻訳",
  section: "セクションの翻訳",
  page: "ページの翻訳",
  one_line: "1行要約",
  per_paragraph: "段落ごとに要約",
  detailed: "詳細な要約",
  explanation: "構文・語句の解説",
};
export const modeLabel = (mode: string) =>
  modes[mode as keyof typeof modes] ?? "原文のみ";
