import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("package.json, the lockfile and the newest changelog entry have the same version", () => {
  const { version } = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const changelog = read("CHANGELOG.md");
  // Skips [Unreleased], which has no number.
  const newest = changelog.match(/^## \[(\d+\.\d+\.\d+)\] - \d{4}-\d{2}-\d{2}$/m)?.[1];

  assert.equal(newest, version);
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.ok(changelog.includes(`\n[${version}]: https://`), "the version needs a link at the bottom");
});
