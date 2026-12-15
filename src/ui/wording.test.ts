import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGE_CATALOGUE } from "./messages";

// The wording rules of docs/contracts/stage-19-interface-design.md section 6 (issue 459): no
// exclamation marks, no emoji, no developer wording in a string a user can read.

const DEVELOPER_WORDS = /\b(rust|fixtures?|shell|mock|todo|fixme)\b/i;
const ENGINE_WORD = /\bengine\b/i;
const EMOJI = /[←-⇿⌀-⏿■-➿⬀-⯿\u{1F000}-\u{1FAFF}]/u;

// A string literal in the source, double-quoted or a template.
const LITERAL = /"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;

function sources(): string[] {
  const root = join(process.cwd(), "src");
  const walk = (directory: string): string[] =>
    readdirSync(directory).flatMap((entry) => {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) return walk(path);
      return /\.(ts|tsx)$/.test(entry) && !/\.test\./.test(entry) ? [path] : [];
    });
  return [
    ...walk(join(root, "ui")),
    join(root, "store", "simulation.ts"),
    join(root, "store", "traces.ts"),
    join(root, "store", "engineAdapter.ts"),
  ];
}

/** The literals written for a person: a space, three letters in a row, and no code in them. */
function userStrings(path: string): string[] {
  const text = readFileSync(path, "utf8");
  return [...text.matchAll(LITERAL)]
    .map((match) => match[1] ?? match[2] ?? "")
    .map((value) => value.replace(/\$\{[^}]*\}/g, ""))
    .filter(
      (value) =>
        value.includes(" ") &&
        /[A-Za-z]{3}/.test(value) &&
        !/^(import|\.|#|\/|<|http)/.test(value) &&
        !/[={}();]/.test(value),
    );
}

function offendersOf(test: (text: string) => boolean): string[] {
  const offenders: string[] = [];
  for (const path of sources()) {
    for (const value of userStrings(path)) {
      if (test(value)) {
        offenders.push(
          `${relative(process.cwd(), path).split(sep).join("/")}: ${value.slice(0, 80)}`,
        );
      }
    }
  }
  return offenders;
}

describe("the user-facing strings", () => {
  it("carry no exclamation mark, emoji or developer wording", () => {
    expect(
      offendersOf(
        (text) =>
          text.includes("!") || EMOJI.test(text) || DEVELOPER_WORDS.test(text),
      ),
    ).toEqual([]);
  });

  it("do not call the simulation the engine", () => {
    expect(offendersOf((text) => ENGINE_WORD.test(text))).toEqual([]);
  });

  it("in the message catalogue carry no exclamation mark, emoji or developer wording", () => {
    for (const [key, value] of Object.entries(MESSAGE_CATALOGUE)) {
      expect(value, key).not.toMatch(/!/);
      expect(value, key).not.toMatch(EMOJI);
      expect(value, key).not.toMatch(DEVELOPER_WORDS);
    }
  });
});
