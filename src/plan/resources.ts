/**
 * Resource declarations: the GPU data a plan owns.
 *
 * Semantics: EXECUTION_MODEL.md. A stateful resource has commit-indexed
 * logical versions (D033); ping-pong and rings are executor details that
 * never appear here.
 */

/**
 * F8 — the resolution domain settles tile-safety in the types:
 * fixed-grid resources (PDEs) are never tiled; view-keyed per-pixel
 * resources are re-instantiated per tile by the export driver. The tile
 * loop itself lives outside the plan (PAPER_CHECK.md §7).
 */
export type ResolutionDomain =
  | { kind: 'fixed'; width: number; height: number; depth?: number }
  | { kind: 'view'; view: string };

/**
 * Canonical internal formats. Three-channel float fields are stored
 * RGBA-padded (D026); authors never spell these — loaders normalize to
 * them.
 */
export type PixelFormat =
  | 'rgba8'
  | 'r16f' | 'rg16f' | 'rgba16f'
  | 'r32f' | 'rg32f' | 'rgba32f';

/**
 * D034 — the ways a resource's contents are established. Control data is
 * one payload variant among peers, re-run under the same change guard
 * that serves resetOn.
 */
export type InitPayload =
  | { kind: 'clear'; value: [number, number, number, number] }
  | { kind: 'shader'; pass: string }
  | { kind: 'external'; source: string }
  | { kind: 'control'; control: string }
  | { kind: 'script'; script: string }
  | { kind: 'copy'; from: string };

/**
 * F4 — a watched input for the re-initialize guard, typed. Uniform
 * watches cover every uniform type (a mat4 from an orbit controller is
 * change-detected like a float); 'resolution' is a runtime event, not a
 * uniform; 'control' is the D034 second trigger for control-fed contents.
 * Change detection is value inequality, sampled once per display frame
 * before substeps (D014).
 */
export type WatchedInput =
  | { kind: 'uniform'; name: string }
  | { kind: 'resolution' }
  | { kind: 'control'; name: string };

export interface ResourceDecl {
  name: string;
  format: PixelFormat;
  size: ResolutionDomain;
  /**
   * Number of committed versions readable: committed(k) requires
   * k < history. The ring advances per Commit, never per step (D033).
   * Default 1.
   */
  history?: number;
  init?: InitPayload;
  /** Watched inputs whose change re-runs Initialize and resets the
   *  resource's sample counter (D017). */
  resetOn?: WatchedInput[];
}
