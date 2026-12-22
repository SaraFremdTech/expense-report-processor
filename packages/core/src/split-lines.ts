/** Longer lines are cut, so that a file without line breaks cannot fill the memory. */
export const MAX_LINE_LENGTH = 64 * 1024;

export interface Line {
  number: number;
  text: string;
  /** The line was longer than the limit, and only its start was kept. */
  isCut: boolean;
}

export async function* splitLines(chunks: AsyncIterable<string>): AsyncGenerator<Line> {
  let number = 1;
  let text = '';
  let isCut = false;

  const append = (part: string) => {
    isCut ||= text.length + part.length > MAX_LINE_LENGTH;
    text = (text + part).slice(0, MAX_LINE_LENGTH);
  };

  for await (const chunk of chunks) {
    let from = 0;
    for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', from)) {
      append(chunk.slice(from, end));
      yield { number, text: text.replace(/\r$/, ''), isCut };
      number += 1;
      text = '';
      isCut = false;
      from = end + 1;
    }
    append(chunk.slice(from));
  }
  if (text) yield { number, text, isCut };
}
