import { buildSplitHunkRows } from "../core/analyzer.js";
import { escapeHtml } from "../core/runtime.js";

export function renderDiffHunksHtml(parsedFile, { layout = "unified", annotations = [], depth = "deep" }) {
  if (!parsedFile || !parsedFile.hunks?.length) {
    return `<div style="padding:20px;border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--text-muted);font-size:12.5px;">
      No unified diff hunks available for this file.
    </div>`;
  }

  const showPins = depth !== "skim";
  const pinsAt = (side, lineNum) => {
    if (!showPins || !lineNum) return [];
    return annotations.filter((a) => (a.side || "new") === side && Number(a.line) === Number(lineNum));
  };

  const renderPin = (a) => {
    const label = a.kind === "concern" ? "Concern" : a.kind === "subtle" ? "Subtle" : "Key";
    const tagCls = a.kind === "concern" ? "tag-red" : a.kind === "subtle" ? "tag-amber" : "tag-blue";
    return `
      <div class="inline-note kind-${escapeHtml(a.kind || "key")}">
        <span class="tag ${tagCls}" style="margin-right:6px;">${label}</span>
        ${escapeHtml(a.text)}
      </div>
    `;
  };

  let out = `<div class="diff-container">`;

  for (const hunk of parsedFile.hunks) {
    out += `<div class="diff-hunk-bar">${escapeHtml(hunk.header)}</div>`;

    if (layout === "split") {
      const rows = buildSplitHunkRows(hunk.lines);
      out += `<table class="diff-tbl"><tbody>`;
      for (const r of rows) {
        const lCls = r.left?.type === "del" ? "line-del" : "";
        const rCls = r.right?.type === "add" ? "line-add" : "";
        out += `
          <tr>
            <td class="diff-num ${lCls}" data-add-pin-side="old" data-add-pin-line="${r.left?.oldLn ?? ""}" title="Click to add inline note">${r.left?.oldLn ?? ""}</td>
            <td class="${lCls}" style="width:50%;border-right:1px solid var(--border);">${r.left ? escapeHtml(r.left.content) : ""}</td>
            <td class="diff-num ${rCls}" data-add-pin-side="new" data-add-pin-line="${r.right?.newLn ?? ""}" title="Click to add inline note">${r.right?.newLn ?? ""}</td>
            <td class="${rCls}" style="width:50%;">${r.right ? escapeHtml(r.right.content) : ""}</td>
          </tr>
        `;
        const notes = [
          ...(r.left?.type === "del" ? pinsAt("old", r.left.oldLn) : []),
          ...(r.right ? pinsAt("new", r.right.newLn) : [])
        ];
        for (const n of notes) {
          out += `<tr><td colspan="4" style="padding:0;">${renderPin(n)}</td></tr>`;
        }
      }
      out += `</tbody></table>`;
    } else {
      out += `<table class="diff-tbl"><tbody>`;
      for (const ln of hunk.lines) {
        const cls = ln.type === "add" ? "line-add" : ln.type === "del" ? "line-del" : "";
        const marker = ln.type === "add" ? "+" : ln.type === "del" ? "-" : " ";
        const pinSide = ln.type === "del" ? "old" : "new";
        const pinLine = ln.type === "del" ? ln.oldLn : ln.newLn;
        out += `
          <tr class="${cls}">
            <td class="diff-num" data-add-pin-side="${pinSide}" data-add-pin-line="${pinLine ?? ""}" title="Click to add inline note">${ln.oldLn ?? ""}</td>
            <td class="diff-num" data-add-pin-side="${pinSide}" data-add-pin-line="${pinLine ?? ""}" title="Click to add inline note">${ln.newLn ?? ""}</td>
            <td class="diff-marker">${marker}</td>
            <td>${escapeHtml(ln.content)}</td>
          </tr>
        `;
        const notes =
          ln.type === "del" ? pinsAt("old", ln.oldLn) : ln.newLn ? pinsAt("new", ln.newLn) : [];
        for (const n of notes) {
          out += `<tr><td colspan="4" style="padding:0;">${renderPin(n)}</td></tr>`;
        }
      }
      out += `</tbody></table>`;
    }
  }

  out += `</div>`;
  return out;
}
