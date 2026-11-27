import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

const output = "dist/base-atelier";
await mkdir(output, { recursive: true });

await Promise.all([
  build({
    entryPoints: ["src/main.js"],
    bundle: true,
    platform: "browser",
    format: "cjs",
    target: "es2022",
    external: ["obsidian"],
    minify: true,
    charset: "utf8",
    outfile: output + "/main.js"
  }),
  build({
    entryPoints: ["src/styles.css"],
    bundle: true,
    outfile: output + "/styles.css"
  }),
  ...["manifest.json", "README.md", "LICENSE", "LICENSE-charts.txt"].map(
    file => copyFile(file, output + "/" + file)
  )
]);
