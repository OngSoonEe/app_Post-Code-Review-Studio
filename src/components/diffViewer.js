import { buildSplitRows } from "../core/diffParser.js";
import { escapeHtml } from "../core/runtime.js";

/**
 * Renders Unified or Split Git diff hunks for a parsed file with pinned inline annotations
 * respecting `skills/diff-walkthrough/references/annotations.md` (`key`, `subtle`, `concern`).
 */
export function renderFileDiffHtml(parsedFile, { mode = "unified", annotations = [], depth = "deep" }) {
  if (!parsedFile || !parsedFile.hunks?.length) {
    return `<div class="card" style="color:var(--text-muted);">No diff hunks available for this file.</div>`;
  }

  const showAnnotations = depth !== "skim";

  const findAnnotations = (side, lineNum) => {
    if (!showAnnotations || !lineNum) return [];
    return annotations.filter((a) => (a.side || "new") === side && Number(a.line) === Number(lineNum));
  };

  const renderAnnotationBox = (ann) => `
    <div class="diff-annotation kind-${escapeHtml(ann.kind || "key")}">
      <span class="badge ${ann.kind === "concern" ? "badge-removed" : ann.kind === "subtle" ? "badge-purple" : "badge-accent"}" style="margin-right:6px;">
        ${escapeHtml((ann.kind || "key").toUpperCase())}
      </span>
      ${escapeHtml(ann.text)}
    </div>
  `;

  let html = `<div class="diff-box">`;

  for (const hunk of parsedFile.hunks) {
    html += `<div class="hunk-header">${escapeHtml(hunk.header)}</div>`;

    if (mode === "split") {
      const rows = buildSplitRows(hunk.lines);
      html += `<table class="diff-table"><tbody>`;
      for (const r of rows) {
        const leftCls = r.left?.type === "del" ? "diff-row-del" : "";
        const rightCls = r.right?.type === "add" ? "diff-row-add" : "";
        html += `
          <tr>
            <td class="diff-ln ${leftCls}">${r.left?.oldNumber ?? ""}</td>
            <td class="${leftCls}" style="width:50%;border-right:1px solid var(--border-subtle);">${r.left ? escapeHtml(r.left.content) : ""}</td>
            <td class="diff-ln ${rightCls}">${r.right?.newNumber ?? ""}</td>
            <td class="${rightCls}" style="width:50%;">${r.right ? escapeHtml(r.right.content) : ""}</td>
          </tr>
        `;
        const anns = [
          ...(r.left?.type === "del" ? findAnnotations("old", r.left.oldNumber) : []),
          ...(r.right ? findAnnotations("new", r.right.newNumber) : [])
        ];
        for (const a of anns) {
          html += `<tr><td colspan="4">${renderAnnotationBox(a)}</td></tr>`;
        }
      }
      html += `</tbody></table>`;
    } else {
      html += `<table class="diff-table"><tbody>`;
      for (const ln of hunk.lines) {
        const rowCls = ln.type === "add" ? "diff-row-add" : ln.type === "del" ? "diff-row-del" : "";
        const sign = ln.type === "add" ? "+" : ln.type === "del" ? "-" : " ";
        html += `
          <tr class="${rowCls}">
            <td class="diff-ln">${ln.oldNumber ?? ""}</td>
            <td class="diff-ln">${ln.newNumber ?? ""}</td>
            <td class="diff-sign">${sign}</td>
            <td>${escapeHtml(ln.content)}</td>
          </tr>
        `;
        const anns =
          ln.type === "del"
            ? findAnnotations("old", ln.oldNumber)
            : ln.type === "add" || ln.type === "ctx"
            ? findAnnotations("new", ln.newNumber)
            : [];
        for (const a of anns) {
          html += `<tr><td colspan="4">${renderAnnotationBox(a)}</td></tr>`;
        }
      }
      html += `</tbody></table>`;
    }
  }

  html += `</div>`;
  return html;
}
