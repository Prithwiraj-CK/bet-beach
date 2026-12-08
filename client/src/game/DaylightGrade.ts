import { CustomToneMapping, ShaderChunk } from 'three';
import type { WebGLRenderer } from 'three';

const threeDefault = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

export function setDaylightGrade(renderer: WebGLRenderer) {
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(threeDefault, `
    vec3 CustomToneMapping(vec3 color) {
      vec3 daylight = ACESFilmicToneMapping(color);
      float luma = dot(daylight, vec3(0.2126, 0.7152, 0.0722));
      vec3 balance = mix(vec3(0.973, 0.999, 1.036), vec3(1.037, 1.01, 0.978), smoothstep(0.15, 0.83, luma));
      return clamp(mix(vec3(luma), daylight * balance, 0.96), 0.0, 1.0);
    }
  `);
  renderer.toneMapping = CustomToneMapping;
  renderer.toneMappingExposure = 1.04;
}
