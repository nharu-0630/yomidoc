const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
export function words(input: string) {
  return Array.from(segmenter.segment(input))
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);
}
