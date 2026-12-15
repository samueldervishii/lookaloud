// Punctuation followed by a space, or a line break, ends a sentence.
// "3.5" has no space after the dot, so it is left alone.
const BOUNDARY = /[.!?…]+["'”’)]*\s+|\n+/g;
const ABBREVIATION = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|No|vs|approx|e\.g|i\.e)\.\s+$/i;

/** Collects streamed text and hands back each sentence as soon as it is complete. */
export function createSentenceSplitter() {
  let buffer = "";

  return {
    /** @param {string} text @returns {string[]} sentences completed by this chunk */
    push(text) {
      buffer += text;
      const sentences = [];
      let start = 0;
      for (const match of buffer.matchAll(BOUNDARY)) {
        const end = match.index + match[0].length;
        const sentence = buffer.slice(start, end);
        if (ABBREVIATION.test(sentence)) continue;
        if (sentence.trim()) sentences.push(sentence.trim());
        start = end;
      }
      buffer = buffer.slice(start);
      return sentences;
    },

    /** @returns {string[]} whatever is left once the stream has ended */
    flush() {
      const rest = buffer.trim();
      buffer = "";
      return rest ? [rest] : [];
    },
  };
}
