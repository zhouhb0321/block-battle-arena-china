import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { convertJstrisToV4, decodeJstrisData } from '../jstrisConverter';
import { validateV4Replay } from '../replayV4/codec';

describe('Jstris replay converter', () => {
  const samplePath = resolve(__dirname, '../__fixtures__/jstris_sample.txt');
  const sample = readFileSync(samplePath, 'utf8').trim();

  it('decodes the LZ-string replay code into {c, d} JSON', () => {
    const json = decodeJstrisData(sample);
    expect(json).toBeTruthy();
    expect(json.c).toBeTruthy();
    expect(typeof json.d).toBe('string');
  });

  it('converts a real Jstris replay into a valid V4 replay', () => {
    const v4 = convertJstrisToV4({ encodedData: sample }, 'sample');
    expect(v4.version).toBe('4.0');
    expect(v4.events.length).toBeGreaterThan(10);
    const locks = v4.events.filter(e => e.type === 0x03).length;
    const spawns = v4.events.filter(e => e.type === 0x01).length;
    expect(locks).toBeGreaterThan(10);
    expect(spawns).toBeGreaterThan(10);
    const validation = validateV4Replay(v4);
    expect(validation.errors).toEqual([]);
    expect(validation.stats.lockCount).toBe(locks);
  });

  it('records the initial piece sequence from the Alea 7-bag', () => {
    const v4 = convertJstrisToV4({ encodedData: sample }, 'sample');
    expect(v4.metadata.initialPieceSequence?.length).toBeGreaterThan(7);
    for (const piece of v4.metadata.initialPieceSequence || []) {
      expect(['I','O','T','S','Z','J','L']).toContain(piece);
    }
  });
});