import {copyFile, mkdir, mkdtemp, readFile, stat} from "node:fs/promises";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const args = process.argv.slice(2);
const vaultIndex = args.indexOf("--vault");
const vault = vaultIndex >= 0 && args[vaultIndex + 1];
const dryRun = args.includes("--dry-run");
if (!vault || vault.startsWith("--")) {
  throw new Error("Usage: npm run install:vault -- --vault /path/to/vault [--dry-run]");
}

const project = fileURLToPath(new URL("../", import.meta.url));
const config = join(resolve(vault), ".obsidian");
if (!(await stat(config)).isDirectory()) throw new Error("Vault settings folder is missing.");
const plugins = join(config, "plugins");
const destination = join(plugins, "remove-page-title");
const files = ["manifest.json", "main.js"];
for (const file of files) await readFile(join(project, file));

if (dryRun) {
  console.log(`Would install ${files.join(" and ")} in ${destination}`);
} else {
  let backup;
  for (const file of files) {
    const installed = join(destination, file);
    const exists = await stat(installed).then(() => true, error => {
      if (error.code === "ENOENT") return false;
      throw error;
    });
    if (!exists) continue;
    const backups = join(config, "remove-page-title-backups");
    await mkdir(backups, {recursive: true});
    backup ??= await mkdtemp(join(backups, "assets-"));
    await copyFile(installed, join(backup, file));
  }

  await mkdir(destination, {recursive: true});
  for (const file of files) {
    const source = join(project, file);
    const installed = join(destination, file);
    await copyFile(source, installed);
    if (!(await readFile(source)).equals(await readFile(installed))) {
      throw new Error(`Installed file differs from build: ${installed}`);
    }
  }
  if (backup) console.log(`Previous assets backed up to ${backup}`);
  console.log(`Installed and verified ${destination}`);
}
