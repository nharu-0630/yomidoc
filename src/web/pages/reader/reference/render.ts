import mermaid from "mermaid/slim";
import flowchart from "@mermaid-js/diagram-flowchart";

mermaid.registerPlugins([flowchart]);
mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

export async function render(source: string) {
  const { svg } = await mermaid.render("reference-diagram", source);
  const graph = new DOMParser()
    .parseFromString(svg, "image/svg+xml")
    .querySelector("svg");
  if (!graph) throw new Error("invalid flowchart");
  graph.setAttribute("role", "group");
  graph.setAttribute("aria-label", "構成図");
  graph.setAttribute("width", String(graph.viewBox.baseVal.width));
  return graph;
}
