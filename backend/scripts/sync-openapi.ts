import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const rootDir = join(import.meta.dir, "..");
const specPath = join(rootDir, "..", "docs", "api", "openapi.yaml");
const outPath = join(rootDir, "src", "generated", "openapi-spec.ts");

const yamlContent = readFileSync(specPath, "utf8");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(
    outPath,
    `// Auto-generated from docs/api/openapi.yaml — do not edit manually.\nexport const OPENAPI_YAML = ${JSON.stringify(yamlContent)};\n`,
    "utf8",
);

console.log(`Synced OpenAPI contract to ${outPath}`);
