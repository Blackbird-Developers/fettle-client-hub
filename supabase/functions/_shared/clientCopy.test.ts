import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Client copy rule: British English, no em dashes. Emails, push notifications
// and error messages that the edge functions send to clients are checked
// here. Comments and log lines don't reach clients, so they are ignored, and
// so are staff-only functions.

const FUNCTIONS_DIR = join(__dirname, "..");

// Staff-only, or code that handles dashes rather than showing them.
const SKIP = [/^admin-/, /^sales-tasks\//, /^chat-suggest-reply\/logic\.ts$/];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(name) && !/[._]test\.ts$/.test(name) ? [path] : [];
  });
}

function clientText(source: string): string[] {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return withoutBlockComments
    .split("\n")
    .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
    .filter((line) => !/logStep\(|console\.\w+\(|\blog\(/.test(line));
}

describe("client copy in edge functions", () => {
  it("has no em dashes outside comments and logs", () => {
    const found: string[] = [];
    for (const path of sourceFiles(FUNCTIONS_DIR)) {
      const file = relative(FUNCTIONS_DIR, path);
      if (SKIP.some((pattern) => pattern.test(file))) continue;
      clientText(readFileSync(path, "utf8")).forEach((line) => {
        if (line.includes("—")) found.push(`${file}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(found).toEqual([]);
  });
});
