import assert from "node:assert/strict";
import { test } from "node:test";
import { createSentenceSplitter } from "../public/sentences.js";

function split(chunks: string[]) {
  const splitter = createSentenceSplitter();
  return [...chunks.flatMap((chunk) => splitter.push(chunk)), ...splitter.flush()];
}

test("hands back the first sentence before the second is finished", () => {
  const splitter = createSentenceSplitter();
  assert.deepEqual(splitter.push("It's a red m"), []);
  assert.deepEqual(splitter.push("ug. It looks"), ["It's a red mug."]);
  assert.deepEqual(splitter.push(" full."), []);
  assert.deepEqual(splitter.flush(), ["It looks full."]);
  assert.deepEqual(splitter.flush(), []);
});

test("doesn't split decimals or common abbreviations", () => {
  assert.deepEqual(split(["It costs 3.50 euros. Cheap!"]), ["It costs 3.50 euros.", "Cheap!"]);
  assert.deepEqual(split(["That's Dr. ", "Smith's office. Knock first."]), [
    "That's Dr. Smith's office.",
    "Knock first.",
  ]);
});

test("gives the same result however the text is chunked", () => {
  const text = 'The sign says "Stop!" Wait here… Is it safe?\nYes.';
  const expected = ['The sign says "Stop!"', "Wait here…", "Is it safe?", "Yes."];
  assert.deepEqual(split([text]), expected);
  assert.deepEqual(split([...text]), expected);
});
