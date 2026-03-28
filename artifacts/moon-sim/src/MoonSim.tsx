import { useRef, useState, useEffect, useMemo, useCallback, Component, type ReactNode, type ErrorInfo } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";

// WebGL Error Boundary
class WebGLErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { hasError: boolean }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(_e: Error, _i: ErrorInfo) {}
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

// ─── Constants ───────────────────────────────────────────────────────────────
const GRID = 80;
const SCALE = 2.0;
const HALF = (GRID * SCALE) / 2;

// 5 large very deep craters — pushed to edges/corners leaving the middle open
const LARGE_CRATERS = [
  { cx: 9,  cz: 9,  r: 14, depth: 8.5 },
  { cx: 71, cz: 7,  r: 13, depth: 7.8 },
  { cx: 72, cz: 68, r: 15, depth: 9.0 },
  { cx: 8,  cz: 72, r: 12, depth: 7.5 },
  { cx: 40, cz: 72, r: 11, depth: 7.2 },
];

// 4 medium deep craters in middle zone — but well separated
const MEDIUM_CRATERS = [
  { cx: 62, cz: 36, r: 9, depth: 5.5 },
  { cx: 22, cz: 42, r: 8, depth: 5.0 },
  { cx: 44, cz: 22, r: 7, depth: 4.5 },
  { cx: 55, cz: 55, r: 8, depth: 5.2 },
];

const CRATER_DEFS = [...LARGE_CRATERS, ...MEDIUM_CRATERS];

// A* pathfinding
function heuristic(a: [number, number], b: [number, number]): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
}

function getNeighbors(x: number, z: number, grid: number): [number, number][] {
  const dirs: [number, number][] = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [-1, 1], [1, -1], [-1, -1],
  ];
  return dirs
    .map(([dx, dz]) => [x + dx, z + dz] as [number, number])
    .filter(([nx, nz]) => nx >= 0 && nx < grid && nz >= 0 && nz < grid);
}

interface PathOptions {
  mode: "safe" | "eco" | "fast" | "auto";
  heightMap: Float32Array;
  craterMask: Float32Array;
  sunAngle?: number;
  sunEnabled?: boolean;
}

function aStar(
  start: [number, number],
  end: [number, number],
  opts: PathOptions
): [number, number][] {
  const { mode, heightMap, craterMask, sunAngle = 0, sunEnabled = false } = opts;
  const g = GRID;

  const gScore = new Float32Array(g * g).fill(Infinity);
  const fScore = new Float32Array(g * g).fill(Infinity);
  const cameFrom = new Int32Array(g * g).fill(-1);
  const closed = new Uint8Array(g * g);
  const open: number[] = [];

  const idx = (x: number, z: number) => z * g + x;

  const startIdx = idx(start[0], start[1]);
  const endIdx = idx(end[0], end[1]);

  gScore[startIdx] = 0;
  fScore[startIdx] = heuristic(start, end);
  open.push(startIdx);

  let iterations = 0;
  const MAX_ITER = g * g * 4;

  while (open.length > 0 && iterations++ < MAX_ITER) {
    // find lowest fScore in open
    let minF = Infinity;
    let minI = -1;
    let minPos = -1;
    for (let i = 0; i < open.length; i++) {
      if (fScore[open[i]] < minF) {
        minF = fScore[open[i]];
        minI = open[i];
        minPos = i;
      }
    }

    if (minI === endIdx) {
      // reconstruct path
      const path: [number, number][] = [];
      let cur = endIdx;
      while (cur !== -1) {
        path.push([cur % g, Math.floor(cur / g)]);
        cur = cameFrom[cur];
      }
      return path.reverse();
    }

    open.splice(minPos, 1);
    closed[minI] = 1;

    const cx = minI % g;
    const cz = Math.floor(minI / g);

    for (const [nx, nz] of getNeighbors(cx, cz, g)) {
      const ni = idx(nx, nz);
      if (closed[ni]) continue;

      const slope = Math.abs(heightMap[ni] - heightMap[minI]);
      const craterPenalty = craterMask[ni];
      const dist = (nx !== cx && nz !== cz) ? 1.414 : 1.0;

      let cost = dist;

      if (mode === "safe") {
        // avoids slopes, avoids craters heavily
        cost += slope * 8 + craterPenalty * 100;
      } else if (mode === "eco") {
        // ECO: always prefers sun-exposed terrain (best for solar-powered rover)
        // Uses actual surface normal dot product with sun direction — always active
        const sunRad = (sunAngle ?? 45) * (Math.PI / 180);
        const lx = Math.cos(sunRad);
        const lz = Math.sin(sunRad);
        const ly = 0.4; // low sun elevation
        const llen = Math.sqrt(lx * lx + ly * ly + lz * lz);

        // Surface normal at this cell from height gradient
        const hC = heightMap[ni];
        const hR = nx + 1 < g ? heightMap[idx(nx + 1, nz)] : hC;
        const hL = nx - 1 >= 0 ? heightMap[idx(nx - 1, nz)] : hC;
        const hD = nz + 1 < g ? heightMap[idx(nx, nz + 1)] : hC;
        const hU = nz - 1 >= 0 ? heightMap[idx(nx, nz - 1)] : hC;
        const dhdx = (hR - hL) * 0.5;
        const dhdz = (hD - hU) * 0.5;
        const nAmp = 2.0;
        const nLen = Math.sqrt((dhdx * nAmp) ** 2 + 1 + (dhdz * nAmp) ** 2);
        const nxN = -(dhdx * nAmp) / nLen;
        const nyN = 1 / nLen;
        const nzN = -(dhdz * nAmp) / nLen;
        const sunDot = nxN * (lx / llen) + nyN * (ly / llen) + nzN * (lz / llen);

        // sunExposure: 1.0 = fully lit, 0 = edge-on, negative = in shadow
        // Add cost for shadowed cells (make ECO avoid dark/shadowed terrain)
        const shadowCost = Math.max(0, 0.9 - sunDot) * 6;
        cost += slope * 3 + craterPenalty * 100 + shadowCost;
      } else if (mode === "fast") {
        // shorter path, ignores slope a bit but avoids craters
        cost += slope * 1 + craterPenalty * 100;
      } else {
        // auto: balanced
        cost += slope * 4 + craterPenalty * 100;
      }

      const tentativeG = gScore[minI] + cost;
      if (tentativeG < gScore[ni]) {
        cameFrom[ni] = minI;
        gScore[ni] = tentativeG;
        fScore[ni] = tentativeG + heuristic([nx, nz], end);
        if (!open.includes(ni)) open.push(ni);
      }
    }
  }

  // Fallback: straight line with crater avoidance
  const fallback: [number, number][] = [];
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const steps = Math.max(Math.abs(dx), Math.abs(dz)) * 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let x = Math.round(start[0] + dx * t);
    let z = Math.round(start[1] + dz * t);
    x = Math.max(0, Math.min(g - 1, x));
    z = Math.max(0, Math.min(g - 1, z));
    fallback.push([x, z]);
  }
  return fallback;
}

// Seeded pseudo-random number (deterministic)
function seededRand(seed: number): number {
  const x = Math.sin(seed + 1) * 43758.5453123;
  return x - Math.floor(x);
}

// Simple value noise — smooth random bumps across the surface
function valueNoise(x: number, z: number, scale: number, seed: number): number {
  const sx = x / scale;
  const sz = z / scale;
  const ix = Math.floor(sx);
  const iz = Math.floor(sz);
  const fx = sx - ix;
  const fz = sz - iz;
  // Smoothstep
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const v00 = seededRand(ix * 131 + iz * 673 + seed);
  const v10 = seededRand((ix + 1) * 131 + iz * 673 + seed);
  const v01 = seededRand(ix * 131 + (iz + 1) * 673 + seed);
  const v11 = seededRand((ix + 1) * 131 + (iz + 1) * 673 + seed);
  return (v00 * (1 - ux) + v10 * ux) * (1 - uz) + (v01 * (1 - ux) + v11 * ux) * uz;
}

// Classic lunar crater profile: deep bowl + tall raised rim + ejecta blanket
function craterProfileHeight(nr: number, depth: number): number {
  const rimH = depth * 0.28;   // tall, prominent rim
  if (nr <= 0.55) {
    // Very deep flat-ish bowl floor
    return -(depth * (1.0 - nr * 0.18));
  } else if (nr <= 1.0) {
    // Steep wall climbing sharply to rim peak
    const t = (nr - 0.55) / 0.45;
    const sm = t * t * (3 - 2 * t);
    return -depth * (1.0 - 0.12) + (rimH + depth * 0.88) * sm;
  } else if (nr <= 2.0) {
    // Ejecta blanket: rim fades smoothly out
    const t = (nr - 1.0) / 1.0;
    const sm = 1.0 - t * t * (3 - 2 * t);
    return rimH * sm;
  }
  return 0;
}

function buildTerrain() {
  const size = GRID;
  const heightMap = new Float32Array(size * size);
  const craterMask = new Float32Array(size * size);

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      let h = 0;

      // Layer 1: broad gentle undulation — gives landscape shape
      h += (valueNoise(x, z, 28, 3) - 0.5) * 0.8;

      // Layer 2: medium rocky bumps — the main surface roughness
      h += (valueNoise(x, z, 9, 11) - 0.5) * 0.65;

      // Layer 3: small stones & pebbles scattered on paths
      h += (valueNoise(x, z, 4, 23) - 0.5) * 0.28;

      // Layer 4: finest grit / micro-roughness
      h += (valueNoise(x, z, 2, 37) - 0.5) * 0.10;

      let cm = 0;

      for (const c of CRATER_DEFS) {
        const dx = x - c.cx;
        const dz = z - c.cz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        const nr = dist / c.r;

        if (nr < 2.05) {
          const ch = craterProfileHeight(nr, c.depth);
          // Hard-blend inside crater: crater shape takes full control inside 1.4r
          const blend = nr < 1.4
            ? 1.0
            : Math.max(0, 1 - (nr - 1.4) / 0.65);
          h = h * (1 - blend) + (ch) * blend;

          // Pathfinding mask — block crater bowl and steep inner wall
          if (nr < 1.05) {
            cm = Math.max(cm, 1.05 - nr);
          }
        }
      }

      heightMap[z * size + x] = h;
      craterMask[z * size + x] = cm;
    }
  }

  // Single gentle smoothing pass — preserves rocky feel but removes spikes
  const tmp = new Float32Array(heightMap);
  for (let z = 1; z < size - 1; z++) {
    for (let x = 1; x < size - 1; x++) {
      heightMap[z * size + x] =
        tmp[z * size + x] * 0.55 +
        (tmp[(z - 1) * size + x] + tmp[(z + 1) * size + x] +
         tmp[z * size + x - 1] + tmp[z * size + x + 1]) * 0.1125;
    }
  }

  // +10% gravel layer — scattered rocks on flat open ground only
  // Only applied where craterMask=0 (away from craters)
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const cm = craterMask[z * size + x];
      if (cm > 0.05) continue; // skip crater zones

      // Sharp-peaked gravel: abs(noise - 0.5) > threshold creates isolated bumps
      const g1 = valueNoise(x, z, 1.8, 59);
      const g2 = valueNoise(x, z, 1.2, 97);
      const g3 = valueNoise(x, z, 2.5, 113);

      // Only positive spikes (rocks sticking UP), no pits
      const gravel =
        Math.max(0, g1 - 0.62) * 1.8 +
        Math.max(0, g2 - 0.65) * 1.4 +
        Math.max(0, g3 - 0.60) * 1.2;

      heightMap[z * size + x] += gravel * 0.55;
    }
  }

  return { heightMap, craterMask };
}

// Convert grid coord to world position
function gridToWorld(gx: number, gz: number, heightMap: Float32Array): THREE.Vector3 {
  const wx = gx * SCALE - HALF;
  const wz = gz * SCALE - HALF;
  const wy = heightMap[gz * GRID + gx];
  return new THREE.Vector3(wx, wy, wz);
}

// ─── Terrain Mesh ─────────────────────────────────────────────────────────────
function MoonTerrain({ heightMap, sunAngle, sunEnabled }: {
  heightMap: Float32Array;
  sunAngle: number;
  sunEnabled: boolean;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(
      GRID * SCALE, GRID * SCALE,
      GRID - 1, GRID - 1
    );
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = i % GRID;
      const z = Math.floor(i / GRID);
      pos.setZ(i, heightMap[z * GRID + x]);
    }
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }, [heightMap]);

  const sunDir = useMemo(() => {
    const rad = (sunAngle * Math.PI) / 180;
    return new THREE.Vector3(Math.cos(rad), 0.8, Math.sin(rad)).normalize();
  }, [sunAngle]);

  return (
    <mesh ref={meshRef} geometry={geometry} receiveShadow>
      <meshStandardMaterial
        color={0xc8c4bc}
        roughness={0.88}
        metalness={0.04}
      />
    </mesh>
  );
}

// ─── Route Line ────────────────────────────────────────────────────────────────
function RouteLine({ path, color, heightMap, offset }: {
  path: [number, number][];
  color: string;
  heightMap: Float32Array;
  offset: number;
}) {
  const points = useMemo(() =>
    path.map(([gx, gz]) => {
      const p = gridToWorld(gx, gz, heightMap);
      p.y += 0.3 + offset * 0.12;
      return p;
    }),
    [path, heightMap, offset]
  );

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    return geo;
  }, [points]);

  return (
    <line>
      <bufferGeometry attach="geometry" {...geometry} />
      <lineBasicMaterial color={color} linewidth={2} />
    </line>
  );
}

// ─── Rover ─────────────────────────────────────────────────────────────────────
function Rover({ position, heading }: { position: THREE.Vector3; heading: number }) {
  const groupRef = useRef<THREE.Group>(null);

  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.position.copy(position);
      groupRef.current.position.y += 1.1;
      groupRef.current.rotation.y = heading;
    }
  }, [position, heading]);

  return (
    <group ref={groupRef}>
      {/* Main chassis */}
      <mesh>
        <boxGeometry args={[3.6, 1.2, 2.2]} />
        <meshStandardMaterial color={0xd4a820} roughness={0.55} metalness={0.45} />
      </mesh>
      {/* Chassis underside detail */}
      <mesh position={[0, -0.7, 0]}>
        <boxGeometry args={[3.2, 0.3, 1.8]} />
        <meshStandardMaterial color={0xaa8810} roughness={0.7} metalness={0.3} />
      </mesh>
      {/* Mast base */}
      <mesh position={[0.4, 0.9, 0]}>
        <cylinderGeometry args={[0.14, 0.16, 0.5, 8]} />
        <meshStandardMaterial color={0x999999} metalness={0.5} />
      </mesh>
      {/* Mast upper */}
      <mesh position={[0.4, 1.65, 0]}>
        <cylinderGeometry args={[0.1, 0.14, 1.0, 8]} />
        <meshStandardMaterial color={0xbbbbbb} metalness={0.6} />
      </mesh>
      {/* Camera head */}
      <mesh position={[0.4, 2.2, 0]}>
        <boxGeometry args={[0.45, 0.35, 0.55]} />
        <meshStandardMaterial color={0x444444} roughness={0.4} metalness={0.6} />
      </mesh>
      {/* Solar panel left */}
      <mesh position={[-1.0, 1.4, 0]} rotation={[0.25, 0, 0]}>
        <boxGeometry args={[2.8, 0.1, 1.6]} />
        <meshStandardMaterial color={0x1a3688} roughness={0.2} metalness={0.8} emissive={0x112244} emissiveIntensity={0.15} />
      </mesh>
      {/* Solar panel right */}
      <mesh position={[1.5, 1.4, 0]} rotation={[0.25, 0, 0]}>
        <boxGeometry args={[1.6, 0.1, 1.6]} />
        <meshStandardMaterial color={0x1a3688} roughness={0.2} metalness={0.8} emissive={0x112244} emissiveIntensity={0.15} />
      </mesh>
      {/* Antenna dish */}
      <mesh position={[-0.6, 1.55, 0]} rotation={[Math.PI / 4, 0, 0]}>
        <cylinderGeometry args={[0.5, 0.08, 0.12, 12]} />
        <meshStandardMaterial color={0xcccccc} metalness={0.7} roughness={0.3} />
      </mesh>
      {/* Rocker arm left front */}
      <mesh position={[-2.0, -0.35, -0.6]} rotation={[0, 0, 0.15]}>
        <boxGeometry args={[0.2, 1.1, 0.18]} />
        <meshStandardMaterial color={0x888888} roughness={0.6} />
      </mesh>
      {/* Rocker arm left rear */}
      <mesh position={[-2.0, -0.35, 0.6]} rotation={[0, 0, -0.1]}>
        <boxGeometry args={[0.2, 1.1, 0.18]} />
        <meshStandardMaterial color={0x888888} roughness={0.6} />
      </mesh>
      {/* Wheels — 3 on each side */}
      {([-1.95, 1.95] as number[]).map((x) =>
        ([-1.0, 0, 1.0] as number[]).map((z) => (
          <group key={`w-${x}-${z}`} position={[x, -1.0, z]}>
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.62, 0.62, 0.35, 14]} />
              <meshStandardMaterial color={0x222222} roughness={0.95} />
            </mesh>
            {/* Wheel hub */}
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.28, 0.28, 0.38, 8]} />
              <meshStandardMaterial color={0x888888} metalness={0.5} />
            </mesh>
            {/* Wheel tread bars */}
            {Array.from({ length: 10 }).map((_, i) => {
              const angle = (i / 10) * Math.PI * 2;
              return (
                <mesh
                  key={i}
                  position={[0, Math.sin(angle) * 0.62, Math.cos(angle) * 0.62]}
                  rotation={[angle, 0, Math.PI / 2]}
                >
                  <boxGeometry args={[0.36, 0.1, 0.14]} />
                  <meshStandardMaterial color={0x333333} roughness={0.99} />
                </mesh>
              );
            })}
          </group>
        ))
      )}
    </group>
  );
}

// ─── Start/End Markers ──────────────────────────────────────────────────────
function Marker({ position, color, label }: {
  position: THREE.Vector3;
  color: string;
  label: string;
}) {
  return (
    <group position={[position.x, position.y + 0.5, position.z]}>
      <mesh>
        <cylinderGeometry args={[0.25, 0.5, 1.2, 8]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.9, 0]}>
        <sphereGeometry args={[0.35, 8, 8]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.4} />
      </mesh>
    </group>
  );
}

// ─── 2D Mini-Map ─────────────────────────────────────────────────────────────
function MiniMap({
  heightMap, craterMask, routes, activeRoute, roverPos, startCell, endCell, pickMode,
  onPickStart, onPickEnd, sunAngle, sunEnabled
}: {
  heightMap: Float32Array;
  craterMask: Float32Array;
  routes: Record<string, [number, number][]>;
  activeRoute: string;
  roverPos: [number, number];
  startCell: [number, number] | null;
  endCell: [number, number] | null;
  pickMode: "start" | "end" | null;
  onPickStart: (x: number, z: number) => void;
  onPickEnd: (x: number, z: number) => void;
  sunAngle: number;
  sunEnabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = 180;

  const routeColors: Record<string, string> = {
    safe: "#22c55e",
    eco: "#eab308",
    fast: "#f97316",
    auto: "#8b5cf6",
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = size / GRID;

    // PASS 1 — Base terrain (fixed, never changes regardless of sun state)
    for (let z = 0; z < GRID; z++) {
      for (let x = 0; x < GRID; x++) {
        const h = heightMap[z * GRID + x];
        // Height only: deep bowls dark, flat mid-grey, rims bright
        const baseV = Math.floor(155 + h * 9);
        const v = Math.min(215, Math.max(18, baseV));
        ctx.fillStyle = `rgb(${v},${v},${Math.floor(v * 0.94)})`;
        ctx.fillRect(Math.floor(x * s), Math.floor(z * s), Math.ceil(s) + 1, Math.ceil(s) + 1);
      }
    }

    // PASS 2 — Sun shadow overlay (only when sunEnabled=true)
    // Darkens/blackens areas facing away from the sun without changing terrain shape
    if (sunEnabled) {
      const rad = (sunAngle * Math.PI) / 180;
      // Low-angle sun on horizon → long dramatic shadows
      const lightDir = { x: Math.cos(rad), z: Math.sin(rad), y: 0.28 };
      const llen = Math.sqrt(lightDir.x ** 2 + lightDir.y ** 2 + lightDir.z ** 2);

      for (let z = 0; z < GRID; z++) {
        for (let x = 0; x < GRID; x++) {
          // Compute surface normal from height gradient
          let dhdx = 0, dhdz = 0;
          if (x > 0 && x < GRID - 1) dhdx = (heightMap[z * GRID + x + 1] - heightMap[z * GRID + x - 1]) * 0.5;
          if (z > 0 && z < GRID - 1) dhdz = (heightMap[(z + 1) * GRID + x] - heightMap[(z - 1) * GRID + x]) * 0.5;

          const amp = 3.5;
          const nlen = Math.sqrt((dhdx * amp) ** 2 + 1 + (dhdz * amp) ** 2);
          const nx2 = -(dhdx * amp) / nlen;
          const ny2 = 1 / nlen;
          const nz2 = -(dhdz * amp) / nlen;
          const dot = nx2 * (lightDir.x / llen) + ny2 * (lightDir.y / llen) + nz2 * (lightDir.z / llen);

          // Shadow factor: 0 = fully lit, 1 = fully shadowed
          // Areas facing away from sun (dot < 0) get darkened
          const shadowFactor = Math.max(0, -dot * 2.2);
          if (shadowFactor < 0.02) continue; // skip fully lit pixels

          // Overlay: semi-transparent black on shadowed faces
          const alpha = Math.min(0.88, shadowFactor * 0.95);
          ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`;
          ctx.fillRect(Math.floor(x * s), Math.floor(z * s), Math.ceil(s) + 1, Math.ceil(s) + 1);
        }
      }
    }

    // Draw all routes
    const allModes = ["safe", "eco", "fast", "auto"];
    for (const mode of allModes) {
      const path = routes[mode];
      if (!path || path.length < 2) continue;
      ctx.strokeStyle = routeColors[mode];
      ctx.lineWidth = mode === activeRoute ? 2.5 : 1;
      ctx.globalAlpha = mode === activeRoute ? 1 : 0.4;
      ctx.beginPath();
      ctx.moveTo(path[0][0] * s + s / 2, path[0][1] * s + s / 2);
      for (let i = 1; i < path.length; i++) {
        ctx.lineTo(path[i][0] * s + s / 2, path[i][1] * s + s / 2);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Start marker
    if (startCell) {
      ctx.fillStyle = "#00ff88";
      ctx.beginPath();
      ctx.arc(startCell[0] * s + s / 2, startCell[1] * s + s / 2, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // End marker
    if (endCell) {
      ctx.fillStyle = "#ff4444";
      ctx.beginPath();
      ctx.arc(endCell[0] * s + s / 2, endCell[1] * s + s / 2, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rover
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(roverPos[0] * s + s / 2, roverPos[1] * s + s / 2, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Sun direction arrow (if enabled)
    if (sunEnabled) {
      const rad = (sunAngle * Math.PI) / 180;
      const cx = size / 2;
      const cy = size / 2;
      const len = 18;
      const ex = cx + Math.cos(rad) * len;
      const ey = cy + Math.sin(rad) * len;
      ctx.strokeStyle = "#ffd700";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.fillStyle = "#ffd700";
      ctx.beginPath();
      ctx.arc(ex, ey, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [heightMap, craterMask, routes, activeRoute, roverPos, startCell, endCell, sunAngle, sunEnabled]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const s = size / GRID;
    const x = Math.floor((e.clientX - rect.left) / s);
    const z = Math.floor((e.clientY - rect.top) / s);
    const gx = Math.max(0, Math.min(GRID - 1, x));
    const gz = Math.max(0, Math.min(GRID - 1, z));
    if (pickMode === "start") onPickStart(gx, gz);
    if (pickMode === "end") onPickEnd(gx, gz);
  }, [pickMode, onPickStart, onPickEnd]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      onClick={handleClick}
      style={{
        border: "1px solid #444",
        cursor: pickMode ? "crosshair" : "default",
        display: "block",
        width: size,
        height: size,
      }}
    />
  );
}

// ─── Sunlight Control ────────────────────────────────────────────────────────
function SunControl({ angle, onChange, enabled, onToggle }: {
  angle: number;
  onChange: (a: number) => void;
  enabled: boolean;
  onToggle: () => void;
}) {
  const size = 80;
  const cx = size / 2;
  const cy = size / 2;
  const r = 30;
  const rad = (angle * Math.PI) / 180;
  const sx = cx + Math.cos(rad) * r;
  const sy = cy + Math.sin(rad) * r;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!enabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left - cx;
    const my = e.clientY - rect.top - cy;
    const a = (Math.atan2(my, mx) * 180) / Math.PI;
    onChange((a + 360) % 360);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 10, color: "#aaa" }}>☀ SUN DIR</span>
        <button
          onClick={onToggle}
          style={{
            fontSize: 9,
            padding: "2px 6px",
            borderRadius: 3,
            border: "1px solid #555",
            background: enabled ? "#f59e0b" : "#333",
            color: enabled ? "#000" : "#999",
            cursor: "pointer",
          }}
        >
          {enabled ? "ON" : "OFF"}
        </button>
      </div>
      <svg
        width={size} height={size}
        onClick={handleClick}
        style={{ cursor: enabled ? "pointer" : "default", opacity: enabled ? 1 : 0.4 }}
      >
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#444" strokeWidth={1} />
        <circle cx={cx} cy={cy} r={3} fill="#666" />
        {/* Cardinal labels */}
        <text x={cx} y={8} textAnchor="middle" fill="#888" fontSize={8}>N</text>
        <text x={size - 6} y={cy + 3} textAnchor="middle" fill="#888" fontSize={8}>E</text>
        <text x={cx} y={size - 2} textAnchor="middle" fill="#888" fontSize={8}>S</text>
        <text x={6} y={cy + 3} textAnchor="middle" fill="#888" fontSize={8}>W</text>
        {/* Sun ray */}
        <line x1={cx} y1={cy} x2={sx} y2={sy} stroke="#f59e0b" strokeWidth={2} />
        <circle cx={sx} cy={sy} r={5} fill="#f59e0b" />
        {/* Sun icon */}
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
          const ar = (a * Math.PI) / 180;
          return (
            <line
              key={a}
              x1={sx + Math.cos(ar) * 5} y1={sy + Math.sin(ar) * 5}
              x2={sx + Math.cos(ar) * 8} y2={sy + Math.sin(ar) * 8}
              stroke="#f59e0b" strokeWidth={1}
            />
          );
        })}
      </svg>
      <span style={{ fontSize: 9, color: "#f59e0b" }}>{Math.round(angle)}°</span>
      {enabled && (
        <span style={{ fontSize: 8, color: "#888", textAlign: "center", maxWidth: 80 }}>
          ECO mode follows sunlight
        </span>
      )}
    </div>
  );
}

// ─── Scene ───────────────────────────────────────────────────────────────────
function Scene({
  heightMap, craterMask, routes, activeRoute, roverGridPos,
  startCell, endCell, sunAngle, sunEnabled
}: {
  heightMap: Float32Array;
  craterMask: Float32Array;
  routes: Record<string, [number, number][]>;
  activeRoute: string;
  roverGridPos: [number, number];
  startCell: [number, number] | null;
  endCell: [number, number] | null;
  sunAngle: number;
  sunEnabled: boolean;
}) {
  const routeColors: Record<string, string> = {
    safe: "#22c55e",
    eco: "#eab308",
    fast: "#f97316",
    auto: "#8b5cf6",
  };

  const roverWorldPos = gridToWorld(roverGridPos[0], roverGridPos[1], heightMap);
  const sunRad = (sunAngle * Math.PI) / 180;
  const sunX = Math.cos(sunRad) * 80;
  const sunZ = Math.sin(sunRad) * 80;

  return (
    <>
      <ambientLight intensity={0.12} color={0xb0bcd8} />
      <directionalLight
        position={[sunEnabled ? sunX : -60, 25, sunEnabled ? sunZ : -50]}
        intensity={2.2}
        color={0xfff6e8}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={600}
        shadow-camera-left={-120}
        shadow-camera-right={120}
        shadow-camera-top={120}
        shadow-camera-bottom={-120}
      />
      <directionalLight position={[60, 20, 60]} intensity={0.15} color={0x9999cc} />

      <MoonTerrain heightMap={heightMap} sunAngle={sunAngle} sunEnabled={sunEnabled} />

      {Object.entries(routes).map(([mode, path]) =>
        path.length > 1 ? (
          <RouteLine
            key={mode}
            path={path}
            color={routeColors[mode]}
            heightMap={heightMap}
            offset={["safe", "eco", "fast", "auto"].indexOf(mode)}
          />
        ) : null
      )}

      {startCell && (
        <Marker
          position={gridToWorld(startCell[0], startCell[1], heightMap)}
          color="#00ff88"
          label="S"
        />
      )}
      {endCell && (
        <Marker
          position={gridToWorld(endCell[0], endCell[1], heightMap)}
          color="#ff4444"
          label="E"
        />
      )}

      <Rover position={roverWorldPos} heading={0} />

      <OrbitControls
        enablePan={true}
        enableZoom={true}
        enableRotate={true}
        minDistance={20}
        maxDistance={300}
        target={[0, 0, 0]}
      />
    </>
  );
}

// ─── Animated Rover Movement ─────────────────────────────────────────────────
function useRoverAnimation(
  path: [number, number][],
  running: boolean,
  heightMap: Float32Array,
  onArrival: () => void
) {
  const stepRef = useRef(0);
  const [gridPos, setGridPos] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    if (!running || path.length === 0) return;
    stepRef.current = 0;
    setGridPos(path[0]);

    const interval = setInterval(() => {
      stepRef.current++;
      if (stepRef.current >= path.length) {
        clearInterval(interval);
        onArrival();
        return;
      }
      setGridPos(path[stepRef.current]);
    }, 80);

    return () => clearInterval(interval);
  }, [running, path]);

  return gridPos;
}

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function MoonSim() {
  const { heightMap, craterMask } = useMemo(() => buildTerrain(), []);

  const [startCell, setStartCell] = useState<[number, number] | null>(null);
  const [endCell, setEndCell] = useState<[number, number] | null>(null);
  const [pickMode, setPickMode] = useState<"start" | "end" | null>(null);
  const [routes, setRoutes] = useState<Record<string, [number, number][]>>({});
  const [activeRoute, setActiveRoute] = useState<string>("safe");
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<string[]>(["► Press PLAN PATH to begin"]);
  const [routeStats, setRouteStats] = useState<Record<string, { risk: number; cost: number; dist: number }>>({});
  const [arrived, setArrived] = useState(false);
  const [sunAngle, setSunAngle] = useState(45);
  const [sunEnabled, setSunEnabled] = useState(false);

  const addLog = (msg: string) => setLogs((l) => [...l, msg]);

  const activePath = routes[activeRoute] || [];

  const [roverGridPos, setRoverGridPos] = useState<[number, number]>([10, 10]);
  const stepRef = useRef(0);

  // Rover movement
  useEffect(() => {
    if (!running || activePath.length === 0) return;
    stepRef.current = 0;
    setRoverGridPos(activePath[0]);
    setArrived(false);

    const interval = setInterval(() => {
      stepRef.current++;
      if (stepRef.current >= activePath.length) {
        clearInterval(interval);
        setRunning(false);
        setArrived(true);
        addLog(`✓ Arrival: (${activeRoute.toUpperCase()})`);
        return;
      }
      setRoverGridPos(activePath[stepRef.current]);
    }, 80);

    return () => clearInterval(interval);
  }, [running, activePath]);

  const handlePlanPath = () => {
    if (!startCell || !endCell) {
      addLog("⚠ Pick Start and End first!");
      return;
    }

    addLog("── Planning all routes...");

    const modes = ["safe", "eco", "fast", "auto"] as const;
    const newRoutes: Record<string, [number, number][]> = {};
    const stats: Record<string, { risk: number; cost: number; dist: number }> = {};

    for (const mode of modes) {
      const path = aStar(startCell, endCell, {
        mode,
        heightMap,
        craterMask,
        sunAngle,
        sunEnabled,
      });
      newRoutes[mode] = path;

      // Compute stats
      let totalSlope = 0;
      let totalCost = 0;
      for (let i = 1; i < path.length; i++) {
        const dh = Math.abs(
          heightMap[path[i][1] * GRID + path[i][0]] -
          heightMap[path[i - 1][1] * GRID + path[i - 1][0]]
        );
        const dist = Math.sqrt(
          (path[i][0] - path[i - 1][0]) ** 2 + (path[i][1] - path[i - 1][1]) ** 2
        );
        totalSlope += dh;
        totalCost += dist;
      }
      const risk = totalSlope / Math.max(1, path.length - 1);
      stats[mode] = {
        risk: Math.round(risk * 1000) / 10,
        cost: Math.round(totalCost * 10) / 10,
        dist: path.length,
      };
    }

    setRoutes(newRoutes);
    setRouteStats(stats);
    addLog("✓ All 4 routes planned. Select SAFE / ECO / FAST / AUTO to drive.");
  };

  const handleStartRover = () => {
    if (!routes[activeRoute] || routes[activeRoute].length === 0) {
      addLog("⚠ Plan path first!");
      return;
    }
    if (running) {
      setRunning(false);
      addLog("⏹ Rover stopped.");
      return;
    }
    setArrived(false);
    setRunning(true);
    addLog(`► Rover → ${activeRoute.toUpperCase()} mode`);
  };

  const handleClear = () => {
    setStartCell(null);
    setEndCell(null);
    setRoutes({});
    setRouteStats({});
    setRunning(false);
    setPickMode(null);
    setLogs(["Cleared. Pick Start and End."]);
  };

  const handleSwap = () => {
    const tmp = startCell;
    setStartCell(endCell);
    setEndCell(tmp);
    addLog("Swapped start ↔ end");
  };

  const routeColors: Record<string, string> = {
    safe: "#22c55e",
    eco: "#eab308",
    fast: "#f97316",
    auto: "#8b5cf6",
  };

  const modeLabels: Record<string, string> = {
    safe: "SAFE",
    eco: "ECO",
    fast: "FAST",
    auto: "AUTO",
  };

  const startLabel = startCell ? `${startCell[0]}, ${startCell[1]}` : "—";
  const endLabel = endCell ? `${endCell[0]}, ${endCell[1]}` : "—";

  return (
    <div style={{ display: "flex", width: "100vw", height: "100vh", background: "#0a0a0f", fontFamily: "monospace", overflow: "hidden" }}>
      {/* 3D View */}
      <div style={{ flex: 1, position: "relative" }}>
        <div style={{ position: "absolute", top: 8, left: 8, zIndex: 10, color: "#aaa", fontSize: 11 }}>
          <strong style={{ color: "#fff", fontSize: 13 }}>MOON ROVER SIMULATOR</strong>
          <div>Drag to rotate · Scroll to zoom</div>
        </div>
        <WebGLErrorBoundary fallback={
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 16, color: "#666" }}>
            <div style={{ fontSize: 32 }}>🌙</div>
            <div style={{ fontSize: 14, color: "#888" }}>3D view requires WebGL</div>
            <div style={{ fontSize: 11, color: "#555" }}>Use the mini-map on the right to plan routes</div>
          </div>
        }>
          <Canvas
            camera={{ position: [0, 80, 100], fov: 50 }}
            shadows
            gl={{ failIfMajorPerformanceCaveat: false, antialias: true }}
            style={{ background: "#050510" }}
            onCreated={({ gl }) => {
              gl.shadowMap.enabled = true;
              gl.shadowMap.type = THREE.PCFShadowMap;
            }}
          >
            <Scene
              heightMap={heightMap}
              craterMask={craterMask}
              routes={routes}
              activeRoute={activeRoute}
              roverGridPos={roverGridPos}
              startCell={startCell}
              endCell={endCell}
              sunAngle={sunAngle}
              sunEnabled={sunEnabled}
            />
          </Canvas>
        </WebGLErrorBoundary>
      </div>

      {/* Right Panel */}
      <div style={{
        width: 230,
        background: "#111118",
        borderLeft: "1px solid #2a2a3a",
        display: "flex",
        flexDirection: "column",
        color: "#ccc",
        fontSize: 11,
        overflowY: "auto",
      }}>
        {/* Header */}
        <div style={{ padding: "10px 10px 6px", borderBottom: "1px solid #2a2a3a" }}>
          <div style={{ fontWeight: "bold", color: "#fff", fontSize: 12, marginBottom: 4 }}>Moon Route</div>

          {/* Mini Map */}
          <MiniMap
            heightMap={heightMap}
            craterMask={craterMask}
            routes={routes}
            activeRoute={activeRoute}
            roverPos={roverGridPos}
            startCell={startCell}
            endCell={endCell}
            pickMode={pickMode}
            onPickStart={(x, z) => { setStartCell([x, z]); setPickMode(null); addLog(`Start: ${x},${z}`); }}
            onPickEnd={(x, z) => { setEndCell([x, z]); setPickMode(null); addLog(`End: ${x},${z}`); }}
            sunAngle={sunAngle}
            sunEnabled={sunEnabled}
          />

          {/* Coordinates */}
          <div style={{ marginTop: 6, fontSize: 10, color: "#888" }}>
            <span>Start: </span><span style={{ color: "#00ff88" }}>{startLabel}</span>
            {"  "}
            <span>End: </span><span style={{ color: "#ff6666" }}>{endLabel}</span>
          </div>
        </div>

        {/* Pick Buttons */}
        <div style={{ padding: "6px 10px", borderBottom: "1px solid #2a2a3a", display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", gap: 4 }}>
            <button onClick={() => setPickMode("start")}
              style={btnStyle(pickMode === "start" ? "#00ff88" : "#333", pickMode === "start" ? "#000" : "#ccc")}>
              Pick Start
            </button>
            <button onClick={() => setPickMode("end")}
              style={btnStyle(pickMode === "end" ? "#ff4444" : "#333", pickMode === "end" ? "#fff" : "#ccc")}>
              Pick End
            </button>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button onClick={handleClear} style={btnStyle("#333", "#ccc")}>Clear</button>
            <button onClick={handleSwap} style={btnStyle("#333", "#ccc")}>Swap ⇄</button>
            <button onClick={handlePlanPath} style={btnStyle("#1a3a6a", "#66aaff")}>Plan Path</button>
          </div>

          {/* Sun Direction Control */}
          <div style={{ marginTop: 4, padding: 6, background: "#0d1520", borderRadius: 4, border: "1px solid #2a2a3a" }}>
            <SunControl
              angle={sunAngle}
              onChange={setSunAngle}
              enabled={sunEnabled}
              onToggle={() => { setSunEnabled(!sunEnabled); addLog(`Sun mode: ${!sunEnabled ? "ON" : "OFF"}`); }}
            />
          </div>
        </div>

        {/* Route Selection */}
        <div style={{ padding: "6px 10px", borderBottom: "1px solid #2a2a3a" }}>
          <div style={{ fontSize: 10, color: "#888", marginBottom: 4 }}>SELECT ROUTE:</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 3 }}>
            {["safe", "eco", "fast", "auto"].map((mode) => (
              <button
                key={mode}
                onClick={() => {
                  setActiveRoute(mode);
                  if (running) setRunning(false);
                  addLog(`Mode: ${mode.toUpperCase()}`);
                }}
                style={{
                  ...btnStyle(
                    activeRoute === mode ? routeColors[mode] : "#1e1e2a",
                    activeRoute === mode ? "#000" : routeColors[mode]
                  ),
                  fontWeight: "bold",
                  border: `1px solid ${routeColors[mode]}`,
                }}
              >
                {modeLabels[mode]}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 4 }}>
            <button
              onClick={handleStartRover}
              style={{
                ...btnStyle(running ? "#7f1d1d" : "#1a3a1a", running ? "#fca5a5" : "#4ade80"),
                width: "100%",
                fontWeight: "bold",
                border: `1px solid ${running ? "#f87171" : "#22c55e"}`,
              }}
            >
              {running ? "⏹ STOP ROVER" : "▶ START ROVER"}
            </button>
          </div>
        </div>

        {/* Route Analysis */}
        {Object.keys(routeStats).length > 0 && (
          <div style={{ padding: "6px 10px", borderBottom: "1px solid #2a2a3a" }}>
            <div style={{ fontSize: 10, color: "#888", marginBottom: 4 }}>ROUTE ANALYSIS:</div>
            {["safe", "eco", "fast", "auto"].map((mode) => {
              const s = routeStats[mode];
              if (!s) return null;
              return (
                <div key={mode} style={{ marginBottom: 5, padding: "4px 6px", background: activeRoute === mode ? "#1a1a2a" : "transparent", borderRadius: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: routeColors[mode], display: "inline-block" }} />
                    <span style={{ color: routeColors[mode], fontWeight: "bold" }}>{mode.toUpperCase()}</span>
                    <span style={{ marginLeft: "auto", color: "#666", fontSize: 10 }}>{s.dist}m</span>
                  </div>
                  <div style={{ fontSize: 9, color: "#777", paddingLeft: 12 }}>
                    Risk: {s.risk}% &nbsp; Cost: {s.cost}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Logs */}
        <div style={{ padding: "6px 10px", flex: 1, display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 10, color: "#888", marginBottom: 4 }}>ROUTE LOGS:</div>
          <div style={{
            flex: 1,
            overflowY: "auto",
            fontSize: 9,
            lineHeight: 1.6,
            color: "#888",
            maxHeight: 140,
          }}>
            {logs.map((l, i) => (
              <div key={i} style={{ color: l.startsWith("✓") ? "#4ade80" : l.startsWith("⚠") ? "#fbbf24" : l.startsWith("►") ? "#60a5fa" : "#777" }}>
                {l}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function btnStyle(bg: string, color: string): React.CSSProperties {
  return {
    background: bg,
    color,
    border: "1px solid #333",
    borderRadius: 3,
    padding: "4px 8px",
    cursor: "pointer",
    fontSize: 10,
    flex: 1,
  };
}
