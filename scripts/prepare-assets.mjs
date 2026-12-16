import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vendorDir = path.join(rootDir, "vendor", "stillframe-ocr");
const tesseractDir = path.join(rootDir, "node_modules", "tesseract.js");
const coreDir = path.join(rootDir, "node_modules", "tesseract.js-core");
const languageDir = path.join(rootDir, "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int");
const durationFixerDir = path.join(rootDir, "node_modules", "fix-webm-duration");
const durationFixerVendorDir = path.join(rootDir, "vendor", "fix-webm-duration");

fs.rmSync(vendorDir, { recursive: true, force: true });
fs.mkdirSync(path.join(vendorDir, "core"), { recursive: true });
fs.mkdirSync(path.join(vendorDir, "tessdata", "4.0.0_best_int"), { recursive: true });
fs.mkdirSync(durationFixerVendorDir, { recursive: true });

for (const file of [
  "tesseract.min.js",
  "tesseract.min.js.LICENSE.txt",
  "worker.min.js",
  "worker.min.js.LICENSE.txt",
]) {
  fs.copyFileSync(path.join(tesseractDir, "dist", file), path.join(vendorDir, file));
}
for (const file of [
  "tesseract-core.wasm.js",
  "tesseract-core-simd.wasm.js",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm.js",
]) {
  fs.copyFileSync(path.join(coreDir, file), path.join(vendorDir, "core", file));
}
fs.copyFileSync(
  path.join(languageDir, "eng.traineddata.gz"),
  path.join(vendorDir, "tessdata", "4.0.0_best_int", "eng.traineddata.gz"),
);
fs.copyFileSync(
  path.join(coreDir, "LICENSE"),
  path.join(vendorDir, "LICENSE-APACHE-2.0.txt"),
);
fs.copyFileSync(
  path.join(durationFixerDir, "fix-webm-duration.js"),
  path.join(durationFixerVendorDir, "fix-webm-duration.js"),
);
fs.copyFileSync(
  path.join(durationFixerDir, "LICENSE"),
  path.join(durationFixerVendorDir, "LICENSE-MIT.txt"),
);
fs.writeFileSync(
  path.join(vendorDir, "LICENSE-MIT.txt"),
  `MIT License

Copyright (c) Balearica and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
);
fs.writeFileSync(
  path.join(rootDir, "THIRD_PARTY_NOTICES.txt"),
  `Third-party OCR components bundled for offline use

Tesseract.js 6.0.1 and tesseract.js-core 6.1.2
Copyright their respective contributors. Licensed under Apache License 2.0.
The complete license is in vendor/stillframe-ocr/LICENSE-APACHE-2.0.txt.
The bundled JavaScript files include additional components; their notices are
in vendor/stillframe-ocr/*.LICENSE.txt.

English OCR model from @tesseract.js-data/eng 1.0.0
The package declares the MIT license. The applicable notice is in
vendor/stillframe-ocr/LICENSE-MIT.txt. The model is distributed locally under
vendor/stillframe-ocr/tessdata/4.0.0_best_int/eng.traineddata.gz.

fix-webm-duration 1.0.6
Copyright (c) Yury Sitnikov. Licensed under MIT. The license is in
vendor/fix-webm-duration/LICENSE-MIT.txt.
`,
);
console.log(`Prepared offline OCR assets at ${vendorDir}`);
