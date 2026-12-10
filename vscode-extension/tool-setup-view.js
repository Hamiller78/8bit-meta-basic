const crypto = require("node:crypto");

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function renderToolSetup(choices, configuration, configPath) {
  const nonce = crypto.randomBytes(18).toString("base64");
  const names = { spectrum: "ZX Spectrum", atari800xl: "Atari 800XL", c64: "Commodore 64", vic20: "VIC-20", agon: "Agon Light", cpc: "Amstrad CPC", kc85: "KC 85/3", apple2: "Apple II" };
  const groups = new Map();
  for (const [index, choice] of choices.entries()) {
    const [prefix, ...rest] = choice.label.split(": ");
    const computer = configuration.targetConfigurations?.[prefix];
    const key = computer?.compilerTarget ?? prefix;
    const heading = names[key] ?? key;
    if (!groups.has(heading)) groups.set(heading, []);
    const item = rest.join(": ") || choice.label;
    groups.get(heading).push({ index, title: computer ? `${computer.computer?.model ?? prefix} (${prefix}) — ${item}` : item, ...choice });
  }
  const sections = [...groups].map(([heading, rows]) => `<section><h2>${escapeHtml(heading)}</h2>${rows.map((row) => {
    const control = Number.isInteger(row.appleWinEmulatorIndex)
      ? `<input type="hidden" id="tool-${row.index}" data-index="${row.index}" value="${escapeHtml(row.value)}"><span id="status-${row.index}" class="purpose">${row.value ? "Configured" : "Not configured"}</span> <button type="button" data-prepare="${row.index}" data-emulator="${row.appleWinEmulatorIndex}">Set up AppleWin…</button>`
      : `<div class="path"><input id="tool-${row.index}" data-index="${row.index}" value="${escapeHtml(row.value)}" placeholder="Not configured" spellcheck="false"><button type="button" data-browse="${row.index}" aria-label="Browse for ${escapeHtml(row.label)}">Browse…</button></div>`;
    return `<div class="row" data-label="${escapeHtml(row.label)}"><label for="tool-${row.index}">${escapeHtml(row.title)}</label><div class="purpose">${escapeHtml(row.description)}</div>${control}</div>`;
  }).join("")}</section>`).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><style>
body{color:var(--vscode-foreground);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);padding:12px 24px 80px;max-width:1050px;margin:auto}h1{font-size:1.55em}h2{font-size:1.15em;margin:28px 0 12px;border-bottom:1px solid var(--vscode-panel-border);padding-bottom:8px}.hint,.purpose{color:var(--vscode-descriptionForeground)}.hint{line-height:1.5}.config{overflow-wrap:anywhere}.row{margin:0 0 18px}label{font-weight:600}.purpose{margin:4px 0 7px}.path{display:flex;gap:8px}input{box-sizing:border-box;flex:1;min-width:0;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,transparent);padding:6px}button{border:0;padding:6px 12px;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);cursor:pointer}button:hover{background:var(--vscode-button-secondaryHoverBackground)}.actions{display:flex;gap:8px;margin-top:26px}.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}.primary:hover{background:var(--vscode-button-hoverBackground)}
</style></head><body><h1>Configure MetaBASIC Tools</h1><p class="hint">Set up only the computers you use. The MetaBASIC compiler is included; the tools and emulators below are installed separately. Changes are saved only when you select Save.</p><p class="hint config">Configuration: ${escapeHtml(configPath)}</p>${sections}<div class="actions"><button class="primary" id="save" type="button">Save</button><button id="cancel" type="button">Cancel</button></div><script nonce="${nonce}">
const vscode = acquireVsCodeApi(); const changed = new Set();
document.addEventListener('input', event => { if (event.target.matches('input[data-index]')) changed.add(Number(event.target.dataset.index)); });
document.addEventListener('click', event => { const index = event.target.dataset.browse; if (index !== undefined) vscode.postMessage({ command: 'browse', index: Number(index) }); const prepare = event.target.dataset.prepare; if (prepare !== undefined) { const executable = document.getElementById('tool-' + event.target.dataset.emulator).value; vscode.postMessage({ command: 'prepareAppleWin', index: Number(prepare), executable }); } });
window.addEventListener('message', event => { const message = event.data; if (message.command === 'busy') { document.getElementById('save').disabled = message.value; document.querySelectorAll('[data-prepare]').forEach(button => { button.disabled = message.value; }); } if (message.command === 'selected') { const input = document.getElementById('tool-' + message.index); if (input) { input.value = message.value; changed.add(message.index); const status = document.getElementById('status-' + message.index); if (status) status.textContent = 'Configured — select Save'; } } });
document.getElementById('save').addEventListener('click', () => { const edits = [...changed].map(index => ({ index, value: document.getElementById('tool-' + index).value })); vscode.postMessage({ command: 'save', edits }); });
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ command: 'cancel' }));
</script></body></html>`;
}
module.exports = { renderToolSetup };
