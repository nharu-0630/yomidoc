const irregular = new Map(
  Object.entries({
    be: ["am", "are", "is", "was", "were", "been", "being"],
    do: ["does", "did", "done", "doing"],
    have: ["has", "had", "having"],
    go: ["goes", "went", "gone"],
    get: ["got", "gotten"],
    run: ["ran"],
    send: ["sent"],
    write: ["wrote", "written"],
    make: ["made"],
    take: ["took", "taken"],
    build: ["built"],
    know: ["knew", "known"],
    find: ["found"],
    see: ["saw", "seen"],
    give: ["gave", "given"],
    choose: ["chose", "chosen"],
    provide: ["provided", "providing"],
    drive: ["drove", "driven"],
    store: ["stored", "storing"],
    use: ["used", "using"],
    save: ["saved", "saving"],
    move: ["moved", "moving"],
    child: ["children"],
    index: ["indices"],
    person: ["people"],
  }).flatMap(([base, forms]) => forms.map((form) => [form, base] as const)),
);

export function lemma(word: string) {
  const lower = word.toLowerCase().replace(/['’]s$/, "");
  const base = irregular.get(lower);
  if (base) return base;
  if (lower.length < 4 || /^[A-Z0-9]+$/.test(word)) return lower;
  if (/[^aeiou](ies|ied)$/.test(lower)) return lower.slice(0, -3) + "y";
  if (/(sses|xes|zes|ches|shes)$/.test(lower)) return lower.slice(0, -2);
  if (
    /[^sui]s$/.test(lower) &&
    !/^(this|was|its|analytics|always|news)$/.test(lower)
  )
    return lower.slice(0, -1);
  if (/^.{3,}(ing|ed)$/.test(lower)) {
    const stem = lower.replace(/(ing|ed)$/, "");
    if (
      /(at|iz|ur|iv|clud|abl|ang|creat|encod|manag|serv|scal|defin|configur|delet)$/.test(
        stem,
      )
    )
      return stem + "e";
    return stem.replace(/([bdgmnprt])\1$/, "$1");
  }
  return lower;
}

const segmenter = new Intl.Segmenter("en", { granularity: "word" });

function tokens(text: string) {
  return Array.from(segmenter.segment(text))
    .filter((s) => s.isWordLike && /[a-z]/i.test(s.segment))
    .map(({ segment, index }) => ({
      lemma: lemma(segment),
      start: index,
      end: index + segment.length,
    }));
}

export function normalizeTerm(text: string) {
  return tokens(text)
    .map((w) => w.lemma)
    .join(" ");
}

export type WordState = "known" | "learning";
type Term = { lemma: string; state: WordState };
export function wordMatcher(terms: Term[]) {
  const dictionary = new Map<string, { term: Term; words: string[] }[]>();
  for (const term of terms) {
    const words = term.lemma.split(" ");
    const list = dictionary.get(words[0]) ?? [];
    list.push({ term, words });
    dictionary.set(words[0], list);
  }
  for (const list of dictionary.values())
    list.sort((a, b) => b.words.length - a.words.length);
  return (text: string) => {
    const words = tokens(text);
    const matches: (Term & { start: number; end: number })[] = [];
    const counts = { known: 0, learning: 0, unknown: 0, total: words.length };
    for (let i = 0; i < words.length;) {
      const word = words[i];
      const match = dictionary
        .get(word.lemma)
        ?.find((entry) =>
          entry.words.every((w, j) => words[i + j]?.lemma === w),
        );
      if (!match) {
        counts.unknown++;
        i++;
        continue;
      }
      i += match.words.length;
      counts[match.term.state] += match.words.length;
      matches.push({ ...match.term, start: word.start, end: words[i - 1].end });
    }
    return { matches, counts };
  };
}
