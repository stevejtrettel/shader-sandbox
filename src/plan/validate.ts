/**
 * Plan validation: the IR analyses from EXECUTION_MODEL.md, runnable
 * without a GPU. Binds every read to canonical committed(k) (D033),
 * detects the hazards the model names, and computes the static
 * worst-case pass count (D031). Error messages speak the canonical
 * forms.
 */

import type { RuntimePlan } from './runtimePlan';
import type { ResourceDecl } from './resources';
import type { UpdatePassDecl, ReadRef, WriteMode } from './passes';
import type { ScheduleOp, GroupOp, RunOp } from './schedule';
import type { Diagnostic } from './diagnostics';

/** A read resolved to its canonical version binding (D033). */
export interface BoundRead {
  resource: string;
  /** committed(k): the k-th most recent commit visible at execution. */
  k: number;
}

export interface BoundPass {
  name: string;
  mode: WriteMode;
  reads: BoundRead[];
  writes: string[];
}

export interface BoundPlan {
  /** Update passes with every read in canonical committed(k) form. */
  passes: BoundPass[];
  /**
   * Static worst-case pass executions per display frame: scheduled Run
   * ops weighted by enclosing Repeat maxima (uniform counts contribute
   * their declared max, D031), plus one display pass per view per
   * Present.
   */
  maxRunsPerFrame: number;
}

export interface ValidationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  /** Present only when there are no errors. */
  bound: BoundPlan | null;
}

/**
 * Resolve a surface read spelling to committed(k). 'current' and
 * 'previous' are the same binding, resolved at the pass's position;
 * 'previous(back)' is committed(back - 1) (D033).
 */
export function resolveRead(ref: ReadRef): number {
  switch (ref.kind) {
    case 'current': return 0;
    case 'previous': return (ref.back ?? 1) - 1;
    case 'committed': return ref.k;
  }
}

export function validate(plan: RuntimePlan): ValidationResult {
  const diagnostics: Diagnostic[] = [];
  const error = (code: Diagnostic['code'], message: string, where?: string) =>
    diagnostics.push({ severity: 'error', code, message, where });
  const warning = (code: Diagnostic['code'], message: string, where?: string) =>
    diagnostics.push({ severity: 'warning', code, message, where });

  // ---- Name tables -------------------------------------------------------

  const resources = new Map<string, ResourceDecl>();
  for (const r of plan.resources) {
    if (resources.has(r.name)) {
      error('duplicate-name', `duplicate resource "${r.name}"`, `resource ${r.name}`);
    }
    resources.set(r.name, r);
  }

  const uniforms = new Map(plan.uniforms.map((u) => [u.name, u]));
  if (uniforms.size !== plan.uniforms.length) {
    error('duplicate-name', 'duplicate uniform declaration');
  }

  // Update and display passes share one namespace: schedules and views
  // reference passes by bare name.
  const updatePasses = new Map<string, UpdatePassDecl>();
  const displayPasses = new Map(plan.displayPasses.map((p) => [p.name, p]));
  for (const p of plan.passes) {
    if (updatePasses.has(p.name) || displayPasses.has(p.name)) {
      error('duplicate-name', `duplicate pass "${p.name}"`, `pass ${p.name}`);
    }
    updatePasses.set(p.name, p);
  }
  if (displayPasses.size !== plan.displayPasses.length) {
    error('duplicate-name', 'duplicate display pass declaration');
  }

  const views = new Map(plan.views.map((v) => [v.name, v]));
  if (views.size !== plan.views.length) {
    error('duplicate-name', 'duplicate view declaration');
  }

  const controls = new Set((plan.controls ?? []).map((c) => c.name));

  const historyOf = (r: ResourceDecl) => r.history ?? 1;

  // ---- Declaration-level checks ------------------------------------------

  for (const r of plan.resources) {
    const where = `resource ${r.name}`;
    const h = historyOf(r);
    if (!Number.isInteger(h) || h < 1) {
      error('invalid-declaration', `history must be an integer >= 1, got ${h}`, where);
    }
    if (r.size.kind === 'fixed') {
      const { width, height, depth } = r.size;
      const dims = depth === undefined ? [width, height] : [width, height, depth];
      if (!dims.every((d) => Number.isInteger(d) && d > 0)) {
        error('invalid-declaration', `fixed size dimensions must be positive integers`, where);
      }
    } else if (!views.has(r.size.view)) {
      error('unknown-view', `size tracks unknown view "${r.size.view}"`, where);
    }
    if (r.init) {
      switch (r.init.kind) {
        case 'shader':
          if (!updatePasses.has(r.init.pass)) {
            error('unknown-pass', `init shader references unknown pass "${r.init.pass}"`, where);
          }
          break;
        case 'copy':
          if (!resources.has(r.init.from)) {
            error('unknown-resource', `init copies from unknown resource "${r.init.from}"`, where);
          } else if (r.init.from === r.name) {
            error('invalid-declaration', `init cannot copy from itself`, where);
          }
          break;
        case 'control':
          if (!controls.has(r.init.control)) {
            error('unknown-control', `init references unknown control "${r.init.control}"`, where);
          }
          break;
      }
    }
    for (const w of r.resetOn ?? []) {
      if (w.kind === 'uniform' && !uniforms.has(w.name)) {
        error('unknown-uniform', `resetOn watches unknown uniform "${w.name}"`, where);
      } else if (w.kind === 'control' && !controls.has(w.name)) {
        error('unknown-control', `resetOn watches unknown control "${w.name}"`, where);
      }
    }
  }

  for (const p of plan.passes) {
    const where = `pass ${p.name}`;
    for (const rd of p.reads) {
      const res = resources.get(rd.resource);
      if (!res) {
        error('unknown-resource', `reads undeclared resource "${rd.resource}"`, where);
        continue;
      }
      if (rd.ref.kind === 'previous' && rd.ref.back !== undefined) {
        if (!Number.isInteger(rd.ref.back) || rd.ref.back < 1) {
          error('invalid-declaration', `previous(${rd.ref.back}) requires an integer >= 1`, where);
          continue;
        }
      }
      if (rd.ref.kind === 'committed' && (!Number.isInteger(rd.ref.k) || rd.ref.k < 0)) {
        error('invalid-declaration', `committed(${rd.ref.k}) requires an integer >= 0`, where);
        continue;
      }
      const k = resolveRead(rd.ref);
      if (k >= historyOf(res)) {
        error(
          'history-exceeded',
          `reads committed(${k}) of "${rd.resource}" but its declared history is ` +
            `${historyOf(res)}; declare history: ${k + 1} or reduce the read depth`,
          where,
        );
      }
    }
    if (p.writes.length === 0) {
      error('invalid-declaration',
        `update pass writes no resources; a pass that writes a view belongs to a view (D032)`,
        where);
    }
    for (const w of p.writes) {
      if (!resources.has(w)) {
        error('unknown-resource', `writes undeclared resource "${w}"`, where);
      }
    }
    if (p.mode === 'modify') {
      for (const rd of p.reads) {
        if (p.writes.includes(rd.resource)) {
          error(
            'modify-samples-target',
            `modify pass samples its own target "${rd.resource}"; in-place writes ` +
              `cannot read what they are overwriting — use replace mode with history`,
            where,
          );
        }
      }
    }
  }

  for (const p of plan.displayPasses) {
    for (const rd of p.reads) {
      if (!resources.has(rd)) {
        error('unknown-resource', `reads undeclared resource "${rd}"`, `display pass ${p.name}`);
      }
    }
  }

  for (const v of plan.views) {
    const where = `view ${v.name}`;
    if (updatePasses.has(v.displayPass)) {
      error(
        'view-pass-writes',
        `display pass "${v.displayPass}" writes resources; a pass that writes ` +
          `resources is scheduled, not view-owned (D032)`,
        where,
      );
    } else if (!displayPasses.has(v.displayPass)) {
      error('unknown-pass', `references unknown display pass "${v.displayPass}"`, where);
    }
  }

  // ---- Schedule walk ------------------------------------------------------

  // Execution-order traversal carrying: repeat multiplier for the static
  // worst case, step nesting, pending uncommitted replace-writes, and
  // per-step commit counts.
  let maxRuns = 0;
  const pending = new Map<string, Set<string>>(); // resource -> writing passes
  const scheduledPasses = new Set<string>();
  const stepCommits: number[] = [];

  const runPass = (op: RunOp, multiplier: number, where: string) => {
    if (displayPasses.has(op.pass)) {
      error(
        'display-pass-in-schedule',
        `display pass "${op.pass}" cannot be scheduled; it runs when Present ` +
          `renders its view (D032)`,
        where,
      );
      return;
    }
    const pass = updatePasses.get(op.pass);
    if (!pass) {
      error('unknown-pass', `schedule runs unknown pass "${op.pass}"`, where);
      return;
    }
    scheduledPasses.add(pass.name);
    maxRuns += multiplier;
    if (pass.mode === 'replace') {
      for (const w of pass.writes) {
        if (!pending.has(w)) pending.set(w, new Set());
        pending.get(w)!.add(pass.name);
      }
    }
  };

  const walkGroup = (op: GroupOp, multiplier: number) => {
    // Snapshot semantics (D027): collect each member's replace targets,
    // then check reads against them.
    const writers = new Map<string, string[]>(); // resource -> member passes
    for (const m of op.members) {
      const pass = updatePasses.get(m.pass);
      if (!pass) continue; // runPass reports it below
      if (pass.mode === 'modify') {
        error(
          'modify-in-group',
          `modify pass "${pass.name}" cannot be a group member: its in-place ` +
            `writes are immediately visible, which contradicts the snapshot — ` +
            `sequence it after the group instead`,
          `group member ${pass.name}`,
        );
        continue;
      }
      for (const w of pass.writes) {
        if (!writers.has(w)) writers.set(w, []);
        writers.get(w)!.push(pass.name);
      }
    }
    for (const [resource, names] of writers) {
      if (names.length > 1) {
        warning(
          'group-multi-writer',
          `"${resource}" is written by ${names.length} group members ` +
            `(${names.join(', ')}); committing it costs a copy instead of a ` +
            `zero-copy swap (EXECUTION_MODEL.md cost model)`,
          `resource ${resource}`,
        );
      }
    }
    for (const m of op.members) {
      const pass = updatePasses.get(m.pass);
      if (!pass) continue;
      for (const rd of pass.reads) {
        // 'previous'/'committed(0)' of a group-written resource is the
        // legitimate coupled-field snapshot. The 'current' spelling of one
        // signals the author expects the fresh write, which a snapshot
        // never provides.
        if (rd.ref.kind === 'current' && writers.has(rd.resource)) {
          const who = writers.get(rd.resource)!;
          error(
            'group-member-reads-current',
            `group member "${pass.name}" reads current of "${rd.resource}", which ` +
              `${who.join(', ')} writes in the same group; members observe one ` +
              `snapshot — spell the read previous, or if you need the committed ` +
              `write, use Sequence + Commit`,
            `group member ${pass.name}`,
          );
        }
      }
    }
    for (const m of op.members) runPass(m, multiplier, `group member ${m.pass}`);
  };

  const walk = (op: ScheduleOp, multiplier: number, stepDepth: number): void => {
    switch (op.op) {
      case 'run':
        runPass(op, multiplier, `run ${op.pass}`);
        break;

      case 'group':
        walkGroup(op, multiplier);
        break;

      case 'commit':
        for (const r of op.resources) {
          if (!resources.has(r)) {
            error('unknown-resource', `commits undeclared resource "${r}"`, 'commit');
          }
          pending.delete(r);
        }
        if (stepCommits.length > 0) stepCommits[stepCommits.length - 1] += 1;
        break;

      case 'sequence':
        for (const child of op.body) walk(child, multiplier, stepDepth);
        break;

      case 'repeat': {
        let factor = 0;
        if (op.count.kind === 'constant') {
          const n = op.count.value;
          if (!Number.isInteger(n) || n < 0) {
            error('invalid-repeat-count', `repeat count must be an integer >= 0, got ${n}`, 'repeat');
          } else {
            factor = n;
          }
        } else {
          const u = uniforms.get(op.count.uniform);
          const where = `repeat(${op.count.uniform})`;
          if (!u) {
            error('unknown-uniform', `repeat count references unknown uniform "${op.count.uniform}"`, where);
          } else if (u.type !== 'int') {
            error('invalid-repeat-count',
              `repeat count uniform "${u.name}" must be integer-typed, got ${u.type} (D031)`, where);
          } else if (
            u.min === undefined || u.max === undefined ||
            !Number.isFinite(u.min) || !Number.isFinite(u.max)
          ) {
            error('invalid-repeat-count',
              `repeat count uniform "${u.name}" needs finite declared min/max bounds (D031)`, where);
          } else if (!Number.isInteger(u.min) || !Number.isInteger(u.max) || u.min < 0 || u.max < u.min) {
            error('invalid-repeat-count',
              `repeat count uniform "${u.name}" needs integer bounds with 0 <= min <= max, ` +
                `got [${u.min}, ${u.max}] (D031)`, where);
          } else {
            factor = u.max;
          }
        }
        for (const child of op.body) walk(child, multiplier * factor, stepDepth);
        break;
      }

      case 'step': {
        if (stepDepth > 0) {
          error('nested-step',
            `nested Step: the step counter has one boundary; use Repeat for ` +
              `iteration inside a step (D030)`, 'step');
        }
        stepCommits.push(0);
        for (const child of op.body) walk(child, multiplier, stepDepth + 1);
        if (stepCommits.pop() === 0) {
          warning('step-without-commit',
            `Step contains no Commit; it advances the step counter without ` +
              `publishing any state (D030)`, 'step');
        }
        break;
      }

      case 'initialize': {
        const res = resources.get(op.resource);
        const where = `initialize ${op.resource}`;
        if (!res) {
          error('unknown-resource', `initializes undeclared resource "${op.resource}"`, where);
          break;
        }
        if (!res.init) {
          error('missing-init', `"${res.name}" has no declared init payload`, where);
        }
        if (op.guarded) {
          const watched = (res.resetOn?.length ?? 0) > 0 || res.init?.kind === 'control';
          if (!watched) {
            error('guard-without-watch',
              `guarded Initialize of "${res.name}" but it declares no resetOn ` +
                `watch list and no control source (D017/D034)`, where);
          }
        }
        break;
      }

      case 'present':
        for (const v of op.views) {
          if (!views.has(v)) {
            error('unknown-view', `presents unknown view "${v}"`, 'present');
          } else {
            maxRuns += multiplier; // the view's display pass
          }
        }
        break;
    }
  };

  walk(plan.schedule, 1, 0);

  // ---- Whole-plan checks ---------------------------------------------------

  // Commit-less writes: a replace pass whose next is never published is
  // the missing-history-edge error; modify writes are exempt (W108).
  for (const [resource, writerNames] of pending) {
    for (const name of writerNames) {
      error(
        'uncommitted-write',
        `"${name}" writes next of "${resource}" but no Commit publishes it; ` +
          `add Commit(${resource}) after the write`,
        `pass ${name}`,
      );
    }
  }

  // Passes runnable only through an Initialize payload are not dead.
  const initShaderPasses = new Set<string>();
  for (const r of plan.resources) {
    if (r.init?.kind === 'shader') initShaderPasses.add(r.init.pass);
  }
  for (const p of plan.passes) {
    if (!scheduledPasses.has(p.name) && !initShaderPasses.has(p.name)) {
      warning('unscheduled-pass',
        `pass "${p.name}" is declared but never scheduled and is not an init shader`,
        `pass ${p.name}`);
    }
  }

  // Dead outputs: written resources nobody reads.
  const readResources = new Set<string>();
  for (const p of plan.passes) for (const rd of p.reads) readResources.add(rd.resource);
  for (const p of plan.displayPasses) for (const rd of p.reads) readResources.add(rd);
  for (const r of plan.resources) {
    if (r.init?.kind === 'copy') readResources.add(r.init.from);
  }
  for (const p of plan.passes) {
    if (!scheduledPasses.has(p.name)) continue;
    if (p.writes.length > 0 && p.writes.every((w) => !readResources.has(w))) {
      warning('dead-pass',
        `pass "${p.name}" writes only resources nothing reads ` +
          `(${p.writes.join(', ')}); it can be skipped`,
        `pass ${p.name}`);
    }
  }

  // Display passes no view owns (D032).
  const ownedDisplayPasses = new Set(plan.views.map((v) => v.displayPass));
  for (const p of plan.displayPasses) {
    if (!ownedDisplayPasses.has(p.name)) {
      warning('dead-pass',
        `display pass "${p.name}" is referenced by no view and never runs`,
        `display pass ${p.name}`);
    }
  }

  // ---- Result --------------------------------------------------------------

  const ok = diagnostics.every((d) => d.severity !== 'error');
  const bound: BoundPlan | null = ok
    ? {
        passes: plan.passes.map((p) => ({
          name: p.name,
          mode: p.mode,
          reads: p.reads.map((rd) => ({ resource: rd.resource, k: resolveRead(rd.ref) })),
          writes: [...p.writes],
        })),
        maxRunsPerFrame: maxRuns,
      }
    : null;

  return { ok, diagnostics, bound };
}
