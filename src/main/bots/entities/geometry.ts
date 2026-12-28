import { Vec3 } from "vec3";

export type Vec3Like = { x: number; y: number; z: number };

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface TransformLike {
  translation: Vec3Like;
  scale: Vec3Like;
  leftRotation: Quat;
  rightRotation: Quat;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  clipW: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Rotate a model-space vector around Y using Mineflayer's yaw convention
 * (yaw 0 faces north/-Z; local +X is east and local +Z is south at yaw 0).
 */
export function rotateVecY(point: Vec3Like, yaw: number): Vec3 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return new Vec3(cos * point.x + sin * point.z, point.y, -sin * point.x + cos * point.z);
}

export function rotateVecByQuat(point: Vec3Like, quat: Quat): Vec3 {
  const length = Math.hypot(quat.x, quat.y, quat.z, quat.w) || 1;
  const qx = quat.x / length;
  const qy = quat.y / length;
  const qz = quat.z / length;
  const qw = quat.w / length;
  // v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v)
  const tx = 2 * (qy * point.z - qz * point.y);
  const ty = 2 * (qz * point.x - qx * point.z);
  const tz = 2 * (qx * point.y - qy * point.x);
  return new Vec3(
    point.x + qw * tx + (qy * tz - qz * ty),
    point.y + qw * ty + (qz * tx - qx * tz),
    point.z + qw * tz + (qx * ty - qy * tx),
  );
}

/** Transform a display-local point (translation, left rotation, scale, right rotation). */
export function transformDisplayPoint(
  point: Vec3Like,
  transform: TransformLike,
  yaw: number,
  worldOrigin: Vec3Like,
): Vec3 {
  let p = rotateVecByQuat(point, transform.rightRotation);
  p = new Vec3(p.x * transform.scale.x, p.y * transform.scale.y, p.z * transform.scale.z);
  p = rotateVecByQuat(p, transform.leftRotation);
  p = p.offset(transform.translation.x, transform.translation.y, transform.translation.z);
  p = rotateVecY(p, yaw);
  return p.offset(worldOrigin.x, worldOrigin.y, worldOrigin.z);
}

export function lookDirection(yaw: number, pitch: number): Vec3 {
  const cosPitch = Math.cos(pitch);
  return new Vec3(-Math.sin(yaw) * cosPitch, Math.sin(pitch), -Math.cos(yaw) * cosPitch);
}

export function projectPoint(
  vp: Float32Array | number[],
  point: Vec3Like,
  width: number,
  height: number,
): ProjectedPoint | null {
  const cx = vp[0]! * point.x + vp[1]! * point.y + vp[2]! * point.z + vp[3]!;
  const cy = vp[4]! * point.x + vp[5]! * point.y + vp[6]! * point.z + vp[7]!;
  const cz = vp[8]! * point.x + vp[9]! * point.y + vp[10]! * point.z + vp[11]!;
  const cw = vp[12]! * point.x + vp[13]! * point.y + vp[14]! * point.z + vp[15]!;
  if (cw <= 0.02) return null;
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const depth = cz / cw;
  if (depth < -1 || depth > 1) return null;
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (-ndcY * 0.5 + 0.5) * height,
    depth,
    clipW: cw,
  };
}
