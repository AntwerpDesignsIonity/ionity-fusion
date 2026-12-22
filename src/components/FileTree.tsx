import { useEffect, useMemo, useState, type ReactNode } from "react";
import { IonChevronDown, IonChevronRight, IonFile, IonFolder, IonFolderOpen } from "./icons";
import { cls } from "../lib/format";

export interface FileTreeInput<T> {
  /** Relative path (forward or back slashes). Intermediate folders are derived automatically. */
  path: string;
  name?: string;
  isDir: boolean;
  data?: T;
}

interface TreeNode<T> {
  path: string;
  name: string;
  isDir: boolean;
  children: TreeNode<T>[];
  data?: T;
  size?: number;
}

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/+/g, "/").replace(/\/$/, "");
}

function sortNodes<T>(nodes: TreeNode<T>[]): void {
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
  for (const node of nodes) if (node.children.length) sortNodes(node.children);
}

function buildTree<T>(items: FileTreeInput<T>[]): TreeNode<T>[] {
  const root: TreeNode<T> = { path: "", name: "", isDir: true, children: [] };
  const byPath = new Map<string, TreeNode<T>>([["", root]]);
  for (const item of items) {
    const clean = normalizePath(item.path);
    if (!clean) continue;
    const segments = clean.split("/").filter(Boolean);
    let parent = root;
    let acc = "";
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      acc = acc ? `${acc}/${seg}` : seg;
      const last = i === segments.length - 1;
      let node = byPath.get(acc);
      if (last && !item.isDir) {
        if (!node) {
          node = { path: acc, name: item.name ?? seg, isDir: false, children: [], data: item.data };
          parent.children.push(node);
          byPath.set(acc, node);
        } else {
          node.name = item.name ?? node.name;
          node.data = item.data;
        }
        break;
      }
      if (!node) {
        node = { path: acc, name: seg, isDir: true, children: [] };
        parent.children.push(node);
        byPath.set(acc, node);
      }
      if (last) {
        if (item.name) node.name = item.name;
        if (item.data !== undefined) node.data = item.data;
      }
      parent = node;
    }
  }
  sortNodes(root.children);
  return root.children;
}

function filterTree<T>(nodes: TreeNode<T>[], query: string, expanded: Set<string>): TreeNode<T>[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: TreeNode<T>[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      const kids = filterTree(node.children, query, expanded);
      if (kids.length) {
        expanded.add(node.path);
        out.push({ ...node, children: kids });
      }
    } else if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

function collectFolders<T>(nodes: TreeNode<T>[], depth = 0, maxDepth = 1, out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.isDir && depth < maxDepth) {
      out.push(node.path);
      collectFolders(node.children, depth + 1, maxDepth, out);
    }
  }
  return out;
}

export function FileTree<T>({
  items,
  selectedPath,
  search = "",
  onOpenFile,
  renderFileIcon,
  renderFolderIcon,
  storageKey,
  defaultExpandDepth = 0,
  className,
  emptyLabel = "No files",
}: {
  items: FileTreeInput<T>[];
  selectedPath?: string | null;
  search?: string;
  onOpenFile?: (data: T | undefined, node: { path: string; name: string }) => void;
  renderFileIcon?: (data: T | undefined, name: string) => ReactNode;
  renderFolderIcon?: (open: boolean) => ReactNode;
  storageKey?: string;
  defaultExpandDepth?: number;
  className?: string;
  emptyLabel?: string;
}) {
  const tree = useMemo(() => buildTree(items), [items]);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    let initial = new Set<string>();
    if (storageKey) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) initial = new Set(JSON.parse(raw) as string[]);
      } catch { /* ignore corrupt state */ }
    }
    if (initial.size === 0 && defaultExpandDepth > 0) initial = new Set(collectFolders(tree, 0, defaultExpandDepth));
    return initial;
  });

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      if (storageKey) {
        try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* ignore quota */ }
      }
      return next;
    });
  };

  const query = search.trim();
  const visible = useMemo(() => filterTree(tree, query, new Set<string>()), [tree, query]);
  const normalizedSelected = selectedPath ? normalizePath(selectedPath) : "";

  const renderNodes = (nodes: TreeNode<T>[], depth: number): ReactNode => nodes.map((node) => {
    if (node.isDir) {
      const open = query ? true : expanded.has(node.path);
      return (
        <div key={node.path} className="ft-node">
          <button
            type="button"
            className={cls("ft-row dir", open && "open")}
            style={{ paddingLeft: 6 + depth * 14 }}
            data-path={node.path}
            title={node.path}
            aria-expanded={open}
            onClick={() => toggle(node.path)}
          >
            <span className="ft-chev">{open ? <IonChevronDown size={13} /> : <IonChevronRight size={13} />}</span>
            <span className="ft-icon folder">{renderFolderIcon ? renderFolderIcon(open) : open ? <IonFolderOpen size={14} /> : <IonFolder size={14} />}</span>
            <span className="ft-name">{node.name}</span>
          </button>
          {open ? renderNodes(node.children, depth + 1) : null}
        </div>
      );
    }
    const selected = !!normalizedSelected && (normalizedSelected === node.path || normalizedSelected.endsWith(`/${node.path}`));
    return (
      <button
        key={node.path}
        type="button"
        className={cls("ft-row file", selected && "selected")}
        style={{ paddingLeft: 6 + depth * 14 + 19 }}
        data-path={node.path}
        title={node.path}
        onClick={() => onOpenFile?.(node.data, { path: node.path, name: node.name })}
      >
        <span className="ft-icon file">{renderFileIcon ? renderFileIcon(node.data, node.name) : <IonFile size={13} />}</span>
        <span className="ft-name">{node.name}</span>
      </button>
    );
  });

  if (!visible.length) return <div className="ft-empty">{query ? "No files match that search." : emptyLabel}</div>;
  return <div className={cls("ft-tree", className)} role="tree">{renderNodes(visible, 0)}</div>;
}

/** Shared filter: project files shown in clean side trees (no raw .ionity.ai notes or bulky generated
 *  AEDi internals). The readable AEDi memory files — README.md, BREADCRUMBS.md, INDEX.json, vectors.json
 *  and profile/engagement/ways — stay visible so the local memory folder is inspectable. */
const AEDI_BULK_RE = /^(aedi|ml)\/(dataset\.jsonl|model\.json|preferences\.json|memories\.json|vectors\.jsonl|breadcrumbs\.json|frames\/.*)$/i;
export function isCleanTreePath(relativePath: string, name?: string): boolean {
  const clean = normalizePath(relativePath);
  if (name === ".ionity.ai" || clean.split("/").pop() === ".ionity.ai") return false;
  return !AEDI_BULK_RE.test(clean);
}
