const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// Readiness is deliberately based on the configured deployment chain, not on
// whether a compiler backend happens to exist. Paths can also name PATH tools.
function available(value, root, kind = "file") {
  if (typeof value !== "string" || !value.trim()) return false;
  const name = value.trim();
  const candidates = [path.resolve(root, name)];
  if (!path.isAbsolute(name) && !name.includes("/") && !name.includes("\\")) {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
      candidates.push(path.join(dir, name));
      if (process.platform === "win32" && !path.extname(name)) candidates.push(path.join(dir, `${name}.exe`));
    }
  }
  return candidates.some((candidate) => {
    try { const stat = fs.statSync(candidate); return kind === "directory" ? stat.isDirectory() : stat.isFile(); }
    catch { return false; }
  });
}

function readyComputers(configuration, template, root) {
  return Object.entries(configuration?.targetConfigurations ?? {}).flatMap(([name, computer]) => {
    const target = computer?.compilerTarget;
    const emulator = computer?.emulator;
    const defaults = template?.targets?.[target];
    if (!target || !emulator?.type || !defaults || !available(emulator.path, root)) return [];
    const configured = configuration.targets?.[target];
    const required = Array.isArray(defaults.tools) ? defaults.tools : [];
    const tools = Array.isArray(configured?.tools) ? configured.tools : [];
    if (required.some((tool) => !available(tools.find((item) => item?.name === tool.name)?.path ?? configured?.[tool.name]?.path, root))) return [];
    if (tools.some((tool) => !available(tool?.path, root))) return [];
    if (emulator.type === "applewin" && [emulator.dosDisk, emulator.appleCommander, emulator.acceptedConfig].some((value) => !available(value, root))) return [];
    if (emulator.type === "jkcemu" && !available(emulator.javaPath || "javaw", root)) return [];
    if (emulator.type === "applewin" && /\.jar$/iu.test(emulator.appleCommander) && !available(emulator.javaPath || "java", root)) return [];
    if (emulator.type === "fab-agon") {
      if (!available(emulator.sdcardPath, root, "directory")) return [];
      const card = path.resolve(root, emulator.sdcardPath);
      if (!available(emulator.basicBinary || "bin/bbcbasic24.bin", card)) return [];
    }
    return [{ name, target, label: computer.computer?.model ?? target, emulator: emulator.name ?? emulator.type }];
  });
}

function projectRevision(root, configPath, settings) {
  const hash = crypto.createHash("sha256");
  hash.update(JSON.stringify(settings));
  const addFile = (file, label) => { hash.update(label); hash.update(fs.readFileSync(file)); };
  function visit(directory, relative = "") {
    for (const item of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.isDirectory()) {
        if (["build", "node_modules", ".git", ".vscode", ".metabasic", ".agents"].includes(item.name.toLowerCase())) continue;
        visit(path.join(directory, item.name), path.join(relative, item.name));
      } else if (item.isFile() && /\.(mbas|json|txt|csv)$/iu.test(item.name)) {
        addFile(path.join(directory, item.name), path.join(relative, item.name));
      }
    }
  }
  visit(root);
  if (configPath && fs.existsSync(configPath)) addFile(configPath, "tool configuration");
  return hash.digest("hex");
}

function fileRevision(source, configPath, settings) {
  const hash = crypto.createHash("sha256");
  hash.update(JSON.stringify(settings));
  hash.update(source);
  hash.update(fs.readFileSync(source));
  const texts = path.join(path.dirname(source), "texts");
  const visit = (directory) => {
    if (!fs.existsSync(directory)) return;
    for (const item of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) visit(file);
      else if (item.isFile() && /\.(txt|json)$/iu.test(item.name)) { hash.update(path.relative(texts, file)); hash.update(fs.readFileSync(file)); }
    }
  };
  visit(texts);
  if (configPath && fs.existsSync(configPath)) { hash.update("tool configuration"); hash.update(fs.readFileSync(configPath)); }
  return hash.digest("hex");
}

function hasProjectTests(root) {
  return ["source", "tests"].some((directory) => {
    const folder = path.join(root, directory);
    if (!fs.existsSync(folder)) return false;
    return fs.readdirSync(folder, { withFileTypes: true }).some((item) => item.isFile() && /\.mbas$/iu.test(item.name) && /^\s*test\s+[a-z_][\w]*\s*\(/imu.test(fs.readFileSync(path.join(folder, item.name), "utf8")));
  });
}

// Test launchers use separate output roots, but emulator state and capture
// devices can still be shared across configurations. Keep those runs apart.
function testResources(row, configuration, root, profile) {
  const emulator = configuration.targetConfigurations[row.name].emulator;
  const keys = new Set([`target:${row.target}`, `emulator-type:${emulator.type}`]);
  const paths = [];
  const normalize = (value) => {
    const absolute = path.resolve(root, value);
    let existing = absolute;
    while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
    let resolved = absolute;
    try { resolved = path.join(fs.realpathSync(existing), path.relative(existing, absolute)); } catch { /* Keep the absolute path. */ }
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const executable = (value, fromPath = false) => {
    if (typeof value !== "string" || !value) return;
    let resolved = value;
    if (fromPath && !path.isAbsolute(value) && !/[\\/]/u.test(value)) {
      const names = process.platform === "win32" && !path.extname(value) ? [value, `${value}.exe`] : [value];
      resolved = (process.env.PATH ?? "").split(path.delimiter).flatMap((directory) => names.map((name) => path.join(directory, name))).find((candidate) => fs.existsSync(candidate)) ?? value;
    }
    keys.add(`executable:${normalize(resolved)}`);
  };
  const expand = (value) => value.replace(/\{(profile|target|targetConfiguration|sourceName)\}/gu, (_, key) => ({ profile, target: row.target, targetConfiguration: row.name, sourceName: path.basename(root) })[key]);
  const addPath = (value, directory) => { if (typeof value === "string" && value) paths.push({ value: normalize(expand(value)), directory }); };
  executable(emulator.path);
  if (emulator.type === "applewin") executable(emulator.appleCommander);
  if (emulator.type === "jkcemu" || (emulator.type === "applewin" && /\.jar$/iu.test(emulator.appleCommander ?? ""))) executable(emulator.javaPath || (emulator.type === "jkcemu" ? "javaw" : "java"), !emulator.javaPath || (emulator.type === "applewin" && !/[\\/]/u.test(emulator.javaPath)));
  const targetConfig = configuration.targets?.[row.target];
  const tools = Array.isArray(targetConfig?.tools) ? targetConfig.tools : Object.values(targetConfig ?? {}).filter((value) => value && typeof value === "object" && typeof value.path === "string");
  for (const tool of tools) executable(tool.path);
  if (["fuse", "vice", "altirra", "atari800"].includes(emulator.type)) {
    addPath(emulator.printerOutputPath ?? "build/transfer/printer/{profile}/{target}/{sourceName}.txt", false);
    addPath(emulator.rs232OutputPath ?? "build/transfer/rs232/{profile}/{target}/{sourceName}.txt", false);
    const port = Number(emulator.rs232CapturePort);
    if (Number.isInteger(port) && port > 0) keys.add(`port:${port}`);
  }
  if (emulator.type === "altirra" || emulator.type === "atari800") {
    addPath(emulator.sharedDrivePath ?? `build/transfer/${emulator.type === "altirra" ? "altirra" : "atari800"}_drive`, true);
    addPath(emulator.sharedDriveOutputPath, false);
  }
  if (emulator.type === "fab-agon") addPath(emulator.sdcardPath, true);
  // Custom emulator arguments can name shared disks or directories as well.
  // Ignore placeholders: the launchers handle these using the resources above
  // or a per-run artifact directory.
  const argumentLists = [emulator.args, emulator.testArgs, emulator.printerArgs, emulator.rs232Args, emulator.sharedDriveArgs, ...Object.values(emulator.artifactArgs ?? {})];
  for (const list of argumentLists) {
    if (!Array.isArray(list)) continue;
    for (const argument of list) {
      if (typeof argument !== "string" || /\{[^}]+\}/u.test(argument)) continue;
      const value = argument.startsWith("-") ? argument.includes("=") ? argument.slice(argument.indexOf("=") + 1) : "" : argument;
      if (!value || (!/[\\/]/u.test(value) && !/\.[A-Za-z0-9]{1,6}$/u.test(value))) continue;
      let directory = false;
      try { directory = fs.statSync(path.resolve(root, value)).isDirectory(); } catch { /* Missing paths are treated as files. */ }
      addPath(value, directory);
    }
  }
  return { keys, paths };
}

function resourcesConflict(left, right) {
  for (const key of left.keys) if (right.keys.has(key)) return true;
  const contains = (directory, candidate) => candidate === directory || candidate.startsWith(directory.endsWith(path.sep) ? directory : directory + path.sep);
  return left.paths.some((a) => right.paths.some((b) => a.value === b.value || (a.directory && contains(a.value, b.value)) || (b.directory && contains(b.value, a.value))));
}

async function runCompatible(rows, resources, run, limit = 4, shouldContinue = () => true) {
  const pending = rows.map((row, index) => ({ row, index, resources: resources(row) }));
  const active = [];
  const outcomes = [];
  while (pending.length || active.length) {
    while (active.length < limit && pending.length && shouldContinue()) {
      const index = pending.findIndex((entry) => active.every((item) => !resourcesConflict(entry.resources, item.resources)));
      if (index < 0) break;
      const entry = pending.splice(index, 1)[0];
      const item = { ...entry, promise: undefined };
      item.promise = Promise.resolve().then(() => run(item.row)).then((value) => { outcomes[item.index] = value; }, (error) => { outcomes[item.index] = error; }).finally(() => active.splice(active.indexOf(item), 1));
      active.push(item);
    }
    if (!active.length) break;
    await Promise.race(active.map((item) => item.promise));
  }
  return outcomes;
}

function renderDashboard() {
  const nonce = crypto.randomBytes(16).toString("base64");
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'"><style nonce="${nonce}">
body{font-family:var(--vscode-font-family);padding:1em;color:var(--vscode-foreground)}
button{font:inherit;font-weight:600;cursor:pointer;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid var(--vscode-button-border,var(--vscode-focusBorder,currentColor));border-radius:4px;padding:.45em .8em}
button:hover:enabled{background:var(--vscode-button-hoverBackground)}
button:focus-visible{outline:2px solid var(--vscode-focusBorder,currentColor);outline-offset:2px}
button:disabled{color:var(--vscode-disabledForeground,var(--vscode-descriptionForeground));background:var(--vscode-button-secondaryBackground);border-color:var(--vscode-panel-border);cursor:not-allowed}
table{border-collapse:collapse;width:100%;margin:1em 0}th,td{text-align:left;padding:.6em;border-bottom:1px solid var(--vscode-panel-border)}
.test-column{border-left:2px solid var(--vscode-panel-border);padding-left:1.3em}
.stage-action{min-width:7em}.stage-action:enabled::before{content:'\\25B6';font-size:.7em;margin-right:.55em}
td button+button{display:block;min-width:0;background:transparent;color:var(--vscode-textLink-foreground);border:0;text-decoration:underline;padding:.3em 0}
td button+button:hover:enabled{background:transparent;color:var(--vscode-textLink-activeForeground,var(--vscode-textLink-foreground))}
.input-picker{display:flex;gap:.6em;align-items:center;flex-wrap:wrap;margin:1em 0}.input-picker select{font:inherit;color:var(--vscode-dropdown-foreground,var(--vscode-foreground));background:var(--vscode-dropdown-background,var(--vscode-editor-background));border:1px solid var(--vscode-dropdown-border,var(--vscode-focusBorder,currentColor));border-radius:4px;padding:.45em;max-width:100%;min-width:16em}.input-picker select:focus-visible{outline:2px solid var(--vscode-focusBorder,currentColor);outline-offset:2px}.toolbar{display:flex;gap:.6em;align-items:center;flex-wrap:wrap}.muted{color:var(--vscode-descriptionForeground)}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:18em;overflow:auto}#details{border-top:1px solid var(--vscode-panel-border)}
</style></head><body><h1 id="dashboard-title">Build, Launch and Test</h1><div class="input-picker"><label for="input">Input</label><select id="input"></select><button id="browse-file">Choose file…</button></div><p class="muted">Only deploy-ready targets from your tool configuration are displayed. Configure tools to add more.</p><div class="toolbar"><button id="all">Run all tests</button><button id="abort" hidden>Abort</button><button id="configure">Configure Tools</button><button id="refresh">Refresh</button><button id="output">Show Output</button><span id="progress" role="status"></span></div><table><colgroup span="1"></colgroup><colgroup span="3"></colgroup><colgroup id="test-colgroup" span="1" hidden></colgroup><thead><tr><th scope="col" rowspan="2">Computer</th><th scope="colgroup" colspan="3">Program</th><th id="test-group" scope="colgroup" class="test-column" hidden>Test runners</th></tr><tr><th scope="col">Build BASIC</th><th scope="col">Prepare</th><th scope="col">Launch</th><th id="test-header" scope="col" class="test-column" hidden>Tests</th></tr></thead><tbody id="rows"></tbody></table><p id="empty" hidden>No deploy-ready targets found. Configure the required tools and refresh.</p><section id="details"><h2>Details</h2><p id="summary" class="muted">Program stages build, prepare and launch your application. Tests build and run separate test runners and verify their captures.</p><pre id="log"></pre></section><script nonce="${nonce}">
const vscode=acquireVsCodeApi();const rows=document.getElementById('rows');let busy=false;let inputOptionsSignature='';const stages=['basic','prepare','launch','tests'];
function send(command,extra={}){vscode.postMessage({command,...extra})}document.getElementById('all').onclick=()=>send('all');document.getElementById('input').onchange=event=>send('selectInput',{value:event.target.value});document.getElementById('browse-file').onclick=()=>send('browseFile');document.getElementById('abort').onclick=()=>send('abort');document.getElementById('configure').onclick=()=>send('configure');document.getElementById('refresh').onclick=()=>send('refresh');document.getElementById('output').onclick=()=>send('output');
window.addEventListener('message',event=>{const m=event.data;if(m.command!=='state')return;busy=m.busy;const showTests=!!m.hasTests||(busy&&m.rows.some(row=>row.stages.tests?.pending));const isFile=m.inputKind==='file';document.getElementById('dashboard-title').textContent=m.inputKind==='none'?'Build, Launch and Test':showTests?'Build and Test Project':isFile?'Build and Launch File':'Build and Launch Project';const input=document.getElementById('input'),choices=m.inputs||[],signature=JSON.stringify(choices);if(signature!==inputOptionsSignature){input.replaceChildren();for(const item of choices){const option=document.createElement('option');option.value=item.value;option.textContent=item.label;input.appendChild(option)}if(!choices.length){const option=document.createElement('option');option.value='';option.textContent='No program selected';input.appendChild(option)}inputOptionsSignature=signature}if(input.value!==(m.inputId||''))input.value=m.inputId||'';input.disabled=busy||!choices.length;document.getElementById('browse-file').disabled=busy;document.getElementById('configure').disabled=busy;for(const id of ['test-colgroup','test-group','test-header'])document.getElementById(id).hidden=!showTests;document.getElementById('all').textContent=m.hasTests?'Run all tests':'Prepare all';document.getElementById('progress').textContent=m.aborting?'Stopping…':m.progress||'';document.getElementById('all').disabled=busy||!m.rows.length;const abort=document.getElementById('abort');abort.hidden=!busy;abort.disabled=!!m.aborting;abort.textContent=m.aborting?'Stopping…':'Abort';document.getElementById('empty').hidden=!!m.rows.length;document.getElementById('empty').textContent=m.inputKind==='none'?'Choose a project or file to get started.':'No deploy-ready targets found. Configure the required tools and refresh.';rows.replaceChildren();for(const row of m.rows){const tr=document.createElement('tr');const label=document.createElement('td');label.textContent=row.label+' — '+row.emulator+' ('+row.name+')';tr.appendChild(label);for(const stage of stages){if(stage==='tests'&&!showTests)continue;const td=document.createElement('td');if(stage==='tests')td.className='test-column';const b=document.createElement('button');b.className='stage-action';const result=row.stages[stage];b.textContent=result?.pending?result.text:stage==='tests'&&!m.hasTests?'No tests':result?.text||'Run';b.disabled=busy||(stage==='tests'&&!m.hasTests);b.title=b.disabled?(result?.detail||b.textContent):result?'Run again. '+(result.detail||''):'Run '+stage;b.setAttribute('aria-label',b.disabled?row.label+' '+stage+': '+b.textContent:'Run '+stage+' for '+row.label+(result?' again ('+result.text+')':''));b.onclick=()=>send('run',{name:row.name,stage});td.appendChild(b);if(result&&!result.pending){const d=document.createElement('button');d.textContent='Details';d.setAttribute('aria-label','Details for '+row.label+' '+stage);d.onclick=()=>send('details',{name:row.name,stage});td.appendChild(d)}tr.appendChild(td)}rows.appendChild(tr)}if(m.detail){document.getElementById('summary').textContent=m.detail.title;document.getElementById('log').textContent=m.detail.text||''}else{document.getElementById('summary').textContent=showTests?'Program stages build, prepare and launch your application. Tests build and run separate test runners and verify their captures.':'Build BASIC compiles the program; Prepare creates deployment files; Launch starts the emulator.';document.getElementById('log').textContent=''}});
setInterval(()=>{if(!busy)send('refresh')},4000);send('refresh');
</script></body></html>`;
}

module.exports = { available, readyComputers, projectRevision, fileRevision, hasProjectTests, testResources, resourcesConflict, runCompatible, renderDashboard };
