import { SHADERLANGUAGE_GLSL, ShaderChunks, type GraphicsDevice } from 'playcanvas';

/**
 * three's fog on PlayCanvas's lit materials (ADR 0003, ADR 0010).
 *
 * three fades a fragment into the fog with `smoothstep(near, far, depth)` and mixes the fog color
 * in after tone mapping and the sRGB conversion, with the fog color as written (`#rrggbb`), so a
 * fully fogged surface has exactly the background color. PlayCanvas fades linearly and mixes in
 * linear light before tone mapping, which fogs the middle distance much more and tints the far
 * edge away from the sky. These chunks replace PlayCanvas's `fogPS` (the smoothstep fade) and
 * `endPS` (the fog after tone mapping and gamma) for every lit material of a device.
 */

/** `fogPS` with three's smoothstep fade for linear fog; exponential fog is PlayCanvas's own. */
export const THREE_FOG_PS = /* glsl */ `
float dBlendModeFogFactor = 1.0;
#if (FOG != NONE)
	uniform vec3 fog_color;
	#if (FOG == LINEAR)
		uniform float fog_start;
		uniform float fog_end;
	#else
		uniform float fog_density;
	#endif
#endif
#ifdef VERTEXSHADER
	float getFogFactor(float depth) {
#else
	float getFogFactor() {
		float depth = gl_FragCoord.z / gl_FragCoord.w;
#endif
	float fogFactor = 0.0;
	#if (FOG == LINEAR)
		fogFactor = 1.0 - smoothstep(fog_start, fog_end, depth);
	#elif (FOG == EXP)
		fogFactor = exp(-depth * fog_density);
	#elif (FOG == EXP2)
		fogFactor = exp(-depth * depth * fog_density * fog_density);
	#endif
	return clamp(fogFactor, 0.0, 1.0);
}
#ifdef VERTEXSHADER
	vec3 addFog(vec3 color, float depth) {
		#if (FOG != NONE)
			return mix(fog_color * dBlendModeFogFactor, color, getFogFactor(depth));
		#endif
		return color;
	}
#else
	vec3 addFog(vec3 color) {
		#if (FOG != NONE)
			return mix(fog_color * dBlendModeFogFactor, color, getFogFactor());
		#endif
		return color;
	}
#endif
`;

/**
 * `endPS` with the fog after tone mapping and gamma. The fog color uniform is linear (PlayCanvas
 * converts the scene's sRGB color), so it goes through the same output conversion first.
 */
export const THREE_END_PS = /* glsl */ `
	gl_FragColor.rgb = combineColor(litArgs_albedo, litArgs_sheen_specularity, litArgs_clearcoat_specularity);
	gl_FragColor.rgb += litArgs_emission;
	gl_FragColor.rgb = toneMap(gl_FragColor.rgb);
	gl_FragColor.rgb = gammaCorrectOutput(gl_FragColor.rgb);
	#if (FOG != NONE)
		gl_FragColor.rgb = mix(gammaCorrectOutput(fog_color) * dBlendModeFogFactor, gl_FragColor.rgb, getFogFactor());
	#endif
`;

/** Puts three's fog into the lit materials of `device`. Call before the first material compiles. */
export function installThreeFog(device: GraphicsDevice): void {
  const chunks = ShaderChunks.get(device, SHADERLANGUAGE_GLSL);
  chunks.set('fogPS', THREE_FOG_PS);
  chunks.set('endPS', THREE_END_PS);
}
