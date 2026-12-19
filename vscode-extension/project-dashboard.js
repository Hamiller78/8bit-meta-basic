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
body{font-family:var(--vscode-font-family);padding:1em;color:var(--vscode-foreground)} button{font:inherit;cursor:pointer;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:0;padding:.45em .7em}button:hover{background:var(--vscode-button-hoverBackground)}button:disabled{opacity:.55;cursor:default}table{border-collapse:collapse;width:100%;margin:1em 0}th,td{text-align:left;padding:.6em;border-bottom:1px solid var(--vscode-panel-border)}td button{min-width:7em;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}td button:hover{background:var(--vscode-button-secondaryHoverBackground)}td button+button{display:block;min-width:0;background:transparent;color:var(--vscode-textLink-foreground);text-decoration:underline;padding:.3em 0}.toolbar{display:flex;gap:.6em;align-items:center;flex-wrap:wrap}.muted{color:var(--vscode-descriptionForeground)}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:18em;overflow:auto}#details{border-top:1px solid var(--vscode-panel-border)}
</style></head><body><h1>Build and Test Project</h1><p id="project"></p><p class="muted">Only deploy-ready targets from your tool configuration are displayed. Configure tools to add more.</p><div class="toolbar"><button id="all">Run all tests</button><button id="configure">Configure Tools</button><button id="refresh">Refresh</button><button id="output">Show Output</button><span id="progress" role="status"></span></div><table><thead><tr><th>Computer</th><th>Build BASIC</th><th>Prepare</th><th>Launch</th><th>Tests</th></tr></thead><tbody id="rows"></tbody></table><p id="empty" hidden>No deploy-ready targets found. Configure the required tools and refresh.</p><section id="details"><h2>Details</h2><p id="summary" class="muted">Select a stage to run it. Prepare includes tokenization or disk creation as needed. Launch reports that the emulator started; tests verify a capture.</p><pre id="log"></pre></section><script nonce="${nonce}">
const vscode=acquireVsCodeApi();const rows=document.getElementById('rows');let busy=false;const stages=['basic','prepare','launch','tests'];
function send(command,extra={}){vscode.postMessage({command,...extra})}document.getElementById('all').onclick=()=>send('all');document.getElementById('configure').onclick=()=>send('configure');document.getElementById('refresh').onclick=()=>send('refresh');document.getElementById('output').onclick=()=>send('output');
window.addEventListener('message',event=>{const m=event.data;if(m.command!=='state')return;busy=m.busy;document.getElementById('project').textContent='Project: '+m.project;document.getElementById('progress').textContent=m.progress||'';document.getElementById('all').disabled=busy||!m.rows.length;document.getElementById('empty').hidden=!!m.rows.length;rows.replaceChildren();for(const row of m.rows){const tr=document.createElement('tr');const label=document.createElement('td');label.textContent=row.label+' — '+row.emulator+' ('+row.name+')';tr.appendChild(label);for(const stage of stages){const td=document.createElement('td');const b=document.createElement('button');const result=row.stages[stage];b.textContent=stage==='tests'&&!m.hasTests?'No tests':result?.text||'Run';b.title=result?.detail||'Run '+stage;b.disabled=busy||(stage==='tests'&&!m.hasTests);b.onclick=()=>send('run',{name:row.name,stage});td.appendChild(b);if(result){const d=document.createElement('button');d.textContent='Details';d.setAttribute('aria-label','Details for '+row.label+' '+stage);d.onclick=()=>send('details',{name:row.name,stage});td.appendChild(d)}tr.appendChild(td)}rows.appendChild(tr)}if(m.detail){document.getElementById('summary').textContent=m.detail.title;document.getElementById('log').textContent=m.detail.text||''}});
setInterval(()=>{if(!busy)send('refresh')},4000);send('refresh');
</script></body></html>`;
}

module.exports = { available, readyComputers, projectRevision, hasProjectTests, testResources, resourcesConflict, runCompatible, renderDashboard };
