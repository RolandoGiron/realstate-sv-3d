const vertex='attribute vec2 p; varying vec2 screen; void main(){screen=p; gl_Position=vec4(p,0.,1.);}';
const fragment=`precision highp float;
varying vec2 screen;
uniform sampler2D pano;
uniform vec4 optics;
uniform mat3 rotation;
uniform vec2 angles;
void main() {
  vec3 d = rotation * normalize(vec3(screen*optics.xy+optics.zw,-1.));
  float cy=cos(angles.x), sy=sin(angles.x), cp=cos(angles.y), sp=sin(angles.y);
  d=vec3(d.x,cp*d.y-sp*d.z,sp*d.y+cp*d.z);
  d=vec3(cy*d.x-sy*d.z,d.y,sy*d.x+cy*d.z);
  vec2 uv=vec2(fract(.5+atan(d.x,-d.z)/6.28318530718),.5-asin(clamp(d.y,-1.,1.))/3.14159265359);
  gl_FragColor=texture2D(pano,uv);
}`;
export const identity=new Float32Array([1,0,0,0,1,0,0,0,1]);

export function programFor(gl) {
  const program = gl.createProgram();
  if (!program) throw new Error('WebGL no disponible');
  const shaders = [];
  try {
    for (const [tipo, fuente] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(tipo);
      if (!shader) throw new Error('Shader no disponible');
      shaders.push(shader);
      gl.shaderSource(shader, fuente);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Shader no disponible');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('WebGL no disponible');
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}
