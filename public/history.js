export const MAX_TURNS = 5;
export const MAX_ANSWER_CHARS = 4000;

/**
 * The latest questions and answers, so Claude understands follow-up questions. The phone keeps
 * them, because the next question may reach another copy of the server.
 */
export function createHistory() {
  /** @type {{ question: string, answer: string }[]} */
  let turns = [];

  return {
    /** @param {string} question @param {string} answer */
    add(question, answer) {
      if (!answer.trim()) return;
      // toWellFormed() repairs an emoji that was cut in half.
      const turn = { question, answer: answer.slice(0, MAX_ANSWER_CHARS).toWellFormed() };
      turns = [...turns, turn].slice(-MAX_TURNS);
    },

    /** @returns {{ question: string, answer: string }[]} oldest first */
    turns() {
      return turns;
    },
  };
}
