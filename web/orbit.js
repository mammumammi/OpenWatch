// A twisted tube of particles. Compute the surface on the GPU without
// uploading a new mesh every frame.
const vertex = `#version 300 es
uniform float time;
uniform vec2 resolution;
out vec3 tint;
const float tau = 6.2831853;

mat2 rotation(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, s, -s, c);
}

void main() {
  float u = float(gl_VertexID / 110) * tau / 240.0;
  float v = float(gl_VertexID % 110) * tau / 110.0;
  float flow = time * 0.72;
  float wave = 3.0 * u - flow;
  float radius = 1.0 + 0.13 * cos(wave);
  float width = 0.44 + 0.10 * sin(wave + 1.0);
  vec2 section = width * vec2(cos(v), 0.76 * sin(v));
  section = rotation(1.5 * u + flow * 0.6) * section;

  vec3 point = vec3((radius + section.x) * vec2(cos(u), sin(u)),
                    0.36 * sin(2.0 * u + 0.9 + 0.8 * sin(flow)) + section.y);
  point.yz = rotation(1.0 + 0.20 * sin(flow)) * point.yz;
  point.xy = rotation(-0.34 + 0.22 * sin(flow * 0.7)) * point.xy;
  float scale = min(resolution.x / 3.5, resolution.y / 3.3);
  gl_Position = vec4(2.0 * scale * vec2(point.x, -point.y) / resolution, -point.z * 0.5, 1.0);
  gl_PointSize = max(1.3, scale * (0.017 + 0.0035 * point.z));

  float band = smoothstep(-0.08, 0.48, cos(u - 2.04 - flow * 0.65));
  tint = mix(vec3(0.92, 0.93, 1.0), vec3(0.61, 0.43, 1.0), band);
  tint *= 0.91 + 0.10 * point.z;
}`;

const fragment = `#version 300 es
precision mediump float;
in vec3 tint;
out vec4 color;
void main() {
  float radius = length(gl_PointCoord - 0.5);
  if (radius > 0.5) discard;
  color = vec4(tint, 1.0 - smoothstep(0.32, 0.5, radius));
}`;

const orbit = document.querySelector(".orbit");
const canvas = orbit.querySelector("canvas");
const fallback = orbit.querySelector("img");
const toggle = document.getElementById("motion");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches;
let visible = false;
let elapsed = 0;
let lastFrame = 0;
let frame;
let draw;

function renderer() {
  const gl = canvas.getContext("webgl2", {alpha:true, antialias:false});
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const resolution = gl.getUniformLocation(program, "resolution");
  const time = gl.getUniformLocation(program, "time");

  return seconds => {
    const ratio = Math.min(2.5, Math.max(2, window.devicePixelRatio));
    const width = Math.round(orbit.clientWidth * ratio);
    const height = Math.round(orbit.clientHeight * ratio);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(resolution, width, height);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(time, seconds);
    gl.drawArrays(gl.POINTS, 0, 240 * 110);
    canvas.hidden = false;
    fallback.hidden = true;
  };
}

function animate(now) {
  if (lastFrame) elapsed += Math.min(64, now - lastFrame) / 1000;
  lastFrame = now;
  draw(elapsed);
  frame = requestAnimationFrame(animate);
}

function syncMotion() {
  cancelAnimationFrame(frame);
  lastFrame = 0;
  const play = visible && !document.hidden && !paused;
  orbit.classList.toggle("paused", !play);
  toggle.classList.toggle("paused", paused);
  toggle.title = paused ? "Play animation" : "Pause animation";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.hidden = !draw && reduced.matches;
  if (play && draw) frame = requestAnimationFrame(animate);
}

draw = renderer();
toggle.onclick = () => {
  paused = !paused;
  syncMotion();
};
reduced.onchange = () => {
  paused = reduced.matches;
  syncMotion();
};
document.addEventListener("visibilitychange", syncMotion);
canvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  draw = null;
  canvas.hidden = true;
  fallback.hidden = false;
  syncMotion();
});
canvas.addEventListener("webglcontextrestored", () => {
  draw = renderer();
  syncMotion();
});
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncMotion();
}).observe(orbit);
