import fs from "node:fs";
import path from "node:path";

const src = path.resolve("node_modules/pdfjs-dist/build/pdf.worker.min.mjs");
const destDir = path.resolve("public");
const dest = path.join(destDir, "pdf.worker.min.mjs");

if (fs.existsSync(src)) {
  fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(src, dest);
  console.log("Copied pdf.worker.min.mjs -> public/pdf.worker.min.mjs");
} else {
  console.warn("pdfjs-dist worker not found at", src);
}
