import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("the linked migration checklist maps old URLs directly to canonical shop pages", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /\]\(docs\/storefront-migration\.md\)/);
  const guide = await readFile(new URL("../docs/storefront-migration.md", import.meta.url), "utf8");
  const map = guide.match(/```csv\nold_url,status,target_url\n([\s\S]+?)\n```/);
  assert.ok(map, "missing redirect map example");

  const sources = new Set();
  const rows = map[1].split("\n").map((row) => row.split(","));
  for (const row of rows) {
    assert.equal(row.length, 3);
    const [source, status, target] = row;
    assert.equal(new URL(source).origin, "https://www.example.com");
    assert.ok(!sources.has(source), `duplicate rule for ${source}`);
    sources.add(source);
    if (status === "301") {
      assert.equal(new URL(target).origin, "https://shop.example.com");
    } else {
      assert.match(status, /^(404|410)$/);
      assert.equal(target, "");
    }
  }
  const [source, status, target] = rows[0];
  assert.equal(status, "301");
  assert.ok(guide.includes(`'${source}'`), "curl should check the first source");
  assert.ok(guide.includes(`<link rel="canonical" href="${target}">`), "canonical should match its target");
});
