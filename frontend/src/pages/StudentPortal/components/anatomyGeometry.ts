/** Sculpted organ meshes, studio camera math, and ray tests for the anatomy studio. */

export type Vec3 = [number, number, number];

export interface MeshSpec {
  kind: "sphere" | "ellipsoid" | "capsule";
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  color: string;
  layer: string;
}

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
}

export interface RayHit {
  distance: number;
  point: Vec3;
}

const CAPSULE_RADIUS = 0.5;
const CAPSULE_HALF = 0.5;

export function buildSphere(latBands = 36, lonBands = 48): MeshBuffers {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let lat = 0; lat <= latBands; lat += 1) {
    const theta = (lat * Math.PI) / latBands;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon += 1) {
      const phi = (lon * 2 * Math.PI) / lonBands;
      const x = Math.cos(phi) * sinT;
      const y = cosT;
      const z = Math.sin(phi) * sinT;
      positions.push(x, y, z);
      normals.push(x, y, z);
    }
  }
  for (let lat = 0; lat < latBands; lat += 1) {
    for (let lon = 0; lon < lonBands; lon += 1) {
      const first = lat * (lonBands + 1) + lon;
      const second = first + lonBands + 1;
      indices.push(first, second, first + 1, second, second + 1, first + 1);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

export function buildCapsule(cols = 36, hemiRows = 16): MeshBuffers {
  const rings: Array<{ y: number; rad: number; ny: number }> = [];
  for (let i = 0; i <= hemiRows; i += 1) {
    const theta = (i / hemiRows) * (Math.PI / 2);
    rings.push({
      y: CAPSULE_HALF + Math.cos(theta) * CAPSULE_RADIUS,
      rad: Math.sin(theta) * CAPSULE_RADIUS,
      ny: Math.cos(theta),
    });
  }
  rings.push({ y: -CAPSULE_HALF, rad: CAPSULE_RADIUS, ny: 0 });
  for (let i = 1; i <= hemiRows; i += 1) {
    const theta = (i / hemiRows) * (Math.PI / 2);
    rings.push({
      y: -CAPSULE_HALF - Math.sin(theta) * CAPSULE_RADIUS,
      rad: Math.cos(theta) * CAPSULE_RADIUS,
      ny: -Math.sin(theta),
    });
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  rings.forEach((ring) => {
    const horiz = Math.sqrt(Math.max(0, 1 - ring.ny * ring.ny));
    for (let i = 0; i <= cols; i += 1) {
      const phi = (i / cols) * Math.PI * 2;
      const cos = Math.cos(phi);
      const sin = Math.sin(phi);
      positions.push(cos * ring.rad, ring.y, sin * ring.rad);
      normals.push(cos * horiz, ring.ny, sin * horiz);
    }
  });
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let i = 0; i < cols; i += 1) {
      const a = ring * (cols + 1) + i;
      const b = a + cols + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

function identity(): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[row] * b[col * 4] +
        a[4 + row] * b[col * 4 + 1] +
        a[8 + row] * b[col * 4 + 2] +
        a[12 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function translation(v: Vec3): Float32Array {
  const m = identity();
  m[12] = v[0];
  m[13] = v[1];
  m[14] = v[2];
  return m;
}

function scaling(v: Vec3): Float32Array {
  const m = identity();
  m[0] = v[0];
  m[5] = v[1];
  m[10] = v[2];
  return m;
}

function rotateX(angle: number): Float32Array {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
}

function rotateY(angle: number): Float32Array {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[0] = c;
  m[2] = -s;
  m[8] = s;
  m[10] = c;
  return m;
}

function rotateZ(angle: number): Float32Array {
  const m = identity();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[0] = c;
  m[1] = s;
  m[4] = -s;
  m[5] = c;
  return m;
}

export function modelMatrix(mesh: MeshSpec): Float32Array {
  const rotation = multiply(
    rotateZ(mesh.rotation[2]),
    multiply(rotateY(mesh.rotation[1]), rotateX(mesh.rotation[0])),
  );
  return multiply(translation(mesh.position), multiply(rotation, scaling(mesh.scale)));
}

export function inverseModelMatrix(mesh: MeshSpec): Float32Array {
  const invScale = scaling([
    1 / (mesh.scale[0] || 1),
    1 / (mesh.scale[1] || 1),
    1 / (mesh.scale[2] || 1),
  ]);
  const invRotation = multiply(
    rotateX(-mesh.rotation[0]),
    multiply(rotateY(-mesh.rotation[1]), rotateZ(-mesh.rotation[2])),
  );
  const invTranslation = translation([-mesh.position[0], -mesh.position[1], -mesh.position[2]]);
  return multiply(invScale, multiply(invRotation, invTranslation));
}

export function normalMatrix(mesh: MeshSpec): Float32Array {
  const inv = inverseModelMatrix(mesh);
  const n = new Float32Array(9);
  n[0] = inv[0];
  n[1] = inv[4];
  n[2] = inv[8];
  n[3] = inv[1];
  n[4] = inv[5];
  n[5] = inv[9];
  n[6] = inv[2];
  n[7] = inv[6];
  n[8] = inv[10];
  return n;
}

export function perspective(fovY: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

export function lookAt(eye: Vec3, center: Vec3, up: Vec3): Float32Array {
  const f = normalize(sub(center, eye));
  const s = normalize(cross(f, up));
  const u = cross(s, f);
  const m = identity();
  m[0] = s[0];
  m[4] = s[1];
  m[8] = s[2];
  m[1] = u[0];
  m[5] = u[1];
  m[9] = u[2];
  m[2] = -f[0];
  m[6] = -f[1];
  m[10] = -f[2];
  m[12] = -dot(s, eye);
  m[13] = -dot(u, eye);
  m[14] = dot(f, eye);
  return m;
}

export function transformPoint(matrix: Float32Array, point: Vec3): Vec3 {
  const x = matrix[0] * point[0] + matrix[4] * point[1] + matrix[8] * point[2] + matrix[12];
  const y = matrix[1] * point[0] + matrix[5] * point[1] + matrix[9] * point[2] + matrix[13];
  const z = matrix[2] * point[0] + matrix[6] * point[1] + matrix[10] * point[2] + matrix[14];
  const w = matrix[3] * point[0] + matrix[7] * point[1] + matrix[11] * point[2] + matrix[15];
  return [x / (w || 1), y / (w || 1), z / (w || 1)];
}

function transformVector(matrix: Float32Array, point: Vec3): Vec3 {
  return [
    matrix[0] * point[0] + matrix[4] * point[1] + matrix[8] * point[2],
    matrix[1] * point[0] + matrix[5] * point[1] + matrix[9] * point[2],
    matrix[2] * point[0] + matrix[6] * point[1] + matrix[10] * point[2],
  ];
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

export function addScaled(origin: Vec3, dir: Vec3, t: number): Vec3 {
  return [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
}

function hitSphere(origin: Vec3, dir: Vec3, radius: number): number | null {
  const a = dot(dir, dir);
  const b = 2 * dot(origin, dir);
  const c = dot(origin, origin) - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0 || a === 0) return null;
  const root = Math.sqrt(disc);
  const t0 = (-b - root) / (2 * a);
  const t1 = (-b + root) / (2 * a);
  if (t0 > 0.001) return t0;
  if (t1 > 0.001) return t1;
  return null;
}

function nearest(candidates: Array<number | null>): number | null {
  const hits = candidates.filter((value): value is number => value !== null && value > 0.001);
  if (hits.length === 0) return null;
  return Math.min(...hits);
}

export function hitCapsuleLocal(origin: Vec3, dir: Vec3): number | null {
  const cylinderA = dir[0] * dir[0] + dir[2] * dir[2];
  let cylinder: number | null = null;
  if (cylinderA > 1e-8) {
    const b = 2 * (origin[0] * dir[0] + origin[2] * dir[2]);
    const c = origin[0] * origin[0] + origin[2] * origin[2] - CAPSULE_RADIUS * CAPSULE_RADIUS;
    const disc = b * b - 4 * cylinderA * c;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      const candidates = [(-b - root) / (2 * cylinderA), (-b + root) / (2 * cylinderA)];
      cylinder = nearest(
        candidates.map((t) => {
          const y = origin[1] + dir[1] * t;
          return y >= -CAPSULE_HALF && y <= CAPSULE_HALF ? t : null;
        }),
      );
    }
  }
  const top = hitSphere(sub(origin, [0, CAPSULE_HALF, 0]), dir, CAPSULE_RADIUS);
  const bottom = hitSphere(sub(origin, [0, -CAPSULE_HALF, 0]), dir, CAPSULE_RADIUS);
  return nearest([cylinder, top, bottom]);
}

export function hitMesh(mesh: MeshSpec, origin: Vec3, dir: Vec3): RayHit | null {
  const inv = inverseModelMatrix(mesh);
  const localOrigin = transformPoint(inv, origin);
  const localDir = transformVector(inv, dir);
  const localT = mesh.kind === "capsule" ? hitCapsuleLocal(localOrigin, localDir) : hitSphere(localOrigin, localDir, 1);
  if (localT === null) return null;
  const localPoint = addScaled(localOrigin, localDir, localT);
  const point = transformPoint(modelMatrix(mesh), localPoint);
  return { distance: Math.hypot(point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]), point };
}

export function hitLandmark(position: Vec3, origin: Vec3, dir: Vec3, radius = 0.16): number | null {
  return hitSphere(sub(origin, position), dir, radius);
}

export function cameraBasis(yaw: number, pitch: number, radius: number, target: Vec3 = [0, 0.05, 0]): {
  eye: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
} {
  const cosPitch = Math.cos(pitch);
  const eye: Vec3 = [
    target[0] + radius * Math.sin(yaw) * cosPitch,
    target[1] + radius * Math.sin(pitch),
    target[2] + radius * Math.cos(yaw) * cosPitch,
  ];
  const forward = normalize(sub(target, eye));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return { eye, forward, right, up };
}

export function rayFromCamera(
  ndcX: number,
  ndcY: number,
  yaw: number,
  pitch: number,
  radius: number,
  aspect: number,
  fovY = Math.PI / 5,
): { origin: Vec3; dir: Vec3 } {
  const basis = cameraBasis(yaw, pitch, radius);
  const halfHeight = Math.tan(fovY / 2);
  const halfWidth = halfHeight * aspect;
  const dir = normalize([
    basis.forward[0] + basis.right[0] * ndcX * halfWidth + basis.up[0] * ndcY * halfHeight,
    basis.forward[1] + basis.right[1] * ndcX * halfWidth + basis.up[1] * ndcY * halfHeight,
    basis.forward[2] + basis.right[2] * ndcX * halfWidth + basis.up[2] * ndcY * halfHeight,
  ]);
  return { origin: basis.eye, dir };
}

export function projectWorld(mvp: Float32Array, point: Vec3, width: number, height: number): { x: number; y: number; visible: boolean } {
  const x = mvp[0] * point[0] + mvp[4] * point[1] + mvp[8] * point[2] + mvp[12];
  const y = mvp[1] * point[0] + mvp[5] * point[1] + mvp[9] * point[2] + mvp[13];
  const z = mvp[2] * point[0] + mvp[6] * point[1] + mvp[10] * point[2] + mvp[14];
  const w = mvp[3] * point[0] + mvp[7] * point[1] + mvp[11] * point[2] + mvp[15];
  if (w <= 0.001) return { x: 0, y: 0, visible: false };
  const ndcX = x / w;
  const ndcY = y / w;
  const ndcZ = z / w;
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (-ndcY * 0.5 + 0.5) * height,
    visible: ndcZ > -1 && ndcZ < 1 && ndcX > -1.2 && ndcX < 1.2 && ndcY > -1.2 && ndcY < 1.2,
  };
}

export function hexToRgb(hex: string): Vec3 {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export const STUDIO_CAMERA = { yaw: 0.62, pitch: 0.2, radius: 5 };

export const CAMERA_PRESETS = [
  { id: "anterior", label: "Anterior", yaw: 0, pitch: 0.05 },
  { id: "posterior", label: "Posterior", yaw: Math.PI, pitch: 0.08 },
  { id: "left", label: "Left Lateral", yaw: Math.PI / 2, pitch: 0.04 },
  { id: "right", label: "Right Lateral", yaw: -Math.PI / 2, pitch: 0.04 },
  { id: "superior", label: "Superior", yaw: 0.15, pitch: 1.12 },
  { id: "reset", label: "Reset", yaw: STUDIO_CAMERA.yaw, pitch: STUDIO_CAMERA.pitch, radius: STUDIO_CAMERA.radius },
] as const;

export interface OrganPart {
  positions: Float32Array;
  normals: Float32Array;
  cavities: Float32Array;
  indices: Uint16Array;
  color: Vec3;
  role: "shell" | "internal";
}

export interface SculptedOrgan {
  parts: OrganPart[];
}

interface Draft {
  positions: number[];
  normals: number[];
  cavities: number[];
  indices: number[];
}

interface ProfileSample {
  p: Vec3;
  r: number;
  cavity?: number;
}

interface ShapedVertex {
  point: Vec3;
  normal: Vec3;
  cavity: number;
}

function vadd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vmul(v: Vec3, scale: number): Vec3 {
  return [v[0] * scale, v[1] * scale, v[2] * scale];
}

function draft(): Draft {
  return { positions: [], normals: [], cavities: [], indices: [] };
}

function pushVertex(target: Draft, point: Vec3, normal: Vec3, cavity: number) {
  const n = normalize(normal);
  target.positions.push(point[0], point[1], point[2]);
  target.normals.push(n[0], n[1], n[2]);
  target.cavities.push(cavity);
}

function frame(axis: Vec3): { side: Vec3; up: Vec3 } {
  const helper: Vec3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const side = normalize(cross(axis, helper));
  return { side, up: cross(side, axis) };
}

interface TubeCaps {
  start?: boolean;
  end?: boolean;
  roundness?: number;
}

interface TubeRing {
  center: Vec3;
  radius: number;
  side: Vec3;
  binormal: Vec3;
  normalScale: number;
  axial: Vec3;
  cavity: number;
}

function rotateOnto(from: Vec3, to: Vec3, vector: Vec3): Vec3 {
  const axis = cross(from, to);
  const cos = Math.max(-1, Math.min(1, dot(from, to)));
  const sin = Math.hypot(axis[0], axis[1], axis[2]);
  if (sin < 1e-6) {
    if (cos > 0) return vector;
    const pivot = frame(from).side;
    return sub(vmul(pivot, 2 * dot(pivot, vector)), vector);
  }
  const k = vmul(axis, 1 / sin);
  const crossed = cross(k, vector);
  return vadd(vector, vadd(vmul(crossed, sin), vmul(cross(k, crossed), 1 - cos)));
}

function pathFrames(samples: ProfileSample[]): Array<{ axis: Vec3; side: Vec3; up: Vec3 }> {
  const axes = samples.map((sample, index) => {
    const prev = samples[Math.max(0, index - 1)].p;
    const next = samples[Math.min(samples.length - 1, index + 1)].p;
    let axis = sub(next, prev);
    if (dot(axis, axis) < 1e-10) axis = [0, 1, 0];
    return normalize(axis);
  });
  const first = frame(axes[0]);
  const frames = [{ axis: axes[0], side: first.side, up: first.up }];
  for (let i = 1; i < samples.length; i += 1) {
    const carried = rotateOnto(axes[i - 1], axes[i], frames[i - 1].side);
    let side = normalize(sub(carried, vmul(axes[i], dot(carried, axes[i]))));
    if (dot(side, side) < 1e-6) {
      const fresh = frame(axes[i]);
      frames.push({ axis: axes[i], side: fresh.side, up: fresh.up });
      continue;
    }
    frames.push({ axis: axes[i], side, up: normalize(cross(side, axes[i])) });
  }
  return frames;
}

function catmullPoint(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const mix = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return [mix(p0[0], p1[0], p2[0], p3[0]), mix(p0[1], p1[1], p2[1], p3[1]), mix(p0[2], p1[2], p2[2], p3[2])];
}

function smoothPath(points: Vec3[], perSpan = 4): Vec3[] {
  if (points.length < 3) return points.map((point) => [...point] as Vec3);
  const out: Vec3[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let step = 0; step < perSpan; step += 1) out.push(catmullPoint(p0, p1, p2, p3, step / perSpan));
  }
  out.push(points[points.length - 1]);
  const spaced: Vec3[] = [];
  out.forEach((point) => {
    const prev = spaced[spaced.length - 1];
    if (!prev || Math.hypot(point[0] - prev[0], point[1] - prev[1], point[2] - prev[2]) > 0.0035) spaced.push(point);
  });
  return spaced.length > 1 ? spaced : out;
}

function addProfile(target: Draft, samples: ProfileSample[], cavity: number, sides = 18, caps: TubeCaps = {}) {
  if (samples.length < 2) return;
  const bands = Math.max(sides, 16);
  const roundness = caps.roundness ?? 0.24;
  const frames = pathFrames(samples);
  const rings: TubeRing[] = [];
  const pushBody = (index: number) => {
    const sample = samples[index];
    const basis = frames[index];
    rings.push({
      center: sample.p,
      radius: Math.max(sample.r, 0.0015),
      side: basis.side,
      binormal: basis.up,
      normalScale: 1,
      axial: [0, 0, 0],
      cavity: sample.cavity ?? cavity,
    });
  };
  const makeCap = (index: number, outward: Vec3): TubeRing[] => {
    const sample = samples[index];
    const basis = frames[index];
    const radius = Math.max(sample.r, 0.0015);
    const reach = radius * roundness;
    const built: TubeRing[] = [];
    for (let step = 1; step <= 5; step += 1) {
      const theta = (step / 5) * (Math.PI / 2);
      built.push({
        center: vadd(sample.p, vmul(outward, Math.sin(theta) * reach)),
        radius: Math.max(0.0012, Math.cos(theta) * radius),
        side: basis.side,
        binormal: basis.up,
        normalScale: Math.cos(theta),
        axial: vmul(outward, Math.sin(theta)),
        cavity: sample.cavity ?? cavity,
      });
    }
    return built;
  };
  if (caps.start !== false && samples[0].r > 0.012) {
    rings.push(...makeCap(0, normalize(sub(samples[0].p, samples[1].p))).reverse());
  }
  samples.forEach((_, index) => pushBody(index));
  if (caps.end !== false && samples[samples.length - 1].r > 0.012) {
    rings.push(...makeCap(samples.length - 1, normalize(sub(samples[samples.length - 1].p, samples[samples.length - 2].p))));
  }
  const base = target.positions.length / 3;
  const stride = bands + 1;
  rings.forEach((ring) => {
    for (let i = 0; i <= bands; i += 1) {
      const phi = (i / bands) * Math.PI * 2;
      const radial = vadd(vmul(ring.side, Math.cos(phi)), vmul(ring.binormal, Math.sin(phi)));
      const normal = normalize(vadd(vmul(radial, ring.normalScale), ring.axial));
      pushVertex(target, vadd(ring.center, vmul(radial, ring.radius)), normal, ring.cavity);
    }
  });
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let i = 0; i < bands; i += 1) {
      const a = base + ring * stride + i;
      const b = a + stride;
      target.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

function tube(target: Draft, points: Vec3[], radius: number, cavity = 0.16, sides = 16) {
  const path = smoothPath(points, 4);
  addProfile(
    target,
    path.map((point) => ({ p: point, r: radius })),
    cavity,
    Math.max(sides, 16),
    { start: false, end: radius > 0.02, roundness: 0.62 },
  );
}

function tubeTaper(
  target: Draft,
  points: Vec3[],
  startRadius: number,
  endRadius: number,
  cavity = 0.16,
  flare = 0,
  capEnd = true,
) {
  const path = smoothPath(points, 5);
  const samples = path.map((point, index) => {
    const t = path.length === 1 ? 0 : index / (path.length - 1);
    const eased = t * t * (3 - 2 * t);
    let radius = startRadius + (endRadius - startRadius) * eased;
    if (flare > 0 && t < 0.16) radius += flare * (1 - t / 0.16);
    return { p: point, r: Math.max(0.004, radius) };
  });
  addProfile(target, samples, cavity, 16, { start: false, end: capEnd && endRadius > 0.018, roundness: 0.7 });
}

function addSurface(target: Draft, shape: (unit: Vec3) => ShapedVertex, lat = 32, lon = 40) {
  const yBands = Math.max(lat, 24);
  const xBands = Math.max(lon, 32);
  const grid: ShapedVertex[][] = [];
  for (let y = 0; y <= yBands; y += 1) {
    const theta = (y * Math.PI) / yBands;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const row: ShapedVertex[] = [];
    for (let x = 0; x <= xBands; x += 1) {
      const phi = (x * 2 * Math.PI) / xBands;
      row.push(shape([Math.cos(phi) * sinT, cosT, Math.sin(phi) * sinT]));
    }
    grid.push(row);
  }
  const base = target.positions.length / 3;
  for (let y = 0; y <= yBands; y += 1) {
    for (let x = 0; x <= xBands; x += 1) {
      const current = grid[y][x];
      const north = grid[Math.max(0, y - 1)][x].point;
      const south = grid[Math.min(yBands, y + 1)][x].point;
      const west = grid[y][Math.max(0, x - 1)].point;
      const east = grid[y][Math.min(xBands, x + 1)].point;
      const dLat = sub(south, north);
      const dLon = sub(east, west);
      let normal = current.normal;
      if (dot(dLat, dLat) > 1e-8 && dot(dLon, dLon) > 1e-8) {
        const derived = normalize(cross(dLon, dLat));
        normal = dot(derived, current.normal) < 0 ? vmul(derived, -1) : derived;
      }
      pushVertex(target, current.point, normal, current.cavity);
    }
  }
  const stride = xBands + 1;
  for (let y = 0; y < yBands; y += 1) {
    for (let x = 0; x < xBands; x += 1) {
      const a = base + y * stride + x;
      const b = a + stride;
      target.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

function addEllipsoid(target: Draft, center: Vec3, radii: Vec3, cavity: number, lat = 28, lon = 36) {
  addSurface(target, (unit) => ({
    point: [center[0] + unit[0] * radii[0], center[1] + unit[1] * radii[1], center[2] + unit[2] * radii[2]],
    normal: normalize([unit[0] / (radii[0] || 1), unit[1] / (radii[1] || 1), unit[2] / (radii[2] || 1)]),
    cavity,
  }), Math.max(lat, 24), Math.max(lon, 32));
}

function addTorus(target: Draft, center: Vec3, axis: Vec3, major: number, minor: number, cavity: number, majorSteps = 40, minorSteps = 16) {
  const majorCount = Math.max(majorSteps, 32);
  const minorCount = Math.max(minorSteps, 12);
  const nAxis = normalize(axis);
  const { side, up } = frame(nAxis);
  const base = target.positions.length / 3;
  for (let i = 0; i <= majorCount; i += 1) {
    const angle = (i / majorCount) * Math.PI * 2;
    const radial = vadd(vmul(side, Math.cos(angle)), vmul(up, Math.sin(angle)));
    const ringCenter = vadd(center, vmul(radial, major));
    for (let j = 0; j <= minorCount; j += 1) {
      const minorAngle = (j / minorCount) * Math.PI * 2;
      const normal = normalize(vadd(vmul(radial, Math.cos(minorAngle)), vmul(nAxis, Math.sin(minorAngle))));
      pushVertex(target, vadd(ringCenter, vmul(normal, minor)), normal, cavity);
    }
  }
  const stride = minorCount + 1;
  for (let i = 0; i < majorCount; i += 1) {
    for (let j = 0; j < minorCount; j += 1) {
      const a = base + i * stride + j;
      const b = a + stride;
      target.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

function ringedTube(target: Draft, from: Vec3, to: Vec3, radius: number, rings: number) {
  const samples: ProfileSample[] = [];
  const count = rings * 6;
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const ring = Math.sin(t * rings * Math.PI * 2);
    samples.push({
      p: [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t],
      r: radius * (0.96 + 0.04 * Math.sin(Math.PI * t)) * (1 + 0.045 * ring),
      cavity: ring > 0.15 ? 0.08 : 0.58,
    });
  }
  addProfile(target, samples, 0.18, 18, { start: true, end: false, roundness: 0.48 });
}

function smoothNormals(target: Draft) {
  const count = target.positions.length / 3;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < count; i += 1) {
    const key = [
      Math.round(target.positions[i * 3] * 450),
      Math.round(target.positions[i * 3 + 1] * 450),
      Math.round(target.positions[i * 3 + 2] * 450),
    ].join(":");
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  }
  groups.forEach((indices) => {
    if (indices.length < 2) return;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    indices.forEach((index) => {
      nx += target.normals[index * 3];
      ny += target.normals[index * 3 + 1];
      nz += target.normals[index * 3 + 2];
    });
    const normal = normalize([nx, ny, nz]);
    indices.forEach((index) => {
      target.normals[index * 3] = normal[0];
      target.normals[index * 3 + 1] = normal[1];
      target.normals[index * 3 + 2] = normal[2];
    });
  });
}

function finish(target: Draft, color: string, role: OrganPart["role"]): OrganPart | null {
  if (target.indices.length === 0 || target.positions.length === 0) return null;
  smoothNormals(target);
  return {
    positions: new Float32Array(target.positions),
    normals: new Float32Array(target.normals),
    cavities: new Float32Array(target.cavities),
    indices: new Uint16Array(target.indices),
    color: hexToRgb(color),
    role,
  };
}

function pack(...items: Array<OrganPart | null>): OrganPart[] {
  return items.filter((item): item is OrganPart => item !== null);
}

function sculptLeftVentricle(): OrganPart[] {
  const wall = draft();
  addProfile(wall, [
    { p: [0.2, 0.5, 0.04], r: 0.15 },
    { p: [0.22, 0.46, 0.08], r: 0.18 },
    { p: [0.26, 0.22, 0.12], r: 0.3 },
    { p: [0.24, -0.02, 0.12], r: 0.28 },
    { p: [0.22, -0.28, 0.09], r: 0.2 },
    { p: [0.22, -0.52, 0.07], r: 0.11 },
    { p: [0.22, -0.66, 0.06], r: 0.055 },
    { p: [0.22, -0.72, 0.06], r: 0.028 },
  ], 0.14, 20, { start: true, end: true, roundness: 0.35 });
  tubeTaper(wall, [[0.18, 0.36, 0.08], [0.13, 0.32, 0.04], [0.08, 0.28, 0.0]], 0.078, 0.066, 0.12, 0.012, false);
  const atrium = draft();
  addEllipsoid(atrium, [0.22, 0.4, 0.0], [0.16, 0.12, 0.13], 0.12, 26, 32);
  tubeTaper(atrium, [[0.28, 0.46, -0.02], [0.24, 0.4, 0.02], [0.22, 0.34, 0.06]], 0.05, 0.034, 0.2, 0.008);
  const groove = draft();
  tubeTaper(groove, [[0.02, 0.4, 0.2], [0.08, 0.08, 0.24], [0.14, -0.28, 0.16], [0.2, -0.62, 0.08]], 0.03, 0.016, 0.9, 0);
  const coronary = draft();
  tubeTaper(coronary, [[0.04, 0.38, 0.24], [0.1, 0.04, 0.27], [0.16, -0.32, 0.16]], 0.018, 0.01, 0.2, 0.004);
  const mitral = draft();
  addTorus(mitral, [0.22, 0.46, 0.08], [0, 1, 0], 0.09, 0.018, 0.08);
  return pack(finish(wall, "#b42318", "shell"), finish(atrium, "#fb7185", "shell"), finish(groove, "#881337", "shell"), finish(coronary, "#fecdd3", "shell"), finish(mitral, "#f8fafc", "internal"));
}

function sculptRightVentricle(): OrganPart[] {
  const wall = draft();
  addProfile(wall, [
    { p: [-0.28, 0.46, 0.22], r: 0.15 },
    { p: [-0.2, 0.28, 0.34], r: 0.22 },
    { p: [-0.08, 0.08, 0.4], r: 0.26 },
    { p: [0.02, -0.16, 0.32], r: 0.2 },
    { p: [0.12, -0.42, 0.18], r: 0.1 },
    { p: [0.16, -0.6, 0.1], r: 0.045 },
  ], 0.16, 20, { start: true, end: true, roundness: 0.32 });
  tubeTaper(wall, [[-0.12, 0.18, 0.36], [-0.12, 0.32, 0.52], [-0.06, 0.3, 0.44], [-0.02, 0.28, 0.38]], 0.072, 0.058, 0.18, 0.01, false);
  const atrium = draft();
  addEllipsoid(atrium, [-0.3, 0.34, 0.16], [0.14, 0.15, 0.12], 0.14, 26, 32);
  tubeTaper(atrium, [[-0.36, 0.36, 0.12], [-0.32, 0.3, 0.18], [-0.24, 0.24, 0.26]], 0.042, 0.026, 0.22, 0.006);
  const veins = draft();
  tubeTaper(veins, [[-0.32, 0.62, 0.08], [-0.32, 0.5, 0.1], [-0.3, 0.4, 0.14]], 0.04, 0.046, 0.12, 0.008);
  tubeTaper(veins, [[-0.28, 0.08, 0.06], [-0.3, 0.2, 0.1], [-0.3, 0.32, 0.14]], 0.034, 0.042, 0.12, 0.006);
  const valve = draft();
  addTorus(valve, [-0.28, 0.46, 0.22], [0, 1, 0.15], 0.08, 0.016, 0.1);
  return pack(finish(wall, "#9f1239", "shell"), finish(atrium, "#e11d48", "shell"), finish(veins, "#1d4ed8", "shell"), finish(valve, "#f8fafc", "internal"));
}

function sculptAorta(): OrganPart[] {
  const wall = draft();
  addProfile(wall, [
    { p: [0.08, 0.28, 0.0], r: 0.072 },
    { p: [0.05, 0.4, -0.01], r: 0.08 },
    { p: [0.02, 0.48, -0.02], r: 0.07 },
    { p: [0.1, 0.7, -0.06], r: 0.074 },
    { p: [0.18, 0.94, -0.12], r: 0.072 },
    { p: [0.12, 1.1, -0.2], r: 0.066 },
    { p: [-0.06, 1.12, -0.3], r: 0.06 },
    { p: [-0.22, 0.96, -0.36], r: 0.056 },
    { p: [-0.3, 0.62, -0.4], r: 0.05 },
    { p: [-0.32, 0.22, -0.4], r: 0.044 },
  ], 0.12, 18, { start: false, end: true, roundness: 0.55 });
  tubeTaper(wall, [[0.14, 1.02, -0.14], [0.3, 1.03, -0.08], [0.48, 1.02, -0.02]], 0.042, 0.024, 0.14, 0.01);
  tubeTaper(wall, [[0.06, 1.08, -0.2], [0.0, 1.24, -0.16], [-0.02, 1.4, -0.1]], 0.034, 0.02, 0.14, 0.008);
  tubeTaper(wall, [[-0.08, 1.08, -0.28], [-0.26, 1.14, -0.2], [-0.44, 1.16, -0.12]], 0.032, 0.018, 0.14, 0.008);
  tubeTaper(wall, [[0.02, 0.48, -0.02], [-0.01, 0.54, 0.1], [-0.02, 0.62, 0.28]], 0.02, 0.012, 0.28, 0.006);
  return pack(finish(wall, "#e11d48", "shell"));
}

function sculptPulmonary(): OrganPart[] {
  const wall = draft();
  addProfile(wall, [
    { p: [-0.02, 0.28, 0.38], r: 0.062 },
    { p: [-0.02, 0.42, 0.42], r: 0.074 },
    { p: [-0.02, 0.68, 0.46], r: 0.068 },
    { p: [-0.02, 0.86, 0.47], r: 0.06 },
    { p: [-0.02, 0.98, 0.46], r: 0.052 },
  ], 0.12, 18, { start: false, end: false, roundness: 0.4 });
  tubeTaper(wall, [[-0.02, 0.98, 0.46], [0.16, 0.94, 0.4], [0.36, 0.88, 0.34], [0.52, 0.82, 0.28]], 0.04, 0.02, 0.14, 0.01);
  tubeTaper(wall, [[-0.02, 0.98, 0.46], [-0.18, 0.98, 0.4], [-0.36, 0.96, 0.32], [-0.52, 0.94, 0.24]], 0.038, 0.018, 0.14, 0.01);
  const valve = draft();
  addTorus(valve, [-0.02, 0.28, 0.38], [0, 1, 0.2], 0.055, 0.014, 0.08);
  return pack(finish(wall, "#1d4ed8", "shell"), finish(valve, "#f8fafc", "internal"));
}

function addHemisphere(target: Draft, sign: number) {
  addSurface(target, (unit) => {
    let x = unit[0];
    let y = unit[1];
    let z = unit[2];
    const lateral = x * sign;
    if (lateral < 0.1) {
      const tuck = (0.1 - lateral) / 1.1;
      x = sign * (0.035 + Math.max(lateral, 0) * 0.55);
      y *= 1 - tuck * 0.04;
    }
    if (z > 0.05) z *= 1.06;
    if (z < -0.05) {
      z *= 0.9;
      y *= 0.96;
    }
    if (y < 0.02 && lateral > 0.18) {
      y -= 0.14 * (lateral - 0.12);
      z += 0.04 * lateral;
    }
    const sylvian = Math.exp(-((y + 0.18) ** 2) * 10 - ((z - 0.32) ** 2) * 7) * Math.max(lateral, 0);
    y -= sylvian * 0.07;
    const point: Vec3 = [x * 0.8, 0.46 + y * 0.46, 0.04 + z * 0.5];
    let cavity = 0.08;
    if (Math.abs(x) < 0.07 && y > 0.15) cavity = 0.78;
    if (sylvian > 0.2) cavity = Math.max(cavity, 0.7);
    return {
      point,
      normal: normalize([x / 0.8, y / 0.46, z / 0.5]),
      cavity,
    };
  }, 32, 42);
}

function sculptCerebrum(): OrganPart[] {
  const cortex = draft();
  addHemisphere(cortex, 1);
  addHemisphere(cortex, -1);
  const vessels = draft();
  addTorus(vessels, [0, 0.1, 0.2], [0, 1, 0], 0.14, 0.015, 0.1);
  tubeTaper(vessels, [[0, 0.1, 0.31], [0, 0.18, 0.38], [0, 0.24, 0.42]], 0.016, 0.01, 0.1, 0.003);
  tubeTaper(vessels, [[0.15, 0.1, 0.2], [0.32, 0.14, 0.24], [0.5, 0.18, 0.28]], 0.015, 0.009, 0.1, 0.003);
  tubeTaper(vessels, [[-0.15, 0.1, 0.2], [-0.32, 0.14, 0.24], [-0.5, 0.18, 0.28]], 0.015, 0.009, 0.1, 0.003);
  tubeTaper(vessels, [[0, 0.1, 0.1], [0, 0.04, 0.04], [0, -0.02, 0.0]], 0.016, 0.011, 0.1, 0.002);
  const tracts = draft();
  tubeTaper(tracts, [[0.18, 0.58, 0.1], [0.1, 0.28, 0.02], [0.04, 0.08, -0.02]], 0.034, 0.02, 0.08, 0);
  tubeTaper(tracts, [[-0.18, 0.58, 0.1], [-0.1, 0.28, 0.02], [-0.04, 0.08, -0.02]], 0.034, 0.02, 0.08, 0);
  return pack(finish(cortex, "#e7c4a8", "shell"), finish(vessels, "#dc2626", "shell"), finish(tracts, "#ddd6fe", "internal"));
}

function sculptCerebellum(): OrganPart[] {
  const folia = draft();
  addSurface(folia, (unit) => {
    const x = unit[0];
    const y = unit[1];
    const z = unit[2];
    const lateral = Math.abs(x);
    const vermis = Math.exp(-x * x * 16);
    const point: Vec3 = [
      x * (0.58 - lateral * 0.03),
      -0.06 + y * 0.24 - lateral * 0.08,
      -0.26 + z * 0.2 - vermis * 0.1 - lateral * 0.03,
    ];
    const groove = 0.5 + 0.5 * Math.sin((y * 0.7 + z * 0.25) * 18);
    return {
      point,
      normal: normalize([x / 0.48, (y - lateral * 0.2) / 0.2, z / 0.18]),
      cavity: 0.1 + groove * 0.55 + vermis * 0.08,
    };
  }, 30, 40);
  return pack(finish(folia, "#d4a574", "shell"));
}

function sculptMidbrain(): OrganPart[] {
  const stem = draft();
  addEllipsoid(stem, [0, 0.04, -0.08], [0.15, 0.11, 0.14], 0.16, 26, 32);
  tubeTaper(stem, [[0.05, 0.02, -0.02], [0.12, -0.02, 0.02], [0.22, -0.08, 0.08]], 0.045, 0.028, 0.2, 0.006);
  tubeTaper(stem, [[-0.05, 0.02, -0.02], [-0.1, -0.02, 0.02], [-0.18, -0.08, 0.06]], 0.04, 0.024, 0.2, 0.005);
  const tract = draft();
  tubeTaper(tract, [[0, 0.14, -0.02], [0, 0.04, -0.06], [0, -0.08, -0.04]], 0.032, 0.02, 0.1, 0);
  addEllipsoid(tract, [0, 0.02, 0.0], [0.028, 0.028, 0.05], 0.05, 16, 20);
  return pack(finish(stem, "#b08968", "shell"), finish(tract, "#c4b5fd", "internal"));
}

function sculptMedulla(): OrganPart[] {
  const stem = draft();
  addProfile(stem, [
    { p: [0, -0.18, 0.02], r: 0.13 },
    { p: [0, -0.3, 0.0], r: 0.15 },
    { p: [0, -0.46, -0.02], r: 0.11 },
    { p: [0, -0.6, -0.03], r: 0.08 },
    { p: [0, -0.74, -0.04], r: 0.048 },
  ], 0.14, 20, { start: true, end: true, roundness: 0.4 });
  addEllipsoid(stem, [0.2, -0.48, 0.01], [0.055, 0.07, 0.045], 0.22, 18, 22);
  addEllipsoid(stem, [-0.16, -0.48, 0.0], [0.048, 0.062, 0.04], 0.22, 18, 22);
  addEllipsoid(stem, [0.12, -0.62, 0.07], [0.04, 0.07, 0.035], 0.16, 16, 20);
  const tract = draft();
  tubeTaper(tract, [[0, -0.16, 0.0], [0, -0.42, -0.02], [0, -0.7, -0.03]], 0.03, 0.016, 0.08, 0);
  return pack(finish(stem, "#a16207", "shell"), finish(tract, "#c4b5fd", "internal"));
}

function sculptTrachea(): OrganPart[] {
  const wall = draft();
  ringedTube(wall, [0, 1.22, 0], [0, 0.4, 0.02], 0.092, 11);
  return pack(finish(wall, "#fdba74", "shell"));
}

function sculptBronchi(): OrganPart[] {
  const wall = draft();
  tubeTaper(wall, [[0, 0.4, 0.02], [0.16, 0.26, 0.05], [0.32, 0.16, 0.07], [0.48, 0.08, 0.08]], 0.058, 0.032, 0.18, 0.008);
  tubeTaper(wall, [[0, 0.4, 0.02], [-0.16, 0.3, 0.04], [-0.3, 0.22, 0.04], [-0.42, 0.16, 0.04]], 0.05, 0.028, 0.18, 0.008);
  tubeTaper(wall, [[0.22, 0.2, 0.06], [0.26, 0.04, 0.07], [0.28, -0.08, 0.08]], 0.026, 0.016, 0.16, 0.004);
  tubeTaper(wall, [[0.36, 0.12, 0.08], [0.5, 0.18, 0.1], [0.58, 0.06, 0.12]], 0.022, 0.012, 0.16, 0.003);
  tubeTaper(wall, [[0.34, 0.1, 0.06], [0.46, -0.04, 0.04], [0.52, -0.2, 0.02]], 0.024, 0.012, 0.16, 0.003);
  tubeTaper(wall, [[-0.2, 0.26, 0.04], [-0.28, 0.02, 0.05], [-0.3, -0.16, 0.06]], 0.024, 0.014, 0.16, 0.004);
  tubeTaper(wall, [[-0.32, 0.18, 0.04], [-0.46, 0.08, 0.05], [-0.52, -0.06, 0.02]], 0.02, 0.011, 0.16, 0.003);
  return pack(finish(wall, "#fb923c", "shell"));
}

function addLungBody(target: Draft, side: 1 | -1) {
  const center: Vec3 = side > 0 ? [0.62, -0.16, 0.02] : [-0.62, -0.16, 0.02];
  const radii: Vec3 = side > 0 ? [0.34, 0.74, 0.28] : [0.32, 0.68, 0.27];
  addSurface(target, (unit) => {
    let x = unit[0];
    let y = unit[1];
    let z = unit[2];
    const apex = Math.max(y, 0);
    x *= 1 - apex * apex * 0.34;
    z *= 1 - apex * apex * 0.2;
    if (y < -0.15) x *= 1.05;
    if (side < 0 && x > 0.2 && z > -0.05 && y > -0.35 && y < 0.4) {
      const notch = (x - 0.2) * Math.max(z, 0) * (1 - Math.min(1, Math.abs(y - 0.08) * 1.6));
      x -= notch * 0.85;
      z -= notch * 0.25;
    }
    let cavity = 0.08;
    if (side > 0) {
      cavity = Math.max(cavity, Math.exp(-((y - 0.18) ** 2) * 90) * 0.82, Math.exp(-((y + 0.22) ** 2) * 70) * 0.78);
    } else {
      cavity = Math.max(cavity, Math.exp(-((y + 0.02) ** 2) * 80) * 0.8);
    }
    return {
      point: [center[0] + x * radii[0], center[1] + y * radii[1], center[2] + z * radii[2]],
      normal: normalize([x / radii[0], y / radii[1], z / radii[2]]),
      cavity,
    };
  }, 34, 42);
}

function sculptRightLung(): OrganPart[] {
  const lobes = draft();
  addLungBody(lobes, 1);
  tubeTaper(lobes, [[0.36, -0.08, 0.06], [0.3, -0.08, 0.07], [0.28, -0.08, 0.08]], 0.028, 0.04, 0.28, 0.006);
  return pack(finish(lobes, "#fb7185", "shell"));
}

function sculptLeftLung(): OrganPart[] {
  const lobes = draft();
  addLungBody(lobes, -1);
  tubeTaper(lobes, [[-0.38, -0.12, 0.05], [-0.32, -0.15, 0.055], [-0.3, -0.16, 0.06]], 0.024, 0.036, 0.26, 0.005);
  return pack(finish(lobes, "#f43f5e", "shell"));
}

interface VertebraSpec {
  y: number;
  r: number;
  h: number;
  spinous: number;
}

function addColumn(bone: Draft, discs: Draft, specs: VertebraSpec[], atlasRing: boolean) {
  specs.forEach((spec, index) => {
    if (atlasRing && index === 0) addTorus(bone, [0, spec.y, 0], [0, 1, 0], spec.r * 1.05, spec.r * 0.32, 0.12);
    else {
      addProfile(bone, [
        { p: [0, spec.y + spec.h * 0.46, 0.02], r: spec.r * 0.9 },
        { p: [0, spec.y + spec.h * 0.18, 0.012], r: spec.r },
        { p: [0, spec.y, 0.008], r: spec.r * 0.9 },
        { p: [0, spec.y - spec.h * 0.18, 0.012], r: spec.r },
        { p: [0, spec.y - spec.h * 0.46, 0.02], r: spec.r * 0.88 },
      ], 0.1, 18, { start: true, end: true, roundness: 0.16 });
    }
    if (atlasRing && index === 1) {
      tubeTaper(bone, [[0, spec.y + spec.h * 0.15, 0.02], [0, spec.y + spec.h * 0.7, 0.02]], spec.r * 0.28, spec.r * 0.16, 0.12, 0);
    }
    tubeTaper(
      bone,
      [[0, spec.y, -spec.r * 0.72], [0, spec.y - spec.h * 0.08, -spec.r * 1.1], [0, spec.y - spec.h * 0.16, -spec.spinous]],
      spec.r * 0.22,
      spec.r * 0.07,
      0.16,
      0.004,
    );
    ([-1, 1] as const).forEach((sign) => {
      tubeTaper(
        bone,
        [[sign * spec.r * 0.82, spec.y, 0.01], [sign * spec.r * 1.15, spec.y, 0.02], [sign * spec.r * 1.48, spec.y + spec.h * 0.05, 0.03]],
        spec.r * 0.16,
        spec.r * 0.06,
        0.14,
        0.003,
      );
    });
    if (index === specs.length - 1) return;
    const next = specs[index + 1];
    const mid = (spec.y + next.y) / 2;
    const half = Math.abs(spec.y - next.y) * 0.18;
    const radius = (spec.r + next.r) * 0.5;
    addProfile(discs, [
      { p: [0, mid + half, 0.016], r: radius * 0.96 },
      { p: [0, mid, 0.012], r: radius },
      { p: [0, mid - half, 0.016], r: radius * 0.96 },
    ], 0.4, 18, { start: true, end: true, roundness: 0.12 });
  });
}

function addRibPair(target: Draft, y: number, reach: number, drop: number, toSternum: boolean) {
  const end = toSternum ? 1 : 0.7;
  ([-1, 1] as const).forEach((sign) => {
    const points: Vec3[] = [];
    const steps = 8;
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * end;
      points.push([
        sign * (0.1 + Math.sin(t * Math.PI) * reach),
        y - drop * t * t,
        -0.06 + t * 0.5,
      ]);
    }
    tubeTaper(target, points, 0.03, toSternum ? 0.014 : 0.016, 0.14, 0.004);
  });
}

function sculptCervical(): OrganPart[] {
  const bone = draft();
  const discs = draft();
  const specs: VertebraSpec[] = [1.15, 0.98, 0.81, 0.64, 0.47, 0.3, 0.13].map((y, index) => ({
    y,
    r: 0.055 + index * 0.01,
    h: 0.07,
    spinous: 0.1 + index * 0.018,
  }));
  addColumn(bone, discs, specs, true);
  addRibPair(bone, 0.64, 0.4, 0.06, true);
  addRibPair(bone, 0.47, 0.56, 0.08, true);
  addRibPair(bone, 0.3, 0.64, 0.1, true);
  addRibPair(bone, 0.13, 0.58, 0.12, true);
  tubeTaper(bone, [[0, 0.66, 0.36], [0, 0.28, 0.38], [0, 0.02, 0.34]], 0.034, 0.024, 0.1, 0.004);
  ([-1, 1] as const).forEach((sign) => {
    tubeTaper(bone, [[sign * 0.08, 0.42, 0.22], [sign * 0.28, 0.32, 0.18], [sign * 0.52, 0.22, 0.14]], 0.028, 0.016, 0.12, 0.004);
  });
  return pack(finish(bone, "#f5f5f4", "shell"), finish(discs, "#94a3b8", "shell"));
}

function sculptLumbar(): OrganPart[] {
  const bone = draft();
  const discs = draft();
  const specs: VertebraSpec[] = [0.08, -0.18, -0.44, -0.7, -0.98].map((y, index) => ({
    y,
    r: 0.11 + index * 0.012,
    h: 0.1,
    spinous: 0.16 + index * 0.01,
  }));
  addColumn(bone, discs, specs, false);
  addRibPair(bone, 0.08, 0.48, 0.14, true);
  addRibPair(bone, -0.18, 0.34, 0.1, false);
  return pack(finish(bone, "#e7e5e4", "shell"), finish(discs, "#64748b", "shell"));
}

function sculptShoulder(): OrganPart[] {
  const bone = draft();
  addEllipsoid(bone, [0.28, 0.16, -0.1], [0.22, 0.28, 0.045], 0.14, 28, 32);
  tubeTaper(bone, [[0.22, 0.32, -0.08], [0.4, 0.26, -0.02], [0.5, 0.2, 0.02]], 0.03, 0.016, 0.14, 0.004);
  addEllipsoid(bone, [0.635, 0.18, 0.256], [0.15, 0.15, 0.15], 0.1, 28, 36);
  addTorus(bone, [0.5, 0.18, 0.06], [0.55, 0, 0.84], 0.07, 0.016, 0.12);
  tubeTaper(bone, [[0.5, 0.18, 0.08], [0.56, 0.16, 0.16], [0.62, 0.17, 0.22]], 0.055, 0.07, 0.12, 0.008);
  tubeTaper(bone, [[0.635, 0.04, 0.24], [0.66, -0.12, 0.18], [0.68, -0.32, 0.14]], 0.055, 0.036, 0.12, 0.006);
  const cartilage = draft();
  addEllipsoid(cartilage, [0.46, 0.18, 0.0], [0.045, 0.07, 0.07], 0.08, 20, 24);
  return pack(finish(bone, "#e7e5e4", "shell"), finish(cartilage, "#93c5fd", "shell"));
}

function sculptHip(): OrganPart[] {
  const bone = draft();
  addEllipsoid(bone, [-0.16, -0.76, 0.0], [0.22, 0.16, 0.12], 0.14, 28, 32);
  addEllipsoid(bone, [0.16, -0.76, 0.0], [0.22, 0.16, 0.12], 0.14, 28, 32);
  addProfile(bone, [
    { p: [-0.28, -0.7, -0.02], r: 0.07 },
    { p: [-0.12, -0.66, -0.06], r: 0.09 },
    { p: [0, -0.64, -0.08], r: 0.08 },
    { p: [0.12, -0.66, -0.06], r: 0.09 },
    { p: [0.28, -0.7, -0.02], r: 0.07 },
  ], 0.12, 18, { start: true, end: true, roundness: 0.35 });
  addProfile(bone, [
    { p: [0, -0.7, -0.06], r: 0.07 },
    { p: [0, -0.88, -0.02], r: 0.06 },
    { p: [0, -1.08, 0.02], r: 0.04 },
  ], 0.12, 16, { start: false, end: true, roundness: 0.45 });
  tubeTaper(bone, [[-0.18, -0.9, 0.04], [0, -0.96, 0.06], [0.18, -0.9, 0.04]], 0.028, 0.028, 0.14, 0);
  addTorus(bone, [-0.28, -0.88, 0.04], [0.56, 0, 0.83], 0.075, 0.015, 0.12);
  addEllipsoid(bone, [-0.406, -0.88, 0.273], [0.13, 0.13, 0.13], 0.1, 28, 36);
  tubeTaper(bone, [[-0.24, -0.88, 0.04], [-0.32, -0.88, 0.12], [-0.38, -0.88, 0.2]], 0.05, 0.06, 0.12, 0.008);
  tubeTaper(bone, [[-0.42, -0.98, 0.22], [-0.48, -1.12, 0.16], [-0.5, -1.28, 0.12]], 0.055, 0.038, 0.12, 0.004);
  return pack(finish(bone, "#d6d3d1", "shell"));
}

function addKidney(target: Draft, center: Vec3, radii: Vec3, hilumSign: number) {
  addSurface(target, (unit) => {
    let x = unit[0];
    const y = unit[1];
    const z = unit[2];
    const medial = hilumSign * x;
    let cavity = 0.12;
    if (medial > 0.25 && Math.abs(y) < 0.55) {
      const dent = (medial - 0.25) * (1 - Math.abs(y) / 0.55);
      x -= hilumSign * dent * 0.55;
      cavity = 0.5 + dent;
    }
    return {
      point: [center[0] + x * radii[0], center[1] + y * radii[1], center[2] + z * radii[2]],
      normal: normalize([x / radii[0] + hilumSign * (medial > 0.25 ? 0.4 : 0), y / radii[1], z / radii[2]]),
      cavity,
    };
  }, 28, 36);
}

function sculptKidney(side: "right" | "left"): OrganPart[] {
  const organ = draft();
  const adrenal = draft();
  const pelvis = draft();
  if (side === "right") {
    addKidney(organ, [0.46, 0.02, -0.04], [0.2, 0.46, 0.16], -1);
    tubeTaper(organ, [[0.34, 0.05, 0.0], [0.3, 0.05, 0.05], [0.28, 0.05, 0.08]], 0.04, 0.03, 0.32, 0.008);
    tubeTaper(organ, [[0.28, 0.05, 0.08], [0.24, -0.28, 0.1], [0.2, -0.62, 0.12], [0.18, -0.92, 0.12]], 0.026, 0.012, 0.2, 0.006);
    addEllipsoid(adrenal, [0.42, 0.5, -0.1], [0.11, 0.05, 0.07], 0.16, 20, 24);
    tubeTaper(pelvis, [[0.4, 0.14, -0.02], [0.34, 0.06, 0.02], [0.3, 0.05, 0.06]], 0.03, 0.02, 0.1, 0.004);
    tubeTaper(pelvis, [[0.38, -0.08, -0.02], [0.34, 0.0, 0.0], [0.32, 0.04, 0.04]], 0.022, 0.016, 0.1, 0.003);
  } else {
    addKidney(organ, [-0.5, 0.24, -0.04], [0.2, 0.44, 0.16], 1);
    tubeTaper(organ, [[-0.38, 0.28, 0.0], [-0.32, 0.28, 0.06], [-0.12, 0.28, 0.08]], 0.036, 0.028, 0.18, 0.008);
    tubeTaper(organ, [[-0.32, 0.22, 0.05], [-0.26, -0.22, 0.1], [-0.22, -0.58, 0.12], [-0.2, -0.88, 0.12]], 0.024, 0.012, 0.2, 0.005);
    addEllipsoid(adrenal, [-0.46, 0.7, -0.08], [0.11, 0.048, 0.07], 0.16, 20, 24);
    tubeTaper(pelvis, [[-0.44, 0.36, -0.02], [-0.38, 0.3, 0.02], [-0.32, 0.28, 0.06]], 0.028, 0.018, 0.1, 0.004);
    tubeTaper(pelvis, [[-0.42, 0.14, -0.02], [-0.36, 0.22, 0.01], [-0.34, 0.26, 0.04]], 0.02, 0.014, 0.1, 0.003);
  }
  const tissue = side === "right" ? "#c2410c" : "#ea580c";
  return pack(finish(organ, tissue, "shell"), finish(adrenal, "#f59e0b", "shell"), finish(pelvis, "#fdba74", "internal"));
}

function sculptLiver(): OrganPart[] {
  const lobes = draft();
  addSurface(lobes, (unit) => {
    let x = unit[0];
    let y = unit[1];
    let z = unit[2];
    const left = x < 0 ? 0.72 : 1;
    if (y > 0) y *= 1.04;
    if (y < 0) y *= 0.78;
    const porta = Math.exp(-((x - 0.05) ** 2) * 8 - ((y + 0.45) ** 2) * 6 - ((z - 0.55) ** 2) * 4);
    let cavity = Math.abs(x) < 0.06 ? 0.7 : 0.1;
    cavity = Math.max(cavity, porta * 0.75);
    return {
      point: [0.04 + x * 0.5 * left, 0.62 + y * 0.3 - porta * 0.02, 0.02 + z * 0.36 + porta * 0.08],
      normal: normalize([x / (0.5 * left), y / 0.3, z / 0.36]),
      cavity,
    };
  }, 32, 42);
  const porta = draft();
  tubeTaper(porta, [[0.04, 0.5, 0.22], [0.03, 0.46, 0.32], [0.02, 0.42, 0.4]], 0.04, 0.026, 0.22, 0.008);
  tubeTaper(porta, [[-0.06, 0.52, 0.16], [-0.02, 0.46, 0.26], [0.02, 0.43, 0.36]], 0.022, 0.014, 0.2, 0.004);
  return pack(finish(lobes, "#7f1d1d", "shell"), finish(porta, "#ca8a04", "shell"));
}

function sculptGallbladder(): OrganPart[] {
  const sac = draft();
  addProfile(sac, [
    { p: [0.44, -0.1, 0.46], r: 0.072 },
    { p: [0.42, 0.02, 0.44], r: 0.06 },
    { p: [0.36, 0.16, 0.38], r: 0.042 },
    { p: [0.3, 0.28, 0.33], r: 0.028 },
    { p: [0.24, 0.36, 0.3], r: 0.02 },
    { p: [0.22, 0.4, 0.28], r: 0.016 },
  ], 0.12, 20, { start: true, end: false, roundness: 0.72 });
  const duct = draft();
  tubeTaper(duct, [[0.22, 0.4, 0.28], [0.14, 0.4, 0.32], [0.06, 0.42, 0.36]], 0.016, 0.01, 0.18, 0.003);
  return pack(finish(sac, "#65a30d", "shell"), finish(duct, "#a16207", "shell"));
}

const SCULPTS: Record<string, () => OrganPart[]> = {
  left_ventricle: sculptLeftVentricle,
  right_ventricle: sculptRightVentricle,
  aortic_arch: sculptAorta,
  pulmonary_trunk: sculptPulmonary,
  cerebrum: sculptCerebrum,
  cerebellum: sculptCerebellum,
  midbrain: sculptMidbrain,
  medulla: sculptMedulla,
  trachea: sculptTrachea,
  bronchi: sculptBronchi,
  right_lung: sculptRightLung,
  left_lung: sculptLeftLung,
  cervical_spine: sculptCervical,
  lumbar_spine: sculptLumbar,
  glenohumeral_joint: sculptShoulder,
  hip_joint: sculptHip,
  right_kidney: () => sculptKidney("right"),
  left_kidney: () => sculptKidney("left"),
  liver: sculptLiver,
  gallbladder: sculptGallbladder,
};

function transformNormal(matrix: Float32Array, vector: Vec3): Vec3 {
  return normalize([
    matrix[0] * vector[0] + matrix[3] * vector[1] + matrix[6] * vector[2],
    matrix[1] * vector[0] + matrix[4] * vector[1] + matrix[7] * vector[2],
    matrix[2] * vector[0] + matrix[5] * vector[1] + matrix[8] * vector[2],
  ]);
}

let sphereMesh: MeshBuffers | null = null;
let capsuleMesh: MeshBuffers | null = null;

function bakePrimitive(mesh: MeshSpec): OrganPart {
  const source = mesh.kind === "capsule" ? (capsuleMesh = capsuleMesh ?? buildCapsule()) : (sphereMesh = sphereMesh ?? buildSphere());
  const model = modelMatrix(mesh);
  const normal = normalMatrix(mesh);
  const positions = new Float32Array(source.positions.length);
  const normals = new Float32Array(source.normals.length);
  const cavities = new Float32Array(source.positions.length / 3);
  for (let i = 0; i < source.positions.length; i += 3) {
    const point = transformPoint(model, [source.positions[i], source.positions[i + 1], source.positions[i + 2]]);
    positions[i] = point[0];
    positions[i + 1] = point[1];
    positions[i + 2] = point[2];
    const n = transformNormal(normal, [source.normals[i], source.normals[i + 1], source.normals[i + 2]]);
    normals[i] = n[0];
    normals[i + 1] = n[1];
    normals[i + 2] = n[2];
    cavities[i / 3] = 0.18;
  }
  return { positions, normals, cavities, indices: source.indices, color: hexToRgb(mesh.color), role: "shell" };
}

const organCache = new Map<string, SculptedOrgan>();

export function hasSculpt(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(SCULPTS, id);
}

// Canonical frame: +X is the patient's left, +Z anterior, +Y superior (same as the GLB models).
// These sculpts were authored with left and right swapped and are mirrored across the midline.
const MIRRORED_SCULPTS = new Set(["bronchi", "right_lung", "left_lung", "right_kidney", "left_kidney", "liver", "gallbladder"]);

function mirrorX(part: OrganPart): OrganPart {
  const positions = part.positions.slice();
  const normals = part.normals.slice();
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = -positions[i];
    normals[i] = -normals[i];
  }
  const indices = part.indices.slice();
  for (let i = 0; i < indices.length; i += 3) {
    const swap = indices[i + 1];
    indices[i + 1] = indices[i + 2];
    indices[i + 2] = swap;
  }
  return { ...part, positions, normals, indices };
}

export function organForStructure(id: string, mesh: MeshSpec): SculptedOrgan {
  const cached = organCache.get(id);
  if (cached) return cached;
  const sculpt = SCULPTS[id];
  const parts = sculpt ? sculpt() : [bakePrimitive(mesh)];
  const organ = { parts: hasSculpt(id) && MIRRORED_SCULPTS.has(id) ? parts.map(mirrorX) : parts };
  organCache.set(id, organ);
  return organ;
}

export function hitTriangles(positions: Float32Array, indices: Uint16Array, origin: Vec3, dir: Vec3): RayHit | null {
  let bestT = Infinity;
  let bestPoint: Vec3 | null = null;
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ax = positions[ia];
    const ay = positions[ia + 1];
    const az = positions[ia + 2];
    const e1x = positions[ib] - ax;
    const e1y = positions[ib + 1] - ay;
    const e1z = positions[ib + 2] - az;
    const e2x = positions[ic] - ax;
    const e2y = positions[ic + 1] - ay;
    const e2z = positions[ic + 2] - az;
    const px = dir[1] * e2z - dir[2] * e2y;
    const py = dir[2] * e2x - dir[0] * e2z;
    const pz = dir[0] * e2y - dir[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-7) continue;
    const inv = 1 / det;
    const sx = origin[0] - ax;
    const sy = origin[1] - ay;
    const sz = origin[2] - az;
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 0.001 && t < bestT) {
      bestT = t;
      bestPoint = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    }
  }
  if (!bestPoint) return null;
  return { distance: bestT, point: bestPoint };
}

export function hitOrgan(organ: SculptedOrgan, origin: Vec3, dir: Vec3): RayHit | null {
  let best: RayHit | null = null;
  for (const part of organ.parts) {
    if (part.role !== "shell") continue;
    const hit = hitTriangles(part.positions, part.indices, origin, dir);
    if (hit && (best === null || hit.distance < best.distance)) best = hit;
  }
  return best;
}
