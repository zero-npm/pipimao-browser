import { build } from "esbuild";
import fs from "node:fs/promises";
const development = process.argv.includes("--development");
// esbuild leaves old maps behind when switching back from a debug build.
for (const name of await fs.readdir("dist-electron").catch(error => {
  if (error.code === "ENOENT") return [];
  throw error;
})) if (name.endsWith(".map")) await fs.unlink("dist-electron/" + name);
await build({
  entryPoints: {
    main: "src/main/main.ts",
    preload: "src/preload/index.ts",
    "script-toggle": "src/preload/script-toggle.ts",
    plugin: "src/preload/plugin.ts",
    recorder: "src/preload/recorder.ts",
  },
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  external: ["electron"],
  sourcemap: development,
  minify: !development,
});
