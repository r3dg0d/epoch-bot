/**
 * Split a long answer into Discord-sized pieces at paragraph, line, sentence or word boundaries, in
 * that order of preference. A code block cut in two is closed at the end of one piece and reopened
 * at the start of the next, so formatting survives.
 */
export function splitMessage(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  let reopen = '';
  while (rest.length) {
    const room = max - reopen.length - 4; // leave space to close a code fence
    if (reopen.length + rest.length <= max) {
      out.push(reopen + rest);
      break;
    }
    const window = rest.slice(0, room);
    let cut = -1;
    for (const sep of ['\n\n', '\n', '. ', ' ']) {
      const at = window.lastIndexOf(sep);
      if (at > room * 0.4) {
        cut = at + (sep === '. ' ? 1 : 0);
        break;
      }
    }
    if (cut <= 0) cut = room;
    let piece = reopen + rest.slice(0, cut).trimEnd();
    rest = rest.slice(cut).trimStart();
    const fences = piece.match(/```/g)?.length ?? 0;
    if (fences % 2 === 1) {
      const lang = /```(\w*)[^`]*$/.exec(piece)?.[1] ?? '';
      piece += '\n```';
      reopen = `\`\`\`${lang}\n`;
    } else reopen = '';
    out.push(piece);
  }
  return out;
}
