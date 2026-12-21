import fs from "node:fs";
import path from "node:path";

const distRoot = path.resolve("node_modules/pdfjs-dist");
const destRoot = path.resolve("public/pdfjs");

function copyCleanDir(srcDir, destDir, skipMaps = true) {
  if (!fs.existsSync(srcDir)) return 0;
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (skipMaps && entry.name.endsWith(".map")) continue;
    fs.copyFileSync(path.join(srcDir, entry.name), path.join(destDir, entry.name));
    count++;
  }
  return count;
}

fs.mkdirSync(destRoot, { recursive: true });

const workerSrc = path.join(distRoot, "build/pdf.worker.min.mjs");
const workerDest = path.join(destRoot, "pdf.worker.min.mjs");
if (fs.existsSync(workerSrc)) {
  fs.copyFileSync(workerSrc, workerDest);
  console.log("Copied pdf.worker.min.mjs -> public/pdfjs/pdf.worker.min.mjs");
} else {
  console.warn("pdfjs-dist worker not found at", workerSrc);
}

const cmapsCount = copyCleanDir(
  path.join(distRoot, "cmaps"),
  path.join(destRoot, "cmaps"),
  true
);
const fontsCount = copyCleanDir(
  path.join(distRoot, "standard_fonts"),
  path.join(destRoot, "standard_fonts"),
  false
);

console.log(
  `Copied pdfjs assets -> public/pdfjs/ (cmaps: ${cmapsCount}, standard_fonts: ${fontsCount})`
);
