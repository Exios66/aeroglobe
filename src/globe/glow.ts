import { PostProcessStage, PostProcessStageComposite, PostProcessStageSampleMode } from 'cesium';

/**
 * Glow around bright things: city lights, the limb and aircraft. Cesium's own bloom keeps
 * everything above a hard threshold and shifts its colour; this one has a soft threshold on the
 * brightest channel, so a saturated colour glows in its own hue while land stays put, and it blurs
 * at half and quarter size, which costs far less.
 */

const BRIGHT = `
uniform sampler2D colorTexture;
uniform float threshold;
in vec2 v_textureCoordinates;
void main() {
  vec3 color = texture(colorTexture, v_textureCoordinates).rgb;
  float peak = max(color.r, max(color.g, color.b));
  float keep = smoothstep(threshold, threshold + 0.3, peak);
  out_FragColor = vec4(color * keep, 1.0);
}`;

const blurShader = (source: string, axis: 'x' | 'y') => `
uniform sampler2D ${source};
uniform float spread;
in vec2 v_textureCoordinates;
void main() {
  vec2 texel = spread / vec2(textureSize(${source}, 0));
  vec2 direction = ${axis === 'x' ? 'vec2(texel.x, 0.0)' : 'vec2(0.0, texel.y)'};
  vec3 sum = texture(${source}, v_textureCoordinates).rgb * 0.227027;
  sum += texture(${source}, v_textureCoordinates + direction * 1.384615).rgb * 0.316216;
  sum += texture(${source}, v_textureCoordinates - direction * 1.384615).rgb * 0.316216;
  sum += texture(${source}, v_textureCoordinates + direction * 3.230769).rgb * 0.070270;
  sum += texture(${source}, v_textureCoordinates - direction * 3.230769).rgb * 0.070270;
  out_FragColor = vec4(sum, 1.0);
}`;

const COMBINE = `
uniform sampler2D colorTexture;
uniform sampler2D tight;
uniform sampler2D wide;
uniform float strength;
in vec2 v_textureCoordinates;
void main() {
  vec4 color = texture(colorTexture, v_textureCoordinates);
  vec3 halo = (texture(tight, v_textureCoordinates).rgb * 0.55 + texture(wide, v_textureCoordinates).rgb * 0.75) * strength;
  out_FragColor = vec4(1.0 - (1.0 - color.rgb) * (1.0 - clamp(halo, 0.0, 1.0)), color.a);
}`;

export interface GlowOptions {
  /** Brightness, 0 to 1, below which nothing glows. */
  threshold: number;
  strength: number;
}

export function createGlowStage({ threshold, strength }: GlowOptions): PostProcessStageComposite {
  const sampleMode = PostProcessStageSampleMode.LINEAR;
  const tight = new PostProcessStageComposite({
    name: 'aeroglobe_glow_tight',
    stages: [
      new PostProcessStage({ name: 'aeroglobe_glow_bright', fragmentShader: BRIGHT, uniforms: { threshold }, textureScale: 0.5, sampleMode }),
      new PostProcessStage({ name: 'aeroglobe_glow_tight_x', fragmentShader: blurShader('colorTexture', 'x'), uniforms: { spread: 1 }, textureScale: 0.5, sampleMode }),
      new PostProcessStage({ name: 'aeroglobe_glow_tight_y', fragmentShader: blurShader('colorTexture', 'y'), uniforms: { spread: 1 }, textureScale: 0.5, sampleMode }),
    ],
  });
  const wideX = new PostProcessStage({
    name: 'aeroglobe_glow_wide_x',
    fragmentShader: blurShader('glow', 'x'),
    uniforms: { glow: tight.name, spread: 4 },
    textureScale: 0.25,
    sampleMode,
  });
  const wideY = new PostProcessStage({
    name: 'aeroglobe_glow_wide_y',
    fragmentShader: blurShader('glow', 'y'),
    uniforms: { glow: wideX.name, spread: 2 },
    textureScale: 0.25,
    sampleMode,
  });
  return new PostProcessStageComposite({
    name: 'aeroglobe_glow',
    inputPreviousStageTexture: false,
    stages: [
      tight,
      wideX,
      wideY,
      new PostProcessStage({
        name: 'aeroglobe_glow_combine',
        fragmentShader: COMBINE,
        uniforms: { tight: tight.name, wide: wideY.name, strength },
        sampleMode,
      }),
    ],
  });
}
