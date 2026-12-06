import { buildSplitRows } from "../core/analyzer.js";
import { escapeHtml } from "../core/runtime.js";

export function renderDiffHtml(file, { mode = "unified" }) {
  if (!file || !file.hunks?.length) {
    return `<div style="padding:18px;border:1px solid var(--border);border-radius:var(--radius-md);color:var(--text-muted);font-size:12.5px;">
      No text diff hunks for this file.
    </div>`;
  }

  const callouts = file.details?.callouts || [];
  const pinsAt = (side, ln) => (ln ? callouts.filter((c) => c.side === side && Number(c.line) === Number(ln)) : []);

  const renderCallout = (c) => {
    const badgeCls = c.kind === "concern" ? "badge-red" : c.kind === "subtle" ? "badge-amber" : "badge-blue";
    const label = c.kind === "concern" ? "Check" : c.kind === "subtle" ? "Subtle" : "Key";
    return `
      <div class="inline-callout ${escapeHtml(c.kind)}">
        <span class="badge ${badgeCls}" style="margin-right:6px;">${label}</span>
        ${escapeHtml(c.text)}
      </div>
    `;
  };

  let html = `<div class="diff-wrap">`;

  file.hunks.forEach((hunk, hIdx) => {
    html += `
      <div class="hunk-bar">
        <span>${escapeHtml(hunk.header)}</span>
        <button class="btn btn-sm btn-ghost" style="height:22px;font-size:11px;" data-ask-hunk="${hIdx}">Ask Co-Pilot about hunk</button>
      </div>
    `;

    if (mode === "split") {
      const rows = buildSplitRows(hunk.lines);
      html += `<table class="diff-table"><tbody>`;
      for (const r of rows) {
        const lCls = r.left?.type === "del" ? "row-del" : "";
        const rCls = r.right?.type === "add" ? "row-add" : "";
        html += `
          <tr>
            <td class="ln-col ${lCls}" data-ask-line="${r.left?.oldLn ?? ""}" data-ask-code="${escapeHtml(r.left?.content || "")}" title="Click to ask Co-Pilot about this line">${r.left?.oldLn ?? ""}</td>
            <td class="${lCls}" style="width:50%;border-right:1px solid var(--border);">${r.left ? escapeHtml(r.left.content) : ""}</td>
            <td class="ln-col ${rCls}" data-ask-line="${r.right?.newLn ?? ""}" data-ask-code="${escapeHtml(r.right?.content || "")}" title="Click to ask Co-Pilot about this line">${r.right?.newLn ?? ""}</td>
            <td class="${rCls}" style="width:50%;">${r.right ? escapeHtml(r.right.content) : ""}</td>
          </tr>
        `;
        const notes = [
          ...(r.left?.type === "del" ? pinsAt("old", r.left.oldLn) : []),
          ...(r.right ? pinsAt("new", r.right.newLn) : [])
        ];
        for (const n of notes) html += `<tr><td colspan="4" style="padding:0;">${renderCallout(n)}</td></tr>`;
      }
      html += `</tbody></table>`;
    } else {
      html += `<table class="diff-table"><tbody>`;
      for (const ln of hunk.lines) {
        const cls = ln.type === "add" ? "row-add" : ln.type === "del" ? "row-del" : "";
        const sign = ln.type === "add" ? "+" : ln.type === "del" ? "-" : " ";
        const lnNum = ln.type === "del" ? ln.oldLn : ln.newLn;
        html += `
          <tr class="${cls}">
            <td class="ln-col" data-ask-line="${lnNum ?? ""}" data-ask-code="${escapeHtml(ln.content)}" title="Click to ask Co-Pilot about this line">${ln.oldLn ?? ""}</td>
            <td class="ln-col" data-ask-line="${lnNum ?? ""}" data-ask-code="${escapeHtml(ln.content)}" title="Click to ask Co-Pilot about this line">${ln.newLn ?? ""}</td>
            <td class="sign-col">${sign}</td>
            <td>${escapeHtml(ln.content)}</td>
          </tr>
        `;
        const notes = ln.type === "del" ? pinsAt("old", ln.oldLn) : ln.newLn ? pinsAt("new", ln.newLn) : [];
        for (const n of notes) html += `<tr><td colspan="4" style="padding:0;">${renderCallout(n)}</td></tr>`;
      }
      html += `</tbody></table>`;
    }
  });

  html += `</div>`;
  return html;
}
