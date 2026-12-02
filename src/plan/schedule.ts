/**
 * The schedule: eight ops, specified in EXECUTION_MODEL.md and frozen by
 * D016/D030. Standard inference and the Shadertoy desugarer compile to
 * these; public Advanced syntax is sugar over them; every analysis in
 * validate.ts runs on this tree without a GPU.
 */

/**
 * D031 — a Repeat count is a constant or a reference to an integer
 * uniform with declared finite bounds (min >= 0), sampled once per
 * display frame. A count of 0 legally skips the block.
 */
export type RepeatCount =
  | { kind: 'constant'; value: number }
  | { kind: 'uniform'; uniform: string };

export interface RunOp {
  op: 'run';
  pass: string;
}

/**
 * Snapshot semantics (D027): members read one committed snapshot and
 * never each other's writes. Members are Run ops only — Commit inside a
 * group contradicts the snapshot, and modify passes (whose writes are
 * immediately visible) must be sequenced instead.
 */
export interface GroupOp {
  op: 'group';
  members: RunOp[];
}

export interface CommitOp {
  op: 'commit';
  resources: string[];
}

export interface SequenceOp {
  op: 'sequence';
  body: ScheduleOp[];
}

export interface RepeatOp {
  op: 'repeat';
  count: RepeatCount;
  body: ScheduleOp[];
}

/**
 * D030 — the explicit step boundary. The step counter increments only on
 * exit; every pass inside sees one stepIndex. Repeat is purely
 * structural, Step purely temporal; nesting Steps is rejected.
 */
export interface StepOp {
  op: 'step';
  body: ScheduleOp[];
}

/**
 * Establish a resource's contents from its declared init payload.
 * 'guarded' marks the compiler-inserted conditional — the only one in
 * the model (D017): run only if a watched input (resetOn list or D034
 * control source) changed since the last frame.
 */
export interface InitializeOp {
  op: 'initialize';
  resource: string;
  guarded?: boolean;
}

/**
 * D032 — run each named view's display pass at view resolution and
 * blit. Display passes write no resources, so Present is a pure render
 * of committed state.
 */
export interface PresentOp {
  op: 'present';
  views: string[];
}

export type ScheduleOp =
  | RunOp
  | GroupOp
  | CommitOp
  | SequenceOp
  | RepeatOp
  | StepOp
  | InitializeOp
  | PresentOp;

// ---------------------------------------------------------------------------
// Constructors. These exist so compilers and tests read like the schedule
// sketches in PAPER_CHECK.md rather than like JSON.
// ---------------------------------------------------------------------------

export const run = (pass: string): RunOp => ({ op: 'run', pass });

export const group = (...members: RunOp[]): GroupOp => ({ op: 'group', members });

export const commit = (...resources: string[]): CommitOp =>
  ({ op: 'commit', resources });

export const sequence = (...body: ScheduleOp[]): SequenceOp =>
  ({ op: 'sequence', body });

export const repeat = (count: number | RepeatCount, ...body: ScheduleOp[]): RepeatOp => ({
  op: 'repeat',
  count: typeof count === 'number' ? { kind: 'constant', value: count } : count,
  body,
});

/** A Repeat whose count is an integer-uniform reference (D031). */
export const repeatOf = (uniform: string, ...body: ScheduleOp[]): RepeatOp =>
  ({ op: 'repeat', count: { kind: 'uniform', uniform }, body });

export const step = (...body: ScheduleOp[]): StepOp => ({ op: 'step', body });

export const initialize = (resource: string, opts?: { guarded?: boolean }): InitializeOp =>
  opts?.guarded ? { op: 'initialize', resource, guarded: true } : { op: 'initialize', resource };

export const present = (...views: string[]): PresentOp => ({ op: 'present', views });
