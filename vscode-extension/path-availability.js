const fs = require("node:fs");
const path = require("node:path");

// Match the dashboard's path checks, including executable names on PATH.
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

module.exports = { available };
