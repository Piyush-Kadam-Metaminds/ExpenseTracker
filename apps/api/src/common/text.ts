/** Text on one line, without characters that reorder it. Anything else could pass for a line of ours in a message. */
export const ONE_LINE = /^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩]+$/u;

/** The same for text that was saved before it was checked. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}‪-‮⁦-⁩]+/gu, ' ');
