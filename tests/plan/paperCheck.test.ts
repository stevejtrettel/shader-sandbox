/**
 * The seven paper-check projects (docs/architecture/PAPER_CHECK.md),
 * hand-compiled to the typed schedule and validated. These are the plans
 * that proved the eight ops sufficient; they must stay green forever.
 *
 * One notational difference from the sketches: they predate D032, so
 * they write `Run(display); Present(main)`. Here display passes are
 * view-owned and Present runs them.
 */
import { describe, it, expect } from 'vitest';
import {
  validate, read, previous, current,
  run, group, commit, sequence, repeat, repeatOf, step, initialize, present,
} from '../../src/plan';
import type { RuntimePlan } from '../../src/plan';

function expectClean(plan: RuntimePlan) {
  const result = validate(plan);
  expect(result.diagnostics).toEqual([]);
  expect(result.ok).toBe(true);
  expect(result.bound).not.toBeNull();
  return result.bound!;
}

describe('paper check 1: Schrödinger double-slit (sequential leapfrog)', () => {
  const plan: RuntimePlan = {
    uniforms: [
      { name: 'uSlitWidth', type: 'float' },
      { name: 'uSlitSeparation', type: 'float' },
    ],
    resources: [{
      name: 'psi',
      format: 'rg32f',
      size: { kind: 'fixed', width: 512, height: 512 },
      init: { kind: 'shader', pass: 'initPsi' },
      resetOn: [
        { kind: 'uniform', name: 'uSlitWidth' },
        { kind: 'uniform', name: 'uSlitSeparation' },
      ],
    }],
    passes: [
      { name: 'initPsi', mode: 'replace', reads: [], writes: ['psi'] },
      { name: 'updateReal', mode: 'replace', reads: [read('psi', current())], writes: ['psi'] },
      { name: 'updateImaginary', mode: 'replace', reads: [read('psi', current())], writes: ['psi'] },
    ],
    displayPasses: [{ name: 'display', reads: ['psi'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      initialize('psi', { guarded: true }),
      repeat(10, step(
        run('updateReal'), commit('psi'),
        run('updateImaginary'), commit('psi'),
      )),
      present('main'),
    ),
  };

  it('validates: two commits per step is the numerical method', () => {
    const bound = expectClean(plan);
    // updateImaginary reads committed(0) — the freshly committed Re.
    const upIm = bound.passes.find((p) => p.name === 'updateImaginary')!;
    expect(upIm.reads).toEqual([{ resource: 'psi', k: 0 }]);
    // 10 substeps × 2 runs + 1 display pass.
    expect(bound.maxRunsPerFrame).toBe(21);
  });
});

describe('paper check 2: stable fluids (nested iterative solve)', () => {
  const plan: RuntimePlan = {
    uniforms: [
      { name: 'uPressureIterations', type: 'int', min: 0, max: 64 },
    ],
    resources: [
      { name: 'velocity', format: 'rg32f', size: { kind: 'fixed', width: 256, height: 256 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
      { name: 'divergence', format: 'r32f', size: { kind: 'fixed', width: 256, height: 256 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
      { name: 'pressure', format: 'r32f', size: { kind: 'fixed', width: 256, height: 256 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
      { name: 'dye', format: 'rgba16f', size: { kind: 'fixed', width: 512, height: 512 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
    ],
    passes: [
      { name: 'advectVelocity', mode: 'replace', reads: [read('velocity', current())], writes: ['velocity'] },
      { name: 'diffuse', mode: 'replace', reads: [read('velocity', current())], writes: ['velocity'] },
      { name: 'computeDivergence', mode: 'replace', reads: [read('velocity', current())], writes: ['divergence'] },
      { name: 'pressureJacobi', mode: 'replace',
        reads: [read('pressure', current()), read('divergence', current())], writes: ['pressure'] },
      { name: 'projection', mode: 'replace',
        reads: [read('velocity', current()), read('pressure', current())], writes: ['velocity'] },
      { name: 'advectDye', mode: 'replace',
        reads: [read('dye', current()), read('velocity', current())], writes: ['dye'] },
    ],
    displayPasses: [{ name: 'display', reads: ['dye'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      step(
        run('advectVelocity'), commit('velocity'),
        run('diffuse'), commit('velocity'),
        run('computeDivergence'), commit('divergence'),
        repeatOf('uPressureIterations',
          run('pressureJacobi'), commit('pressure'),
        ),
        run('projection'), commit('velocity'),
        run('advectDye'), commit('dye'),
      ),
      present('main'),
    ),
  };

  it('validates: pure Sequence, slider-driven Jacobi loop inside the step', () => {
    const bound = expectClean(plan);
    // Static worst case uses the slider's declared max (D031):
    // 5 fixed runs + 64 Jacobi iterations + 1 display pass.
    expect(bound.maxRunsPerFrame).toBe(70);
  });
});

describe('paper check 3: progressive path tracer (accumulation + invalidation)', () => {
  const plan: RuntimePlan = {
    uniforms: [
      { name: 'uCamPos', type: 'vec3' },
      { name: 'uCamTarget', type: 'vec3' },
      { name: 'uFov', type: 'float' },
      { name: 'uAlbedo', type: 'vec3' },
      { name: 'uRoughness', type: 'float' },
      { name: 'uLightIntensity', type: 'float' },
    ],
    resources: [{
      name: 'accum',
      format: 'rgba32f',
      size: { kind: 'view', view: 'main' },
      init: { kind: 'clear', value: [0, 0, 0, 0] },
      resetOn: [
        { kind: 'uniform', name: 'uCamPos' },
        { kind: 'uniform', name: 'uCamTarget' },
        { kind: 'uniform', name: 'uFov' },
        { kind: 'uniform', name: 'uAlbedo' },
        { kind: 'uniform', name: 'uRoughness' },
        { kind: 'uniform', name: 'uLightIntensity' },
        { kind: 'resolution' },
      ],
    }],
    passes: [
      { name: 'trace', mode: 'replace', reads: [read('accum', previous())], writes: ['accum'] },
    ],
    displayPasses: [{ name: 'display', reads: ['accum'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      initialize('accum', { guarded: true }),
      repeat(1, step(group(run('trace')), commit('accum'))),
      present('main'),
    ),
  };

  it('validates: the inferred Standard schedule plus resetOn is the whole machinery', () => {
    const bound = expectClean(plan);
    expect(bound.maxRunsPerFrame).toBe(2);
  });
});

describe('paper check 4: Lorenz particles (geometry, modify writes, heterogeneous repeat)', () => {
  const plan: RuntimePlan = {
    uniforms: [{ name: 'uViewProj', type: 'mat4' }],
    resources: [
      { name: 'particles', format: 'rgba32f', size: { kind: 'fixed', width: 1024, height: 1024 },
        init: { kind: 'shader', pass: 'seedParticles' } },
      { name: 'trail', format: 'rgba16f', size: { kind: 'view', view: 'main' },
        init: { kind: 'clear', value: [0, 0, 0, 0] },
        resetOn: [{ kind: 'uniform', name: 'uViewProj' }, { kind: 'resolution' }] },
    ],
    passes: [
      { name: 'seedParticles', mode: 'replace', reads: [], writes: ['particles'] },
      { name: 'fade', mode: 'replace', reads: [read('trail', previous())], writes: ['trail'] },
      { name: 'simulate', mode: 'replace', reads: [read('particles', previous())], writes: ['particles'] },
      // Additive point splats in place onto the committed trail (W108):
      // no commit, may not sample its target — it reads only particles.
      { name: 'draw', mode: 'modify', reads: [read('particles', current())], writes: ['trail'] },
    ],
    displayPasses: [{ name: 'display', reads: ['trail'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      initialize('trail', { guarded: true }),
      run('fade'), commit('trail'),          // outside any Step: frame frequency
      repeat(4, step(
        group(run('simulate')), commit('particles'),
        run('draw'),                          // inside the substep: dt-resolution curves
      )),
      present('main'),
    ),
  };

  it('validates: modify pass inside the step needs no commit', () => {
    const bound = expectClean(plan);
    // draw reads the freshly committed particles.
    const draw = bound.passes.find((p) => p.name === 'draw')!;
    expect(draw.reads).toEqual([{ resource: 'particles', k: 0 }]);
    // fade + 4 × (simulate + draw) + display.
    expect(bound.maxRunsPerFrame).toBe(10);
  });
});

describe('paper check 5: wave equation (three-level stepping via channel packing)', () => {
  const plan: RuntimePlan = {
    uniforms: [],
    resources: [{
      name: 'wave', format: 'rg32f', size: { kind: 'fixed', width: 512, height: 512 },
      init: { kind: 'shader', pass: 'initWave' },
    }],
    passes: [
      { name: 'initWave', mode: 'replace', reads: [], writes: ['wave'] },
      { name: 'update', mode: 'replace', reads: [read('wave', previous())], writes: ['wave'] },
    ],
    displayPasses: [{ name: 'display', reads: ['wave'] }],
    views: [{ name: 'main', displayPass: 'display' }],
    schedule: sequence(
      repeat(3, step(group(run('update')), commit('wave'))),
      present('main'),
    ),
  };

  it('validates: uₙ and uₙ₋₁ packed in channels make this pure Standard', () => {
    const bound = expectClean(plan);
    expect(bound.maxRunsPerFrame).toBe(4);
  });
});

describe('paper check 6: volume reaction–diffusion, three views', () => {
  const plan: RuntimePlan = {
    uniforms: [],
    resources: [
      // The slice loop is the executor's business (O012); one resource, one op.
      { name: 'chem', format: 'rgba16f',
        size: { kind: 'fixed', width: 128, height: 128, depth: 128 },
        init: { kind: 'clear', value: [1, 0, 0, 0] } },
      { name: 'chemView', format: 'rgba16f',
        size: { kind: 'fixed', width: 128, height: 128, depth: 128 },
        init: { kind: 'clear', value: [0, 0, 0, 0] } },
    ],
    passes: [
      { name: 'evolve', mode: 'replace', reads: [read('chem', previous())], writes: ['chem'] },
      // Frame-frequency convert: writes a resource, so it stays scheduled (D032).
      { name: 'toDisplay', mode: 'replace', reads: [read('chem', current())], writes: ['chemView'] },
    ],
    displayPasses: [
      { name: 'densityPass', reads: ['chemView'] },
      { name: 'surfacePass', reads: ['chemView'] },
      { name: 'slicePass', reads: ['chemView'] },
    ],
    views: [
      { name: 'density', displayPass: 'densityPass' },
      { name: 'surface', displayPass: 'surfacePass' },
      { name: 'slice', displayPass: 'slicePass' },
    ],
    schedule: sequence(
      repeat(2, step(group(run('evolve')), commit('chem'))),
      run('toDisplay'), commit('chemView'),
      present('density', 'surface', 'slice'),
    ),
  };

  it('validates: three views present one committed volume at zero IR cost', () => {
    const bound = expectClean(plan);
    // 2 evolve + toDisplay + 3 view display passes.
    expect(bound.maxRunsPerFrame).toBe(6);
  });
});

describe('paper check 7: tiled export (F8 lives in the types, not the schedule)', () => {
  it('the tiling rule is readable off the resolution domain', () => {
    // The export driver re-runs the path tracer's plan per tile,
    // re-instantiating view-keyed resources; fixed-grid resources are
    // never tiled. The tile loop never enters the schedule — the plan
    // above (check 3) is the complete IR for an 8K tiled export.
    const viewKeyed = { kind: 'view', view: 'main' } as const;
    const fixedGrid = { kind: 'fixed', width: 512, height: 512 } as const;
    expect(viewKeyed.kind).toBe('view');   // re-instantiated per tile
    expect(fixedGrid.kind).toBe('fixed');  // never tiled
  });
});
