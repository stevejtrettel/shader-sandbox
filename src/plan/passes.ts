/**
 * Pass declarations, split along the D032 boundary: a pass that writes
 * resources is scheduled (UpdatePassDecl); a pass that writes a view
 * belongs to that view and runs under Present (DisplayPassDecl).
 *
 * Shader source, entry points, and iteration domain are deliberately
 * absent — the schedule never mentions them (PAPER_CHECK.md) and they
 * join the pass types when the executor is built.
 */

/**
 * Surface read spellings (D033). 'current' and 'previous' are sugar that
 * both bind to committed(0) at the pass's position; 'previous' with
 * back = k binds to committed(k-1). The validator resolves every read to
 * canonical committed(k) so the executor never guesses. Reads of 'next'
 * are unrepresentable by construction.
 */
export type ReadRef =
  | { kind: 'current' }
  | { kind: 'previous'; back?: number }
  | { kind: 'committed'; k: number };

export interface ResourceRead {
  resource: string;
  ref: ReadRef;
}

/**
 * W108 — 'replace' writes next and needs a Commit; 'modify' draws in
 * place onto committed(0) (blending, overlays, partial writes), may not
 * sample its own target, and needs no commit.
 */
export type WriteMode = 'replace' | 'modify';

export interface UpdatePassDecl {
  name: string;
  mode: WriteMode;
  reads: ResourceRead[];
  /**
   * replace: the resources whose 'next' this pass writes — several means
   * MRT, committing together (D015). modify: the in-place targets.
   */
  writes: string[];
  /**
   * F8 — the pass intrinsically couples to full-frame pixel
   * neighborhoods (screen-space blur class) and cannot be naively tiled;
   * the export driver must render it full-size or refuse with a clear
   * error (EXECUTION_MODEL.md, tiled rendering).
   */
  fullFrameCoupling?: boolean;
}

/**
 * D032 — owned by a view, run by Present at view resolution, re-run per
 * tile in export. Reads only committed(0); has no write mode, no writes,
 * no commit. The types make the boundary structural.
 */
export interface DisplayPassDecl {
  name: string;
  /** Resources sampled, always at committed(0). */
  reads: string[];
  /** F8 — same full-frame coupling declaration as update passes. */
  fullFrameCoupling?: boolean;
}

/** Sugar constructors for read refs, mirroring the docs' spellings. */
export const current = (): ReadRef => ({ kind: 'current' });
export const previous = (back?: number): ReadRef =>
  back === undefined ? { kind: 'previous' } : { kind: 'previous', back };
export const committed = (k: number): ReadRef => ({ kind: 'committed', k });

export const read = (resource: string, ref: ReadRef = current()): ResourceRead =>
  ({ resource, ref });
