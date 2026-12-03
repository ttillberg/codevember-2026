// The room is built in the garden's own coordinates and never moves: a vertex is where it is.

in vec2 aProf;   // the frame: how far round its moulding (0 sight edge … 1 the wall), metres along its side
in vec3 aTan;    // the frame: the direction of its side

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec2 vProf;
out vec3 vTan;

void main() {
  vWorld = position;
  vNormal = normal;
  vUv = uv;
  vProf = aProf;
  vTan = aTan;
  gl_Position = projectionMatrix * (viewMatrix * vec4(position, 1.0));
}
