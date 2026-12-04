// Copy shared brand assets into an app's public/brand folder (run from the app directory).
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = join(dirname(fileURLToPath(import.meta.url)), "..", "brand");
const target = join(process.cwd(), "public", "brand");
mkdirSync(target, { recursive: true });
for (const file of readdirSync(source).filter((f) => f.endsWith(".png"))) {
  copyFileSync(join(source, file), join(target, file));
}
