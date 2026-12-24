import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderBanner } from "../herdr/art/make-banner.mjs";

const gif = renderBanner();

test("two renders reproduce the committed banner byte for byte", () => {
  const committed = readFileSync(new URL("../docs/banner.gif", import.meta.url));
  assert.ok(gif.equals(renderBanner()), "banner renders differ");
  assert.ok(gif.equals(committed), "regenerate docs/banner.gif with node herdr/art/make-banner.mjs");
});

test("banner is a 960x240 GIF89a with 16 frames under 300 KB", () => {
  assert.equal(gif.toString("ascii", 0, 6), "GIF89a");
  assert.equal(gif.readUInt16LE(6), 960);
  assert.equal(gif.readUInt16LE(8), 240);
  assert.ok(gif.length < 300000);

  // Walk block boundaries so compressed pixels cannot be mistaken for frame markers.
  const tableBytes = packed => (packed & 0x80) ? 3 * (2 << (packed & 7)) : 0;
  let offset = 13 + tableBytes(gif[10]);
  let frames = 0;
  while (offset < gif.length && gif[offset] !== 0x3b) {
    const type = gif[offset++];
    if (type === 0x21) {
      offset++; // Extension label
    } else {
      assert.equal(type, 0x2c);
      offset += 9 + tableBytes(gif[offset + 8]);
      offset++; // LZW minimum code size
      frames++;
    }
    while (gif[offset]) offset += 1 + gif[offset];
    assert.equal(gif[offset++], 0);
  }
  assert.equal(frames, 16);
  assert.equal(gif[offset], 0x3b);
  assert.equal(offset, gif.length - 1);
});

test("art scripts still run when started through a symlinked path", async t => {
  const { mkdtempSync, symlinkSync, rmSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { isMain } = await import("../herdr/art/make-art.mjs");
  const real = fileURLToPath(new URL("../herdr/art/make-banner.mjs", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "art-link-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const link = join(dir, "link.mjs");
  try { symlinkSync(real, link); } catch { t.skip("symlinks unavailable"); return; }
  assert.ok(isMain(new URL("../herdr/art/make-banner.mjs", import.meta.url).href, link));
  assert.ok(isMain(new URL("../herdr/art/make-banner.mjs", import.meta.url).href, real));
  assert.ok(!isMain(new URL("../herdr/art/make-banner.mjs", import.meta.url).href, undefined));
  assert.ok(!isMain(new URL("../herdr/art/make-banner.mjs", import.meta.url).href, fileURLToPath(new URL("../herdr/art/make-art.mjs", import.meta.url))));
});
