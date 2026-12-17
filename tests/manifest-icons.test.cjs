const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("manifest and toolbar icons resolve to correctly sized PNG files", () => {
  const expectedSizes = [16, 32, 48, 128];

  for (const size of expectedSizes) {
    const iconPath = manifest.icons[String(size)];
    assert.equal(iconPath, `icons/icon${size}.png`);
    const imagePath = path.join(root, iconPath);
    assert.equal(fs.existsSync(imagePath), true, `${iconPath} must exist`);
    const image = fs.readFileSync(imagePath);
    assert.deepEqual(image.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(image.readUInt32BE(16), size, `${iconPath} width`);
    assert.equal(image.readUInt32BE(20), size, `${iconPath} height`);
  }

  assert.deepEqual(manifest.action.default_icon, {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
  });
});
