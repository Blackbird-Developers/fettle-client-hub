import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Text saved in the wrong encoding shows "…" and "·" as two or three odd
// characters on screen (the Progression page showed "Loading comparison"
// followed by them). This catches it in the source before staff or clients see it.
const ROOT = join(__dirname, "../..");
const FOLDERS = ["src", "supabase/functions", "supabase/migrations", "index.html", "public"];
const TEXT = /\.(tsx?|jsx?|mjs|css|html|sql|json|md|txt)$/;
// UTF-8 bytes read as Windows-1252: a-circumflex + euro sign starts "…", "–",
// "’" and "“"; A-circumflex or A-tilde before a Latin-1 symbol or letter
// starts "·", "£", "é" and the like. Written as escapes so this file passes.
const MOJIBAKE = /\u00e2\u20ac|\u00c2[\u0080-\u00bf]|\u00c3[\u0080-\u00bf]/;

function files(path: string): string[] {
  const full = join(ROOT, path);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return [];
  }
  if (stat.isFile()) return TEXT.test(full) ? [full] : [];
  return readdirSync(full).flatMap((name) => (name === "node_modules" ? [] : files(join(path, name))));
}

describe("source text encoding", () => {
  it("has no characters garbled by a wrong encoding", () => {
    const garbled = FOLDERS.flatMap(files).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => MOJIBAKE.test(line))
        .map(({ index }) => `${relative(ROOT, file)}:${index + 1}`)
    );
    expect(garbled).toEqual([]);
  });
});
