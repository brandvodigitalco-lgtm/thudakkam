/**
 * Hostinger's LiteSpeed runner loads dist/server.js with require(). Node refuses require() of an ES
 * module graph that uses top-level await (ERR_REQUIRE_ASYNC_MODULE), so the API would never start.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("server entry point", () => {
  it("has no top-level await in the files the server loads at start", () => {
    const files = execFileSync("grep", ["-rlE", "^(export )?(const|let|var)? ?[^/ ].*\\bawait\\b|^await\\b", src, "--include=*.ts"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    const topLevel = files.filter((file) => {
      if (file.includes("/test/") || file.endsWith("jobs.ts") || file.includes("/tools/")) return false;
      return readFileSync(file, "utf8")
        .split("\n")
        .some((line) => /^(?:export\s+)?(?:(?:const|let|var)\s+[^=]+=\s*)?await\b/.test(line));
    });
    expect(topLevel).toEqual([]);
  });
});
