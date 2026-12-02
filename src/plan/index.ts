/**
 * plan/ — the pure-data half of the runtime (RUNTIME.md): the normalized
 * RuntimePlan every authoring format compiles to, and the analyses that
 * prove a plan legal. Nothing here touches WebGL. Authoring front-ends
 * (standard/, shadertoy/) arrive in Stage 1 as sibling folders and
 * import these types like exec/ does.
 */

export type { UniformDecl, UniformType } from './uniforms';
export type {
  ResourceDecl,
  ResolutionDomain,
  PixelFormat,
  InitPayload,
  WatchedInput,
} from './resources';
export type {
  UpdatePassDecl,
  DisplayPassDecl,
  ResourceRead,
  ReadRef,
  WriteMode,
} from './passes';
export { current, previous, committed, read } from './passes';
export type {
  ScheduleOp,
  RunOp,
  GroupOp,
  CommitOp,
  SequenceOp,
  RepeatOp,
  StepOp,
  InitializeOp,
  PresentOp,
  RepeatCount,
} from './schedule';
export {
  run,
  group,
  commit,
  sequence,
  repeat,
  repeatOf,
  step,
  initialize,
  present,
} from './schedule';
export type { RuntimePlan, ViewDecl, ControlDecl } from './runtimePlan';
export type { Diagnostic, DiagnosticCode, DiagnosticSeverity } from './diagnostics';
export { validate, resolveRead } from './validate';
export type { ValidationResult, BoundPlan, BoundPass, BoundRead } from './validate';
