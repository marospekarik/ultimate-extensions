export type Piece = { text: string; changed: boolean };

const MAX_CELLS = 4_000_000;

const tokens = (text: string) => text.split(/(\s+)/).filter(Boolean);

const merge = (pieces: Piece[]) =>
  pieces.reduce<Piece[]>((all, piece) => {
    const last = all.at(-1);
    if (last && last.changed === piece.changed) last.text += piece.text;
    else all.push({ ...piece });
    return all;
  }, []);

/** Word-level diff: the pieces of `before` that are gone and of `after` that are new; undefined when the text is too long to compare. */
export function wordDiff(before: string, after: string) {
  const a = tokens(before);
  const b = tokens(after);
  const width = b.length + 1;
  if ((a.length + 1) * width > MAX_CELLS) return undefined;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const removed: Piece[] = [];
  const added: Piece[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      removed.push({ text: a[i], changed: false });
      added.push({ text: b[j], changed: false });
      i++;
      j++;
    } else if (
      j >= b.length ||
      (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])
    ) {
      removed.push({ text: a[i], changed: !/^\s+$/.test(a[i]) });
      i++;
    } else {
      added.push({ text: b[j], changed: !/^\s+$/.test(b[j]) });
      j++;
    }
  }
  return { before: merge(removed), after: merge(added) };
}
