export function diagramSources(content: string, citations: string[]) {
  const [header, ...edges] = content.trim().split("\n");
  const mapping = edges.pop()?.match(/^%% sources (.+)$/);
  if (!/^flowchart (LR|TD|TB)$/.test(header) || !mapping || !edges.length)
    throw new Error("missing diagram sources");
  const sources = new Map(Object.entries<string>(JSON.parse(mapping[1])));
  const nodes = new Map<string, { label: string; passageId: string }>();
  for (const line of edges) {
    const chain = line.trim().split(/\s*<?-->\s*/);
    if (chain.length < 2) throw new Error("invalid diagram edge");
    for (const endpoint of chain) {
      const match = endpoint.match(
        /^([A-Za-z][A-Za-z0-9_]*)(?:\["([^"<>]+)"\])?$/,
      );
      if (!match) throw new Error("invalid diagram node");
      const [, id, label] = match;
      const passageId = sources.get(id);
      if (!passageId || !citations.includes(passageId))
        throw new Error("invalid diagram citation " + id);
      nodes.set(id, { label: label || nodes.get(id)?.label || id, passageId });
    }
  }
  if (nodes.size !== sources.size) throw new Error("unknown diagram node");
  return nodes;
}
