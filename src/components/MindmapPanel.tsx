import { useMemo, useRef } from "react";
import { Download, GitFork, Sparkles, X } from "lucide-react";
import type { ChatSession, Dashboard } from "../lib/types";
import { workspaceLabel } from "../lib/format";
import { useToast } from "./ui";

interface MindBranch {
  id: string;
  title: string;
  color: string;
  children: string[];
}

function extractBranches(session: ChatSession | null, dashboard: Dashboard): MindBranch[] {
  const branches: MindBranch[] = [];
  const palette = ["#38bdf8", "#818cf8", "#34d399", "#f59e0b", "#ec4899", "#22d3ee"];

  // 1. Extract structured sections / tasks / key points from the active conversation
  if (session && session.messages.length > 0) {
    const recent = session.messages.slice(-6);
    const headings: Map<string, string[]> = new Map();
    let current = "Key Ideas";

    for (const msg of recent) {
      if (msg.role === "user") {
        const q = msg.content.split(/\r?\n/)[0].trim().slice(0, 44);
        if (q) {
          const list = headings.get("Goals & Requests") ?? [];
          if (!list.includes(q)) list.push(q);
          headings.set("Goals & Requests", list.slice(0, 4));
        }
        continue;
      }
      for (const raw of msg.content.split(/\r?\n/)) {
        const line = raw.trim();
        const h = line.match(/^#{1,3}\s+(.+)$/);
        if (h) {
          current = h[1].replace(/[*`]/g, "").trim().slice(0, 34);
          if (!headings.has(current)) headings.set(current, []);
          continue;
        }
        const b = line.match(/^(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s*)?(.+)$/);
        if (b) {
          const item = b[1].replace(/[*`]/g, "").trim().slice(0, 46);
          if (item.length > 3) {
            const list = headings.get(current) ?? [];
            if (list.length < 4 && !list.includes(item)) list.push(item);
            headings.set(current, list);
          }
        }
      }
    }

    let cIdx = 0;
    for (const [title, items] of headings.entries()) {
      if (items.length === 0 && headings.size > 1) continue;
      branches.push({
        id: `chat-${cIdx}`,
        title,
        color: palette[cIdx % palette.length],
        children: items.slice(0, 4),
      });
      cIdx += 1;
      if (branches.length >= 4) break;
    }
  }

  // 2. Workspace & RAG relations branch
  if (dashboard.workspace) {
    const wsChildren = [
      `${dashboard.workspace.files_indexed} files · ${dashboard.workspace.chunks} RAG chunks`,
      `${dashboard.memories} encrypted vault memories`,
      `${dashboard.mcp_online}/${dashboard.mcp_total} MCP tools online`,
    ];
    if (dashboard.workspace.note?.alive.headline) {
      wsChildren.unshift(dashboard.workspace.note.alive.headline.slice(0, 44));
    }
    branches.push({
      id: "ws-relations",
      title: `Workspace · ${workspaceLabel(dashboard.workspace.name)}`,
      color: "#38bdf8",
      children: wsChildren.slice(0, 4),
    });
  }

  // 3. Prep / Work workflow branch if map is sparse
  if (branches.length < 3) {
    branches.push(
      {
        id: "prep-node",
        title: "Prep Mode",
        color: "#a78bfa",
        children: ["RAG folder architecture", "SDKs & extensions", "Software & relations"],
      },
      {
        id: "work-node",
        title: "Work Mode · Ionity Horse",
        color: "#f59e0b",
        children: ["Skip approvals", "Multi-pass persistence", "Verify deliverables on disk"],
      },
    );
  }

  return branches.slice(0, 6);
}

export function MindmapPanel({
  session,
  dashboard,
  onSelectTopic,
  onClose,
}: {
  session: ChatSession | null;
  dashboard: Dashboard;
  onSelectTopic: (topic: string) => void;
  onClose?: () => void;
}) {
  const toast = useToast();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const branches = useMemo(() => extractBranches(session, dashboard), [session, dashboard]);

  const centerTitle = session?.title && session.title !== "New conversation"
    ? session.title.slice(0, 30)
    : dashboard.workspace
      ? workspaceLabel(dashboard.workspace.name)
      : "Ionity Fusion Mindmap";

  const width = 980;
  const height = 540;
  const cx = width / 2;
  const cy = height / 2;

  const downloadSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([xml], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ionity-fusion-mindmap.svg";
    a.click();
    URL.revokeObjectURL(url);
    toast("success", "Mindmap SVG downloaded.");
  };

  return (
    <div className={onClose ? "artifact-overlay" : "col gap-8"} role={onClose ? "dialog" : undefined}>
      <div className={onClose ? "artifact-sheet" : "card card-pad"} style={onClose ? { width: "min(1040px, 95vw)" } : undefined}>
        <div className={onClose ? "artifact-head" : "row-between mb-8"}>
          <div className="row gap-8" style={{ alignItems: "center" }}>
            <span className="head-ico"><GitFork size={13} /></span>
            <div>
              <b className="glare-head" style={{ fontSize: 14 }}>Live Mindmap</b>
              <div className="small muted">Click any branch or leaf node to focus AEDi on it.</div>
            </div>
          </div>
          <div className="row gap-6">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onSelectTopic(`Generate a deeper mindmap and prep/work plan for "${centerTitle}" covering folders, SDKs, relations and tasks.`)}>
              <Sparkles size={12} /> Expand with AEDi
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={downloadSvg}>
              <Download size={12} /> SVG
            </button>
            {onClose ? <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={15} /></button> : null}
          </div>
        </div>

        <div style={{ overflow: "auto", padding: onClose ? 12 : 0 }}>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            width="100%"
            style={{ display: "block", borderRadius: 12, background: "radial-gradient(circle at 50% 50%, #102046 0%, #070f23 100%)", border: "1px solid var(--line)" }}
          >
            {branches.map((branch, idx) => {
              const side = idx % 2 === 0 ? -1 : 1;
              const sideCount = Math.ceil(branches.length / 2);
              const row = Math.floor(idx / 2);
              const bx = cx + side * 225;
              const by = sideCount === 1 ? cy : 105 + (row * (height - 210)) / Math.max(1, sideCount - 1);

              return (
                <g key={branch.id}>
                  <path
                    d={`M ${cx} ${cy} C ${cx + side * 95} ${cy}, ${bx - side * 85} ${by}, ${bx} ${by}`}
                    stroke={branch.color}
                    strokeOpacity="0.65"
                    strokeWidth="2.2"
                    fill="none"
                  />

                  {branch.children.map((leaf, lIdx) => {
                    const spread = (branch.children.length - 1) * 30;
                    const lx = bx + side * 190;
                    const ly = by - spread / 2 + lIdx * 30;
                    return (
                      <g key={leaf} style={{ cursor: "pointer" }} onClick={() => onSelectTopic(`Focus on "${branch.title} → ${leaf}": expand or execute this branch.`)}>
                        <path
                          d={`M ${bx + side * 78} ${by} C ${bx + side * 115} ${by}, ${lx - side * 55} ${ly}, ${lx - side * 78} ${ly}`}
                          stroke={branch.color}
                          strokeOpacity="0.38"
                          strokeWidth="1.4"
                          fill="none"
                        />
                        <rect x={lx - 78} y={ly - 12} width="156" height="24" rx="7" fill="#0d1a36" stroke={branch.color} strokeOpacity="0.55" strokeWidth="1" />
                        <text x={lx} y={ly + 4} textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="Inter, sans-serif">
                          {leaf.length > 24 ? `${leaf.slice(0, 23)}…` : leaf}
                        </text>
                      </g>
                    );
                  })}

                  <g style={{ cursor: "pointer" }} onClick={() => onSelectTopic(`Work on branch "${branch.title}" in this workspace.`)}>
                    <rect x={bx - 82} y={by - 18} width="164" height="36" rx="10" fill="#132652" stroke={branch.color} strokeWidth="1.6" />
                    <text x={bx} y={by + 4} textAnchor="middle" fill="#ffffff" fontSize="11.5" fontWeight="700" fontFamily="Inter, sans-serif">
                      {branch.title.length > 22 ? `${branch.title.slice(0, 21)}…` : branch.title}
                    </text>
                  </g>
                </g>
              );
            })}

            <g>
              <rect x={cx - 102} y={cy - 26} width="204" height="52" rx="15" fill="#1d4ed8" stroke="#7dd3fc" strokeWidth="2" />
              <text x={cx} y={cy - 4} textAnchor="middle" fill="#bae6fd" fontSize="9" fontWeight="700" fontFamily="Inter, sans-serif">IONITY FUSION MINDMAP</text>
              <text x={cx} y={cy + 13} textAnchor="middle" fill="#ffffff" fontSize="13" fontWeight="750" fontFamily="Inter, sans-serif">
                {centerTitle.length > 22 ? `${centerTitle.slice(0, 21)}…` : centerTitle}
              </text>
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
