/**
 * One test per validator rule in EXECUTION_MODEL.md's validation list,
 * plus the positive cases that must stay legal.
 */
import { describe, it, expect } from 'vitest';
import {
  validate, read, previous, current,
  run, group, commit, sequence, repeat, repeatOf, step, initialize, present,
} from '../../src/plan';
import type { RuntimePlan, DiagnosticCode } from '../../src/plan';

/** Minimal legal plan: one feedback resource, one update, one view. */
function base(): RuntimePlan {
  return {
    uniforms: [],
    resources: [
      { name: 'buf', format: 'rgba16f', size: { kind: 'fixed', width: 64, height: 64 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
    ],
    passes: [
      { name: 'update', mode: 'replace', reads: [read('buf', previous())], writes: ['buf'] },
    ],
    displayPasses: [{ name: 'display', reads: ['buf'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(step(run('update'), commit('buf')), present('main')),
  };
}

function codes(plan: RuntimePlan): DiagnosticCode[] {
  return validate(plan).diagnostics.map((d) => d.code);
}

describe('base plan', () => {
  it('is clean', () => {
    const result = validate(base());
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe('references', () => {
  it('rejects reads of undeclared resources', () => {
    const plan = base();
    plan.passes[0].reads.push(read('ghost'));
    expect(codes(plan)).toContain('unknown-resource');
  });

  it('rejects running an unknown pass', () => {
    const plan = base();
    plan.schedule = sequence(step(run('ghost'), commit('buf')), present('main'));
    expect(codes(plan)).toContain('unknown-pass');
  });

  it('rejects presenting an unknown view', () => {
    const plan = base();
    plan.schedule = sequence(step(run('update'), commit('buf')), present('ghost'));
    expect(codes(plan)).toContain('unknown-view');
  });

  it('rejects duplicate pass names across update and display passes', () => {
    const plan = base();
    plan.displayPasses.push({ name: 'update', reads: ['buf'] });
    expect(codes(plan)).toContain('duplicate-name');
  });
});

describe('the D032 boundary', () => {
  it('rejects a display pass named in the schedule', () => {
    const plan = base();
    plan.schedule = sequence(step(run('update'), commit('buf')), run('display'), present('main'));
    expect(codes(plan)).toContain('display-pass-in-schedule');
  });

  it('rejects a view owning a resource-writing pass', () => {
    const plan = base();
    plan.views[0].displayPass = 'update';
    expect(codes(plan)).toContain('view-pass-writes');
  });

  it('rejects an update pass that writes nothing', () => {
    const plan = base();
    plan.passes.push({ name: 'nothing', mode: 'replace', reads: [read('buf')], writes: [] });
    expect(codes(plan)).toContain('invalid-declaration');
  });

  it('warns on a display pass no view owns', () => {
    const plan = base();
    plan.displayPasses.push({ name: 'orphan', reads: ['buf'] });
    const result = validate(plan);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'dead-pass' && d.severity === 'warning')).toBe(true);
  });
});

describe('snapshot groups (D027)', () => {
  /** Coupled fields a and b, each updated from both snapshots. */
  function coupled(readSpelling: 'previous' | 'current'): RuntimePlan {
    const ref = readSpelling === 'previous' ? previous() : current();
    return {
      uniforms: [],
      resources: [
        { name: 'a', format: 'r32f', size: { kind: 'fixed', width: 64, height: 64 },
          init: { kind: 'clear', value: [0, 0, 0, 0] } },
        { name: 'b', format: 'r32f', size: { kind: 'fixed', width: 64, height: 64 },
          init: { kind: 'clear', value: [0, 0, 0, 0] } },
      ],
      passes: [
        { name: 'updateA', mode: 'replace', reads: [read('a', previous()), read('b', ref)], writes: ['a'] },
        { name: 'updateB', mode: 'replace', reads: [read('a', ref), read('b', previous())], writes: ['b'] },
      ],
      displayPasses: [{ name: 'display', reads: ['a', 'b'] }],
      views: [{ name: 'main', displayPass: 'display' }],
      schedule: sequence(
        step(group(run('updateA'), run('updateB')), commit('a', 'b')),
        present('main'),
      ),
    };
  }

  it('coupled fields reading each other via previous is the canonical snapshot', () => {
    const result = validate(coupled('previous'));
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects a member reading current of another member\'s output, naming the fix', () => {
    const result = validate(coupled('current'));
    expect(result.ok).toBe(false);
    const err = result.diagnostics.find((d) => d.code === 'group-member-reads-current')!;
    expect(err.message).toContain('Sequence + Commit');
  });

  it('rejects a modify pass as a group member', () => {
    const plan = base();
    plan.passes.push({ name: 'splat', mode: 'modify', reads: [], writes: ['buf'] });
    plan.schedule = sequence(
      step(group(run('update'), run('splat')), commit('buf')),
      present('main'),
    );
    expect(codes(plan)).toContain('modify-in-group');
  });

  it('warns when two members write one resource (forced copy)', () => {
    const plan = base();
    plan.passes.push({ name: 'update2', mode: 'replace', reads: [read('buf', previous())], writes: ['buf'] });
    plan.schedule = sequence(
      step(group(run('update'), run('update2')), commit('buf')),
      present('main'),
    );
    const result = validate(plan);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'group-multi-writer')).toBe(true);
  });
});

describe('write modes (W108)', () => {
  it('rejects a modify pass sampling its own target', () => {
    const plan = base();
    plan.passes.push({ name: 'splat', mode: 'modify', reads: [read('buf', current())], writes: ['buf'] });
    plan.schedule = sequence(step(run('update'), commit('buf')), run('splat'), present('main'));
    expect(codes(plan)).toContain('modify-samples-target');
  });

  it('rejects a replace write no Commit publishes', () => {
    const plan = base();
    plan.schedule = sequence(step(run('update'), commit('buf')), run('update'), present('main'));
    const result = validate(plan);
    expect(result.ok).toBe(false);
    const err = result.diagnostics.find((d) => d.code === 'uncommitted-write')!;
    expect(err.message).toContain('Commit(buf)');
  });

  it('a modify pass legally needs no commit', () => {
    const plan = base();
    plan.passes = [{ name: 'splat', mode: 'modify', reads: [], writes: ['buf'] }];
    plan.schedule = sequence(run('splat'), present('main'));
    expect(validate(plan).diagnostics).toEqual([]);
  });
});

describe('steps (D030)', () => {
  it('rejects nested Steps', () => {
    const plan = base();
    plan.schedule = sequence(
      step(step(run('update'), commit('buf'))),
      present('main'),
    );
    expect(codes(plan)).toContain('nested-step');
  });

  it('warns on a Step containing no Commit', () => {
    const plan = base();
    plan.passes = [{ name: 'splat', mode: 'modify', reads: [], writes: ['buf'] }];
    plan.schedule = sequence(step(run('splat')), present('main'));
    const result = validate(plan);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'step-without-commit')).toBe(true);
  });
});

describe('repeat counts (D031)', () => {
  function withCount(uniform: Partial<RuntimePlan['uniforms'][number]>): RuntimePlan {
    const plan = base();
    plan.uniforms = [{ name: 'uIters', type: 'int', ...uniform } as RuntimePlan['uniforms'][number]];
    plan.schedule = sequence(
      step(repeatOf('uIters', run('update'), commit('buf')), commit('buf')),
      present('main'),
    );
    return plan;
  }

  it('accepts an integer uniform with finite bounds and reports the static worst case', () => {
    const result = validate(withCount({ min: 0, max: 20 }));
    expect(result.diagnostics).toEqual([]);
    // 20 worst-case update runs + 1 display pass.
    expect(result.bound!.maxRunsPerFrame).toBe(21);
  });

  it('rejects a non-integer-typed count uniform', () => {
    expect(codes(withCount({ type: 'float', min: 0, max: 20 }))).toContain('invalid-repeat-count');
  });

  it('rejects missing bounds', () => {
    expect(codes(withCount({}))).toContain('invalid-repeat-count');
  });

  it('rejects min < 0', () => {
    expect(codes(withCount({ min: -1, max: 20 }))).toContain('invalid-repeat-count');
  });

  it('rejects an unknown count uniform', () => {
    const plan = base();
    plan.schedule = sequence(
      step(repeatOf('uGhost', run('update'), commit('buf')), commit('buf')),
      present('main'),
    );
    expect(codes(plan)).toContain('unknown-uniform');
  });

  it('rejects a negative constant count', () => {
    const plan = base();
    plan.schedule = sequence(step(repeat(-1, run('update'), commit('buf')), commit('buf')), present('main'));
    expect(codes(plan)).toContain('invalid-repeat-count');
  });

  it('Repeat(0) legally skips the block', () => {
    const plan = base();
    plan.schedule = sequence(
      step(run('update'), commit('buf'), repeat(0, run('update'), commit('buf'))),
      present('main'),
    );
    const result = validate(plan);
    expect(result.diagnostics).toEqual([]);
    expect(result.bound!.maxRunsPerFrame).toBe(2); // skipped block contributes nothing
  });

  it('nested Repeats multiply into the static worst case', () => {
    const plan = base();
    plan.schedule = sequence(
      repeat(2, repeat(3, step(run('update'), commit('buf')))),
      present('main'),
    );
    expect(validate(plan).bound!.maxRunsPerFrame).toBe(7);
  });
});

describe('initialization and guards (D017/D034)', () => {
  it('rejects a guarded Initialize with nothing watched', () => {
    const plan = base();
    plan.schedule = sequence(
      initialize('buf', { guarded: true }),
      step(run('update'), commit('buf')),
      present('main'),
    );
    expect(codes(plan)).toContain('guard-without-watch');
  });

  it('accepts a guarded Initialize for a control-fed resource (D034)', () => {
    const plan = base();
    plan.controls = [{ name: 'transferFn' }];
    plan.resources.push({
      name: 'lut', format: 'rgba8', size: { kind: 'fixed', width: 256, height: 1 },
      init: { kind: 'control', control: 'transferFn' },
    });
    plan.displayPasses[0].reads.push('lut');
    plan.schedule = sequence(
      initialize('lut', { guarded: true }),
      step(run('update'), commit('buf')),
      present('main'),
    );
    expect(validate(plan).diagnostics).toEqual([]);
  });

  it('rejects Initialize of a resource with no init payload', () => {
    const plan = base();
    delete plan.resources[0].init;
    plan.schedule = sequence(
      initialize('buf'),
      step(run('update'), commit('buf')),
      present('main'),
    );
    expect(codes(plan)).toContain('missing-init');
  });

  it('rejects watching an undeclared uniform', () => {
    const plan = base();
    plan.resources[0].resetOn = [{ kind: 'uniform', name: 'uGhost' }];
    expect(codes(plan)).toContain('unknown-uniform');
  });
});

describe('dead code diagnostics', () => {
  it('warns on a scheduled pass whose outputs nothing reads', () => {
    const plan = base();
    plan.resources.push({
      name: 'scratch', format: 'r32f', size: { kind: 'fixed', width: 64, height: 64 },
      init: { kind: 'clear', value: [0, 0, 0, 0] },
    });
    plan.passes.push({ name: 'busywork', mode: 'replace', reads: [read('buf')], writes: ['scratch'] });
    plan.schedule = sequence(
      step(run('update'), commit('buf'), run('busywork'), commit('scratch')),
      present('main'),
    );
    const result = validate(plan);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'dead-pass')).toBe(true);
  });

  it('warns on a declared pass the schedule never runs', () => {
    const plan = base();
    plan.passes.push({ name: 'forgotten', mode: 'replace', reads: [read('buf')], writes: ['buf'] });
    const result = validate(plan);
    expect(result.ok).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'unscheduled-pass')).toBe(true);
  });

  it('does not flag init-shader passes as unscheduled', () => {
    const plan = base();
    plan.passes.push({ name: 'seed', mode: 'replace', reads: [], writes: ['buf'] });
    plan.resources[0].init = { kind: 'shader', pass: 'seed' };
    expect(validate(plan).diagnostics).toEqual([]);
  });
});
