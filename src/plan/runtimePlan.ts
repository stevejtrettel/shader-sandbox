/**
 * RuntimePlan — the normalized form every authoring format compiles to
 * and the executor consumes. Pure data; this module and its validator
 * are the only things exec/ imports from plan/.
 */

import type { ResourceDecl } from './resources';
import type { UniformDecl } from './uniforms';
import type { UpdatePassDecl, DisplayPassDecl } from './passes';
import type { ScheduleOp } from './schedule';

export interface ViewDecl {
  name: string;
  /** The display pass this view owns (D032). One per view for now;
   *  a per-view chain is the known upgrade path. */
  displayPass: string;
}

/**
 * Strawman until the Stage 6 LUT fixture freezes control-fed resources
 * (D034): the plan only needs control *names* so init payloads and watch
 * lists can be checked. Everything else about controls lives with the
 * uniform sources, outside the plan.
 */
export interface ControlDecl {
  name: string;
}

export interface RuntimePlan {
  resources: ResourceDecl[];
  uniforms: UniformDecl[];
  passes: UpdatePassDecl[];
  displayPasses: DisplayPassDecl[];
  views: ViewDecl[];
  controls?: ControlDecl[];
  schedule: ScheduleOp;
}
