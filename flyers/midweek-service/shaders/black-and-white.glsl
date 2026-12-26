// Black and white: the picture without its colour; see-through areas stay see-through.

/** @resolution */
uniform vec2 u_resolution;

/**
 * @label Content
 * @default pencil:object
 */
uniform sampler2D u_content;

/**
 * @label Contrast
 * @default 1
 * @range 0.5, 2
 */
uniform float u_contrast;

void main() {
  vec4 c = texture2D(u_content, gl_FragCoord.xy / u_resolution);
  float grey = dot(c.rgb / max(c.a, 0.001), vec3(0.299, 0.587, 0.114));
  grey = clamp((grey - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(vec3(grey), 1.0) * c.a;
}
