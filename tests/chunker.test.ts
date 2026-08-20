import { describe, expect, it } from 'vitest';
import { allocateQuota, chunkMarkdown, packChunks, stripNoise } from '../src/ai/chunker';

describe('stripNoise', () => {
  it('removes frontmatter, quiz blocks and comments', () => {
    const text = stripNoise(
      ['---', 'tags: [a]', '---', 'Body text.', '```quiz', 'questions: []', '```', '%%private%%'].join('\n'),
    );
    expect(text).toBe('Body text.');
  });
});

describe('chunkMarkdown', () => {
  it('returns a single chunk when the note fits', () => {
    expect(chunkMarkdown('a.md', 'short', 100)).toEqual([{ path: 'a.md', text: 'short' }]);
  });

  it('returns nothing for an empty note', () => {
    expect(chunkMarkdown('a.md', '   \n', 100)).toEqual([]);
  });

  it('splits at headings rather than mid-sentence', () => {
    const source = ['# One', 'x'.repeat(60), '# Two', 'y'.repeat(60)].join('\n');
    const chunks = chunkMarkdown('a.md', source, 80);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text.startsWith('# One')).toBe(true);
    expect(chunks[1]?.text.startsWith('# Two')).toBe(true);
  });

  it('falls back to paragraph breaks for an oversized section', () => {
    const source = ['# One', 'a'.repeat(50), '', 'b'.repeat(50)].join('\n');
    expect(chunkMarkdown('a.md', source, 70).length).toBeGreaterThan(1);
  });
});

describe('packChunks', () => {
  const chunk = (path: string, length: number) => ({ path, text: 'x'.repeat(length) });

  it('sends several short notes in one request', () => {
    const packed = packChunks([chunk('a.md', 20), chunk('b.md', 20), chunk('c.md', 20)], 200);
    expect(packed).toHaveLength(1);
    expect(packed[0]?.path).toBe('a.md, b.md, c.md');
  });

  it('labels each note inside a shared chunk', () => {
    const packed = packChunks([chunk('a.md', 5), chunk('b.md', 5)], 200);
    expect(packed[0]?.text).toContain('--- a.md ---');
    expect(packed[0]?.text).toContain('--- b.md ---');
  });

  it('leaves a lone chunk exactly as it was', () => {
    const only = chunk('a.md', 20);
    expect(packChunks([only], 200)).toEqual([only]);
  });

  it('starts a new request once the budget is full', () => {
    const packed = packChunks([chunk('a.md', 60), chunk('b.md', 60), chunk('c.md', 60)], 160);
    expect(packed).toHaveLength(2);
    // Headers included: a packed chunk must not overshoot the request budget.
    expect(packed.every((entry) => entry.text.length <= 160)).toBe(true);
  });

  it('never drops a note, however tight the budget', () => {
    const chunks = [chunk('a.md', 90), chunk('b.md', 90)];
    const packed = packChunks(chunks, 50);
    expect(packed).toHaveLength(2);
    expect(packed.map((entry) => entry.path)).toEqual(['a.md', 'b.md']);
  });

  it('keeps the question count honest for a folder of small notes', () => {
    // Ten short notes used to mean ten requests and ten questions, whatever
    // the dialog asked for, because every chunk is worth at least one.
    const chunks = Array.from({ length: 10 }, (_, i) => chunk(`${i}.md`, 100));
    const packed = packChunks(chunks, 12_000);
    expect(packed).toHaveLength(1);
    expect(allocateQuota(packed, 4)).toEqual([4]);
  });

  it('has nothing to do with nothing', () => {
    expect(packChunks([], 100)).toEqual([]);
  });
});

describe('allocateQuota', () => {
  it('gives everything to a single chunk', () => {
    expect(allocateQuota([{ path: 'a', text: 'x' }], 7)).toEqual([7]);
  });

  it('splits in proportion to length and still adds up', () => {
    const quota = allocateQuota(
      [
        { path: 'a', text: 'x'.repeat(300) },
        { path: 'b', text: 'x'.repeat(100) },
      ],
      8,
    );
    expect(quota.reduce((a, b) => a + b, 0)).toBe(8);
    expect(quota[0]).toBeGreaterThan(quota[1] as number);
  });

  it('never starves a chunk', () => {
    const quota = allocateQuota(
      [
        { path: 'a', text: 'x'.repeat(1000) },
        { path: 'b', text: 'x' },
      ],
      3,
    );
    expect(Math.min(...quota)).toBeGreaterThanOrEqual(1);
  });
});
