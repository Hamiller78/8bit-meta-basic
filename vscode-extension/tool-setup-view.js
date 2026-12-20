const crypto = require("node:crypto");

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function classifyCompletion(values, checks = []) {
  const total = values.length;
  const filled = values.filter((value) => value.trim().length > 0).length;
  return { filled, total, state: checks.includes("invalid") ? "invalid" : checks.includes("checking") ? "checking" : filled === 0 ? "empty" : filled === total ? "complete" : "partial" };
}

function renderToolSetup(choices, configuration, configPath) {
  const nonce = crypto.randomBytes(18).toString("base64");
  const names = { spectrum: "ZX Spectrum", atari800xl: "Atari 800XL", c64: "Commodore 64", vic20: "VIC-20", agon: "Agon Light", cpc: "Amstrad CPC", kc85: "KC 85/3", apple2: "Apple II" };
  const groups = new Map();
  for (const [index, choice] of choices.entries()) {
    const [prefix, ...rest] = choice.label.split(": ");
    const computer = configuration.targetConfigurations?.[prefix];
    const key = computer?.compilerTarget ?? prefix;
    const commodore = key === "c64" || key === "vic20" || prefix === "C64 and VIC-20";
    const heading = commodore ? "C64 and VIC-20" : names[key] ?? key;
    if (!groups.has(heading)) groups.set(heading, []);
    const item = rest.join(": ") || choice.label;
    const title = computer ? `${computer.computer?.model ?? prefix} (${prefix}) — ${item}`
      : commodore && prefix !== "C64 and VIC-20" ? `${names[key] ?? prefix} — ${item}` : item;
    groups.get(heading).push({ index, title, ...choice });
  }
  const sections = [...groups].map(([heading, rows]) => `<details><summary>${escapeHtml(heading)}<span class="completion" aria-live="polite"></span></summary>${rows.map((row) => {
    const validation = row.validation ?? { state: row.value?.trim() ? "checking" : "empty", text: "" };
    const pathAttributes = row.javaKind ? "" : ` data-path-state="${escapeHtml(validation.state)}"${validation.state === "invalid" ? ' aria-invalid="true"' : ""} aria-describedby="validation-${row.index}"`;
    const pathNote = row.javaKind ? "" : `<div id="validation-${row.index}" class="path-validation" role="status"${validation.text ? "" : " hidden"}>${escapeHtml(validation.text)}</div>`;
    const control = Number.isInteger(row.appleWinEmulatorIndex)
      ? `<input type="hidden" id="tool-${row.index}" data-index="${row.index}"${pathAttributes} value="${escapeHtml(row.value)}"><span id="status-${row.index}" class="purpose">${row.value ? validation.state === "invalid" ? "Needs attention" : "Configured" : "Not configured"}</span> <button type="button" data-prepare="${row.index}" data-emulator="${row.appleWinEmulatorIndex}">Set up AppleWin…</button>${pathNote}`
      : `<div class="path"><input id="tool-${row.index}" data-index="${row.index}"${pathAttributes}${Number.isInteger(row.appleWinDiskIndex) ? ` data-apple-disk="${row.appleWinDiskIndex}"` : ""}${Number.isInteger(row.javaToolIndex) && row.javaKind ? ` data-java-tool="${row.javaToolIndex}" data-java-ready="checking"` : ""} value="${escapeHtml(row.value)}" placeholder="Not configured" spellcheck="false"><button type="button" data-browse="${row.index}" aria-label="Browse for ${escapeHtml(row.label)}">Browse…</button></div>${pathNote}<div id="detected-${row.index}" class="source" hidden></div>`;
    const sourceLink = typeof row.source?.url === "string" && /^https:\/\//u.test(row.source.url)
      ? ` <a href="${escapeHtml(row.source.url)}" rel="noopener noreferrer">${escapeHtml(row.source.linkLabel ?? "More information")}</a>` : "";
    const source = row.source?.hint ? `<div class="source">${escapeHtml(row.source.hint)}${sourceLink}</div>` : "";
    return `<div class="row" data-label="${escapeHtml(row.label)}"><label for="tool-${row.index}">${escapeHtml(row.title)}</label><div class="purpose">${escapeHtml(row.description)}</div>${source}${control}</div>`;
  }).join("")}</details>`).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"><style>
body{color:var(--vscode-foreground);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);padding:12px 24px 80px;max-width:1050px;margin:auto}h1{font-size:1.55em}details{margin:20px 0}summary{font-size:1.15em;font-weight:600;cursor:pointer;border-bottom:1px solid var(--vscode-panel-border);padding:8px 0}details[open] summary{margin-bottom:16px}.completion{float:right;font-size:.85em;margin-left:12px}.completion[data-state="complete"]{color:var(--vscode-testing-iconPassed,#4caf50)}.completion[data-state="empty"],.completion[data-state="invalid"],.path-validation{color:var(--vscode-testing-iconFailed,#f14c4c)}.completion[data-state="partial"],.completion[data-state="checking"]{color:var(--vscode-editorWarning-foreground,#cca700)}.path-validation{margin:4px 0}.hint,.purpose,.source{color:var(--vscode-descriptionForeground)}.hint{line-height:1.5}.config{overflow-wrap:anywhere}.row{margin:0 0 18px}label{font-weight:600}.purpose{margin:4px 0}.source{margin:4px 0 7px;line-height:1.45}a{color:var(--vscode-textLink-foreground)}a:hover{color:var(--vscode-textLink-activeForeground)}.path{display:flex;gap:8px}input{box-sizing:border-box;flex:1;min-width:0;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,transparent);padding:6px}input[aria-invalid="true"]{border-color:var(--vscode-inputValidation-errorBorder,#f14c4c)}button{border:0;padding:6px 12px;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);cursor:pointer}button:hover{background:var(--vscode-button-secondaryHoverBackground)}.actions{display:flex;gap:8px;margin-top:26px}.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}.primary:hover{background:var(--vscode-button-hoverBackground)}
</style></head><body><h1>Configure MetaBASIC Tools</h1><p class="hint">Set up only the computers you use. The MetaBASIC compiler is included; the tools and emulators below are installed separately. Changes are saved only when you select Save.</p><p class="hint">Indicators check that paths exist and that Java is suitable where needed. Path checks do not start tools or verify disk contents.</p><p class="hint config">Configuration: ${escapeHtml(configPath)}</p>${sections}<div class="actions"><button class="primary" id="save" type="button">Save</button><button id="recheck" type="button">Recheck</button><button id="cancel" type="button">Cancel</button></div><script nonce="${nonce}">
const vscode = acquireVsCodeApi(); const changed = new Set();
const classifyCompletion = ${classifyCompletion.toString()};
function updateCompletion(section) {
  if (!section) return;
  const values = [], checks = [];
  for (const input of section.querySelectorAll('input[data-index]')) {
    if (input.dataset.javaTool !== undefined) {
      const tool = document.getElementById('tool-' + input.dataset.javaTool);
      const configured = input.value.trim() || tool?.value.trim();
      values.push(input.dataset.javaReady === 'true' ? 'verified' : input.value);
      checks.push(!configured ? 'empty' : input.dataset.javaReady === 'true' ? 'valid' : input.dataset.javaReady === 'checking' ? 'checking' : 'invalid');
    } else { values.push(input.value); checks.push(input.dataset.pathState); }
  }
  const result = classifyCompletion(values, checks), badge = section.querySelector('.completion');
  const labels = { complete: '✓ Complete', empty: '✕ Empty', partial: '◐ Partial', invalid: '✕ Needs attention', checking: '◌ Checking' };
  const valid = checks.filter(check => check === 'valid').length;
  badge.dataset.state = result.state; badge.textContent = labels[result.state] + ' (' + valid + '/' + result.total + ' valid)';
  badge.title = valid + ' of ' + result.total + ' fields passed their checks';
}
const javaTimers = new Map(), pathTimers = new Map();
function checkPath(input) {
  if (input.dataset.javaTool !== undefined) return;
  clearTimeout(pathTimers.get(input));
  const note = document.getElementById('validation-' + input.dataset.index);
  if (note) note.hidden = true;
  input.removeAttribute('aria-invalid');
  input.dataset.pathState = input.value.trim() ? 'checking' : 'empty';
  updateCompletion(input.closest('details'));
  if (input.value.trim()) pathTimers.set(input, setTimeout(() => vscode.postMessage({ command: 'validatePath', index: Number(input.dataset.index), value: input.value }), 200));
}
function checkJava(input) { const tool = document.getElementById('tool-' + input.dataset.javaTool); if (!tool) return; input.dataset.javaReady = 'checking'; const note = document.getElementById('detected-' + input.dataset.index); if (note) { note.textContent = 'Checking Java…'; note.hidden = false; } updateCompletion(input.closest('details')); clearTimeout(javaTimers.get(input)); javaTimers.set(input, setTimeout(() => vscode.postMessage({ command: 'checkJava', index: Number(input.dataset.index), tool: tool.value, javaPath: input.value }), 350)); }
function refreshJava(changedInput) { document.querySelectorAll('input[data-java-tool]').forEach(input => { if (input === changedInput || input.dataset.javaTool === changedInput.dataset.index) checkJava(input); }); }
function findAppleWinDisk(input) { const disk = document.getElementById('tool-' + input.dataset.appleDisk); if (disk && !disk.value.trim() && input.value.trim()) vscode.postMessage({ command: 'findAppleWinDisk', index: Number(input.dataset.index), executable: input.value }); }
document.querySelectorAll('details').forEach(updateCompletion);
document.addEventListener('input', event => { if (event.target.matches('input[data-index]')) { changed.add(Number(event.target.dataset.index)); checkPath(event.target); refreshJava(event.target); } });
document.addEventListener('change', event => { if (event.target.matches('input[data-apple-disk]')) findAppleWinDisk(event.target); });
document.addEventListener('click', event => { const index = event.target.dataset.browse; if (index !== undefined) vscode.postMessage({ command: 'browse', index: Number(index) }); const prepare = event.target.dataset.prepare; if (prepare !== undefined) { const executable = document.getElementById('tool-' + event.target.dataset.emulator).value; vscode.postMessage({ command: 'prepareAppleWin', index: Number(prepare), executable }); } });
window.addEventListener('message', event => {
  const message = event.data;
  if (message.command === 'busy') { document.getElementById('save').disabled = message.value; document.querySelectorAll('[data-prepare]').forEach(button => { button.disabled = message.value; }); }
  if (message.command === 'selected') {
    const input = document.getElementById('tool-' + message.index);
    if (input) { input.value = message.value; changed.add(message.index); checkPath(input); if (input.dataset.appleDisk !== undefined) findAppleWinDisk(input); refreshJava(input); }
  }
  if (message.command === 'pathResult') {
    const input = document.getElementById('tool-' + message.index);
    if (input && input.value === message.value && ['valid', 'invalid', 'empty'].includes(message.state)) {
      input.dataset.pathState = message.state;
      if (message.state === 'invalid') input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      const note = document.getElementById('validation-' + message.index);
      if (note) { note.textContent = message.text; note.hidden = !message.text; }
      const status = document.getElementById('status-' + message.index);
      if (status) status.textContent = message.state === 'invalid' ? 'Needs attention' : message.state === 'empty' ? 'Not configured' : changed.has(message.index) ? 'Configured — select Save' : 'Configured';
      updateCompletion(input.closest('details'));
    }
  }
  if (message.command === 'javaResult') {
    const input = document.getElementById('tool-' + message.index), tool = input && document.getElementById('tool-' + input.dataset.javaTool);
    if (input && tool && input.value === message.javaPath && tool.value === message.tool) { input.dataset.javaReady = String(message.ready); const note = document.getElementById('detected-' + message.index); if (note) { note.textContent = message.text; note.hidden = false; } updateCompletion(input.closest('details')); }
  }
  if (message.command === 'appleWinDiskFound') {
    const disk = document.getElementById('tool-' + message.index), emulator = document.getElementById('tool-' + message.emulatorIndex);
    if (disk && emulator && emulator.value === message.executable && !disk.value.trim()) { disk.value = message.value; changed.add(message.index); const note = document.getElementById('detected-' + message.index); if (note) { note.textContent = 'Found beside AppleWin — select Save to keep it.'; note.hidden = false; } checkPath(disk); }
  }
});
setTimeout(() => { document.querySelectorAll('input[data-apple-disk]').forEach(findAppleWinDisk); document.querySelectorAll('input[data-java-tool]').forEach(checkJava); }, 0);
document.getElementById('recheck').addEventListener('click', () => { document.querySelectorAll('input[data-index]').forEach(checkPath); document.querySelectorAll('input[data-java-tool]').forEach(checkJava); });
document.getElementById('save').addEventListener('click', () => { const edits = [...changed].map(index => ({ index, value: document.getElementById('tool-' + index).value })); vscode.postMessage({ command: 'save', edits }); });
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ command: 'cancel' }));
</script></body></html>`;
}
module.exports = { classifyCompletion, renderToolSetup };
