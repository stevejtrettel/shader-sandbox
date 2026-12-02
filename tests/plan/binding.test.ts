/**
 * D033 — version bindings are commit-indexed. Surface spellings resolve
 * to canonical committed(k); history depth bounds k.
 */
import { describe, it, expect } from 'vitest';
import {
  validate, resolveRead, read, previous, current, committed,
  run, group, commit, sequence, step, present,
} from '../../src/plan';
import type { RuntimePlan } from '../../src/plan';

describe('resolveRead: surface sugar to committed(k)', () => {
  it('current and previous are the same binding, committed(0)', () => {
    expect(resolveRead(current())).toBe(0);
    expect(resolveRead(previous())).toBe(0);
    expect(resolveRead(previous(1))).toBe(0);
  });

  it('previous(k) binds to committed(k - 1)', () => {
    expect(resolveRead(previous(2))).toBe(1);
    expect(resolveRead(previous(3))).toBe(2);
  });

  it('committed(k) is already canonical', () => {
    expect(resolveRead(committed(0))).toBe(0);
    expect(resolveRead(committed(2))).toBe(2);
  });
});

/** The native spelling of the wave equation's deep history (D033):
 *  history: 2 with a previous(2) read, equivalent to channel packing. */
function wavePlan(historyDepth: number | undefined, backRead: number): RuntimePlan {
  return {
    uniforms: [],
    resources: [{
      name: 'height', format: 'r32f',
      size: { kind: 'fixed', width: 256, height: 256 },
      history: historyDepth,
      init: { kind: 'clear', value: [0, 0, 0, 0] },
    }],
    passes: [{
      name: 'update', mode: 'replace',
      reads: [read('height', previous()), read('height', previous(backRead))],
      writes: ['height'],
    }],
    displayPasses: [{ name: 'display', reads: ['height'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      step(group(run('update')), commit('height')),
      present('main'),
    ),
  };
}

describe('history depth bounds reads', () => {
  it('history: 2 admits previous(2) and binds it to committed(1)', () => {
    const result = validate(wavePlan(2, 2));
    expect(result.diagnostics).toEqual([]);
    const update = result.bound!.passes.find((p) => p.name === 'update')!;
    expect(update.reads).toEqual([
      { resource: 'height', k: 0 },
      { resource: 'height', k: 1 },
    ]);
  });

  it('rejects previous(3) with history: 2, naming the canonical form', () => {
    const result = validate(wavePlan(2, 3));
    expect(result.ok).toBe(false);
    const err = result.diagnostics.find((d) => d.code === 'history-exceeded')!;
    expect(err.message).toContain('committed(2)');
    expect(err.message).toContain('history: 3');
  });

  it('rejects previous(2) at the default history of 1', () => {
    const result = validate(wavePlan(undefined, 2));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.some((d) => d.code === 'history-exceeded')).toBe(true);
  });
});
