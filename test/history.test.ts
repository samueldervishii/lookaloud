import assert from "node:assert/strict";
import { test } from "node:test";
import { createHistory, MAX_ANSWER_CHARS } from "../public/history.js";

test("keeps the last 5 turns, oldest first", () => {
  const history = createHistory();
  assert.deepEqual(history.turns(), []);
  for (let n = 1; n <= 7; n++) history.add(`Q${n}`, `A${n}`);
  assert.deepEqual(
    history.turns().map(({ question }) => question),
    ["Q3", "Q4", "Q5", "Q6", "Q7"],
  );
  assert.deepEqual(history.turns().at(-1), { question: "Q7", answer: "A7" });
});

test("skips empty answers and shortens long ones without breaking an emoji", () => {
  const history = createHistory();
  history.add("Q", " \n");
  assert.deepEqual(history.turns(), []);
  history.add("Q", `${"x".repeat(MAX_ANSWER_CHARS - 1)}🦆 and more`);
  const { answer } = history.turns()[0]!;
  assert.equal(answer.length, MAX_ANSWER_CHARS);
  assert.ok(answer.isWellFormed());
});
