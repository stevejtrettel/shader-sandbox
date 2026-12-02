/**
 * Validator diagnostics. Errors block execution; warnings mark legal
 * plans with likely mistakes or known costs (fail loudly, never
 * approximately).
 */

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticCode =
  // References and declarations
  | 'duplicate-name'
  | 'unknown-resource'
  | 'unknown-pass'
  | 'unknown-uniform'
  | 'unknown-view'
  | 'unknown-control'
  | 'invalid-declaration'
  | 'missing-init'
  | 'guard-without-watch'
  // The D032 boundary
  | 'display-pass-in-schedule'
  | 'view-pass-writes'
  | 'dead-pass'
  | 'unscheduled-pass'
  // Snapshot groups (D027)
  | 'group-member-reads-current'
  | 'group-multi-writer'
  | 'modify-in-group'
  // Write modes (W108)
  | 'modify-samples-target'
  | 'uncommitted-write'
  // Version bindings (D033)
  | 'history-exceeded'
  // Steps and repeats (D030, D031)
  | 'nested-step'
  | 'step-without-commit'
  | 'invalid-repeat-count';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  /** What the diagnostic is about, e.g. "pass jacobi" or "resource psi". */
  where?: string;
}
