/**
 * Uniform declarations as the plan sees them.
 *
 * The plan does not know where a uniform's value comes from — sliders,
 * presets, controllers, timelines, and scripts all write one stored value
 * (D028). It only needs the type and declared bounds, which the validator
 * uses for Repeat counts (D031) and watched-input typing (F4).
 */

export type UniformType =
  | 'float' | 'vec2' | 'vec3' | 'vec4'
  | 'int' | 'ivec2' | 'ivec3' | 'ivec4'
  | 'bool'
  | 'mat2' | 'mat3' | 'mat4';

export interface UniformDecl {
  name: string;
  type: UniformType;
  /**
   * Declared range. Required (finite, min >= 0, integer type) when the
   * uniform drives a Repeat count — the bounds give the validator a static
   * worst-case pass count and the runtime a clamp (D031).
   */
  min?: number;
  max?: number;
}
