// Bundles the tests with a small stand-in for the Obsidian API and runs them with Node's test runner.
import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const outdir = mkdtempSync(join(testDir, ".build-"));
let status = 1;
try {
    await esbuild.build({
        entryPoints: readdirSync(testDir).filter((f) => f.endsWith(".test.mjs")).map((f) => join(testDir, f)),
        bundle: true,
        platform: "node",
        format: "esm",
        outExtension: { ".js": ".mjs" },
        outdir,
        external: ["jsdom"],
        alias: { obsidian: join(testDir, "obsidian-mock.mjs") },
    });
    const files = readdirSync(outdir).map((f) => join(outdir, f));
    status = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" }).status ?? 1;
} finally {
    rmSync(outdir, { recursive: true, force: true });
}
process.exit(status);
