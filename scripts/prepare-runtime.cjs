const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const pkg = path.join(root, "node_modules/electron");
const dist = path.join(pkg, "dist");
if (!fs.existsSync(path.join(dist, "electron.exe"))) {
  const previous = path.join(root, "prototypes/electron/node_modules/electron");
  if (
    fs.existsSync(path.join(previous, "dist/electron.exe")) &&
    JSON.parse(fs.readFileSync(path.join(previous, "package.json"))).version ===
      "45.8.2"
  ) {
    fs.symlinkSync(path.join(previous, "dist"), dist, "junction");
  } else {
    const [major, minor] = process.versions.node.split(".").map(Number);
    if (major > 22 || (major === 22 && minor >= 12)) {
      require("node:child_process").execFileSync(
        process.execPath,
        [path.join(pkg, "install.js")],
        { stdio: "inherit" },
      );
    } else {
      console.error("Electron runtime is missing. Install Node >=22.12, then run npm install again.");
      process.exit(1);
    }
  }
}
fs.writeFileSync(path.join(pkg, "path.txt"), "electron.exe");
console.log("Electron 45.8.2 runtime ready.");
