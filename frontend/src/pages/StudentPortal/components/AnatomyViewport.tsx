import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { AnatomyStructure } from "../types";
import { CAMERA_PRESETS, STUDIO_CAMERA, cameraBasis, hasSculpt, organForStructure } from "./anatomyGeometry";
import { hostsOf, partCovers, placementOf } from "./anatomyPlacement";

const INTERNAL_STRUCTURES = new Set([
  "chambers",
  "left_ventricle",
  "right_ventricle",
  "left_atrium",
  "right_atrium",
  "cerebrum",
  "cerebellum",
  "right_lung",
  "left_lung",
  "liver",
  "right_kidney",
  "left_kidney",
  "cervical_spine",
  "lumbar_spine",
  "hip_joint",
]);

const TARGET = new THREE.Vector3(0, 0.05, 0);

/** Preferred point inside a structure's bounds, used when the catalog offset would miss the real surface. */
const ANCHOR_HINT: Record<string, [number, number, number]> = {
  c_spine_atlas: [0.5, 0.96, 0.58],
  c_spine_c7: [0.5, 0.08, 0.62],
  l_spine_l1: [0.5, 0.9, 0.64],
  l_spine_l5: [0.5, 0.14, 0.62],
  shoulder_head: [0.82, 0.9, 0.62],
  shoulder_glenoid: [0.22, 0.86, 0.55],
  hip_head: [0.22, 0.94, 0.66],
  hip_acetabulum: [0.4, 0.97, 0.5],
  // Lower-body mesh (named hip_joint) runs from the pelvis to the feet.
  // Fractions keep the pins on one leg: medial tibia, lateral fibula.
  tibia_a: [0.63, 0.52, 0.53],
  tibia_b: [0.63, 0.08, 0.35],
  fibula_a: [0.75, 0.52, 0.53],
  fibula_b: [0.73, 0.08, 0.35],
};

// Must match the sources baked into public/models/anatomy by scripts/buildAnatomyModels.mjs.
const MODEL_CREDITS: Record<string, string[]> = {
  cardiovascular: ["Pericardium: VOXEL-MAN, UKE Hamburg (CC BY 4.0)"],
  respiratory: [
    "Lungs & lobar airways: HuBMAP Human Reference Atlas (CC BY 4.0)",
    "Larynx, vessels & pleura: BodyParts3D 4.0 (CC BY 4.0)",
  ],
  renal_hepatobiliary: ["Liver, kidneys, ducts & vessels: BodyParts3D 4.0 (CC BY 4.0)"],
  musculoskeletal: [
    "Bones & muscles: BodyParts3D 4.0 (CC BY 4.0)",
    "Nerves: BodyParts3D 4.3 (CC BY-SA 2.1 JP)",
    "Knee ligaments: SPL Knee Atlas (3D Slicer License)",
  ],
  digestive: ["Sigmoid colon: VOXEL-MAN, UKE Hamburg (CC BY 4.0)"],
};

// Sacs that wrap other structures; drawn as a veil unless selected so they never hide their contents.
const ENCLOSING_STRUCTURES = new Set(["pericardium", "right_pleura", "left_pleura"]);

interface SurfacePin {
  id: string;
  structureId: string;
  name: string;
  structureName: string;
  number: number;
  x: number;
  y: number;
  markerX: number;
  markerY: number;
}

interface AnatomyViewportProps {
  structures: AnatomyStructure[];
  layer: string | null;
  layerMode: "tissue" | "catalog";
  modelSystemId: string | null;
  regionSystemIds?: string[];
  selectedId: string | null;
  landmarkId: string | null;
  spotter: boolean;
  deepFocus?: boolean;
  onSelect: (structureId: string | null, landmarkId: string | null) => void;
}

interface PartRecord {
  mesh: THREE.Mesh;
  rim: THREE.Mesh | null;
  structureId: string;
  role: "shell" | "internal";
  baseColor: THREE.Color;
}

function coversStructure(partId: string, structureId: string): boolean {
  return partCovers(partId, structureId);
}

function tissueOf(structure: AnatomyStructure): string {
  return (structure.tissue || "").trim();
}

function matchesLayer(structure: AnatomyStructure, activeLayer: string | null, layerMode: "tissue" | "catalog"): boolean {
  if (!activeLayer) return true;
  if (layerMode === "tissue") return tissueOf(structure) === activeLayer;
  return structure.layer === activeLayer;
}

function partShown(
  partId: string,
  activeLayer: string | null,
  structures: AnatomyStructure[],
  layerMode: "tissue" | "catalog",
): boolean {
  if (!activeLayer) return true;
  return structures.some(
    (item) => matchesLayer(item, activeLayer, layerMode) && (item.id === partId || coversStructure(partId, item.id)),
  );
}

function partSelected(partId: string, selectedId: string | null): boolean {
  if (!selectedId) return false;
  return partCovers(partId, selectedId);
}

function shellBounds(
  parts: PartRecord[],
  activeLayer: string | null,
  structures: AnatomyStructure[],
  layerMode: "tissue" | "catalog",
): THREE.Box3 {
  const box = new THREE.Box3();
  let count = 0;
  parts.forEach((part) => {
    if (part.role !== "shell") return;
    if (activeLayer && !partShown(part.structureId, activeLayer, structures, layerMode)) return;
    box.expandByObject(part.mesh);
    count += 1;
  });
  if (!count) {
    parts.forEach((part) => {
      if (part.role === "shell") box.expandByObject(part.mesh);
    });
  }
  return box;
}

function fittedRadius(box: THREE.Box3, fallback: number): number {
  if (box.isEmpty()) return fallback;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  return THREE.MathUtils.clamp(sphere.radius * 2.8, 1.8, 9);
}

function chamberSide(object: THREE.Object3D, point: THREE.Vector3): "left_ventricle" | "right_ventricle" {
  const box = new THREE.Box3().setFromObject(object);
  const mid = (box.min.x + box.max.x) / 2;
  return point.x >= mid ? "left_ventricle" : "right_ventricle";
}

function structureIdOf(object: THREE.Object3D): string | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const id = current.userData?.structureId;
    if (typeof id === "string" && id) return id;
    current = current.parent;
  }
  return null;
}

interface SpatialLabel {
  id: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  growLeft: boolean;
}

function settleSpatialLabels(items: SpatialLabel[], width: number, height: number) {
  const minDist = 32;
  const maxDrift = 40;
  const top = 28;
  const bottom = height - 68;
  for (let pass = 0; pass < 14; pass += 1) {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minDist) continue;
        const push = (minDist - dist) * 0.5;
        const safe = dist || 0.001;
        dx /= safe;
        dy /= safe;
        a.x -= dx * push;
        a.y -= dy * push;
        b.x += dx * push;
        b.y += dy * push;
      }
    }
    items.forEach((item) => {
      const dx = item.x - item.targetX;
      const dy = item.y - item.targetY;
      const dist = Math.hypot(dx, dy);
      if (dist > maxDrift) {
        item.x = item.targetX + (dx / dist) * maxDrift;
        item.y = item.targetY + (dy / dist) * maxDrift;
      }
      const inner = item.growLeft ? 150 : 12;
      const outer = item.growLeft ? width - 12 : width - 150;
      item.x = Math.min(Math.max(item.x, Math.min(inner, outer)), Math.max(inner, outer));
      item.y = Math.min(bottom, Math.max(top, item.y));
    });
  }
}

function tissueMaterial(source: THREE.Material, warmth: number): THREE.MeshPhysicalMaterial {
  const src = source as THREE.MeshPhysicalMaterial;
  return new THREE.MeshPhysicalMaterial({
    map: src.map || null,
    normalMap: src.normalMap || null,
    roughnessMap: src.roughnessMap || null,
    metalnessMap: src.metalnessMap || null,
    aoMap: src.aoMap || null,
    color: src.color ? src.color.clone() : new THREE.Color("#ffffff"),
    roughness: Number.isFinite(src.roughness) ? src.roughness : 0.46,
    metalness: Number.isFinite(src.metalness) ? src.metalness : 0.02,
    normalScale: src.normalScale ? src.normalScale.clone() : new THREE.Vector2(1, 1),
    sheen: warmth,
    sheenColor: new THREE.Color("#ffc2ae"),
    sheenRoughness: 0.52,
    clearcoat: typeof src.clearcoat === "number" ? Math.max(src.clearcoat, 0.08) : 0.14,
    clearcoatRoughness: 0.32,
    envMapIntensity: 1.08,
    side: THREE.DoubleSide,
  });
}

function closestSurfacePoint(meshes: THREE.Mesh[], target: THREE.Vector3): THREE.Vector3 {
  const sample = new THREE.Vector3();
  let best = target.clone();
  let bestDistance = Number.POSITIVE_INFINITY;
  meshes.forEach((mesh) => {
    const position = mesh.geometry.getAttribute("position");
    if (!position) return;
    const step = Math.max(1, Math.floor(position.count / 2800));
    for (let index = 0; index < position.count; index += step) {
      sample.fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
      const distance = sample.distanceToSquared(target);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = sample.clone();
      }
    }
  });
  return best;
}

function fitModel(model: THREE.Object3D) {
  model.position.set(0, 0, 0);
  model.scale.set(1, 1, 1);
  model.rotation.set(0, 0, 0);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const fit = 2.15 / Math.max(size.x, size.y, size.z, 0.001);
  model.scale.setScalar(fit);
  model.position.set(-center.x * fit, -center.y * fit, -center.z * fit);
  model.updateMatrixWorld(true);
}

const hudButton =
  "rounded-full border border-white/25 bg-[#071422]/80 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-sm";
const hudButtonOn =
  "rounded-full border border-white/40 bg-white px-2 py-1 text-[11px] font-semibold text-[#0B1E3F]";

const AnatomyViewport: React.FC<AnatomyViewportProps> = ({
  structures,
  layer,
  layerMode,
  modelSystemId,
  regionSystemIds,
  selectedId,
  landmarkId,
  spotter,
  deepFocus = false,
  onSelect,
}) => {
  const modelSystems = modelSystemId ? [modelSystemId] : regionSystemIds ?? [];
  const modelSystemsKey = modelSystems.join("|");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const structuresRef = useRef(structures);
  const layerRef = useRef(layer);
  const layerModeRef = useRef(layerMode);
  const modelSystemRef = useRef(modelSystemId);
  const modelSystemsRef = useRef(modelSystems);
  const selectedRef = useRef(selectedId);
  const landmarkRef = useRef(landmarkId);
  const xrayRef = useRef(false);
  const partsRef = useRef<PartRecord[]>([]);
  const anchorsRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const poseRef = useRef<Map<string, { x: number; y: number; labelX: number; labelY: number; flip: boolean }>>(new Map());
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const desiredRef = useRef(new THREE.Vector3());
  const frameCenterRef = useRef(TARGET.clone());
  const targetDesiredRef = useRef(TARGET.clone());
  const animStartRef = useRef(0);
  const presetAnimRef = useRef(false);
  const yawRef = useRef(STUDIO_CAMERA.yaw);
  const pitchRef = useRef(STUDIO_CAMERA.pitch);
  const radiusRef = useRef(STUDIO_CAMERA.radius);
  const dragRef = useRef({ x: 0, y: 0, moved: false });
  const [unavailable, setUnavailable] = useState(false);
  const [standIn, setStandIn] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [labels, setLabels] = useState<SurfacePin[]>([]);
  const [xray, setXray] = useState(false);
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<string | null>("reset");
  const [modelVersion, setModelVersion] = useState(0);
  structuresRef.current = structures;
  layerRef.current = layer;
  layerModeRef.current = layerMode;
  modelSystemRef.current = modelSystemId;
  modelSystemsRef.current = modelSystems;
  selectedRef.current = selectedId;
  landmarkRef.current = landmarkId;
  xrayRef.current = xray || deepFocus;
  const structureKey = structures.map((item) => item.id).join("|");
  const peekInside = xray || deepFocus;

  useEffect(() => {
    if (deepFocus) setXray(true);
  }, [deepFocus, selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setUnavailable(true);
      return undefined;
    }
    if (!renderer.getContext()) {
      setUnavailable(true);
      return undefined;
    }
    setUnavailable(false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 40);
    cameraRef.current = camera;
    const home = cameraBasis(STUDIO_CAMERA.yaw, STUDIO_CAMERA.pitch, STUDIO_CAMERA.radius);
    camera.position.set(home.eye[0], home.eye[1], home.eye[2]);
    desiredRef.current.set(home.eye[0], home.eye[1], home.eye[2]);
    camera.lookAt(TARGET);

    const controls = new OrbitControls(camera, canvas);
    controlsRef.current = controls;
    controls.target.copy(TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.panSpeed = 0.85;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.95;
    controls.minDistance = 1.6;
    controls.maxDistance = 11;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI - 0.12;
    controls.update();
    const stopFraming = () => {
      presetAnimRef.current = false;
    };
    controls.addEventListener("start", stopFraming);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const environment = pmrem.fromScene(room, 0.04).texture;
    scene.environment = environment;
    scene.environmentIntensity = 1.05;

    const key = new THREE.DirectionalLight(0xfff1e2, 2.55);
    key.position.set(2.6, 4.8, 3.1);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.camera.near = 0.4;
    key.shadow.camera.far = 18;
    key.shadow.camera.left = -3;
    key.shadow.camera.right = 3;
    key.shadow.camera.top = 3;
    key.shadow.camera.bottom = -3;
    const fill = new THREE.DirectionalLight(0xc5d6ef, 0.72);
    fill.position.set(-3.4, 1.8, 2.4);
    const rim = new THREE.DirectionalLight(0xf4f7ff, 1.25);
    rim.position.set(0.2, 2.4, -4.4);
    scene.add(new THREE.AmbientLight(0x93a8c2, 0.18));
    scene.add(new THREE.HemisphereLight(0xc5d7ea, 0x2a211c, 0.42));
    scene.add(key, fill, rim);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(1.7, 48),
      new THREE.ShadowMaterial({ opacity: 0.32 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.08;
    ground.receiveShadow = true;
    scene.add(ground);

    const root = new THREE.Group();
    scene.add(root);
    const disposables: Array<{ geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] }> = [];
    let stopped = false;
    let frame = 0;

    const clearRoot = () => {
      setModelLoaded(false);
      partsRef.current = [];
      anchorsRef.current = new Map();
      while (root.children.length) {
        root.remove(root.children[0]);
      }
    };

    const remember = (mesh: THREE.Mesh) => {
      disposables.push({ geometry: mesh.geometry, material: mesh.material });
    };

    const decorate = (mesh: THREE.Mesh, structureId: string, warmth: number) => {
      const material = tissueMaterial(mesh.material as THREE.Material, warmth);
      mesh.material = material;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.structureId = structureId;
      remember(mesh);
      const record: PartRecord = {
        mesh,
        rim: null,
        structureId,
        role: "shell",
        baseColor: material.color.clone(),
      };
      if (INTERNAL_STRUCTURES.has(structureId)) {
        mesh.geometry.computeBoundingBox();
        const center = mesh.geometry.boundingBox?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
        const innerMat = new THREE.MeshPhysicalMaterial({
          color: record.baseColor.clone().offsetHSL(0.01, 0.05, -0.18),
          roughness: 0.36,
          metalness: 0.02,
          sheen: 0.85,
          sheenColor: new THREE.Color("#ffb199"),
          sheenRoughness: 0.4,
          clearcoat: 0.28,
          clearcoatRoughness: 0.24,
          emissive: record.baseColor.clone().multiplyScalar(0.08),
          side: THREE.FrontSide,
        });
        const inner = new THREE.Mesh(mesh.geometry, innerMat);
        inner.scale.setScalar(0.78);
        inner.position.copy(center).multiplyScalar(0.22);
        inner.castShadow = false;
        inner.visible = false;
        inner.userData.structureId = structureId;
        inner.userData.role = "internal";
        mesh.add(inner);
        disposables.push({ material: innerMat });
        partsRef.current.push({
          mesh: inner,
          rim: null,
          structureId,
          role: "internal",
          baseColor: innerMat.color.clone(),
        });
      }
      const rimMat = new THREE.MeshBasicMaterial({
        color: 0xffd7c2,
        side: THREE.BackSide,
        toneMapped: false,
        transparent: true,
        opacity: 0.95,
      });
      const rimMesh = new THREE.Mesh(mesh.geometry, rimMat);
      const localCenter = mesh.geometry.boundingBox?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
      rimMesh.scale.setScalar(1.03);
      rimMesh.position.copy(localCenter).multiplyScalar(-0.03);
      rimMesh.visible = false;
      rimMesh.userData.ignore = true;
      mesh.add(rimMesh);
      disposables.push({ material: rimMat });
      record.rim = rimMesh;
      partsRef.current.push(record);
    };

    const placeAnchors = () => {
      const anchors = new Map<string, THREE.Vector3>();
      const raycaster = new THREE.Raycaster();
      root.updateMatrixWorld(true);
      structuresRef.current.forEach((structure) => {
        const exact = partsRef.current.filter((part) => part.role === "shell" && part.structureId === structure.id);
        const hosted = partsRef.current.filter(
          (part) => part.role === "shell" && part.structureId !== structure.id && coversStructure(part.structureId, structure.id),
        );
        const shells = exact.length ? exact : hosted.length ? hosted : partsRef.current.filter((part) => part.role === "shell");
        if (!shells.length) return;
        shells.forEach((part) => part.mesh.updateWorldMatrix(true, false));
        const box = new THREE.Box3();
        shells.forEach((part) => box.expandByObject(part.mesh));
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        structure.landmarks.forEach((landmark) => {
          const hint = ANCHOR_HINT[landmark.id];
          if (hint) {
            const target = new THREE.Vector3(
              box.min.x + hint[0] * size.x,
              box.min.y + hint[1] * size.y,
              box.min.z + hint[2] * size.z,
            );
            anchors.set(landmark.id, closestSurfacePoint(shells.map((part) => part.mesh), target));
            return;
          }
          const offset = new THREE.Vector3(
            landmark.position[0] - structure.mesh.position[0],
            landmark.position[1] - structure.mesh.position[1],
            landmark.position[2] - structure.mesh.position[2],
          );
          if (offset.lengthSq() < 1e-6) offset.set(0, 1, 0);
          offset.normalize();
          raycaster.set(center.clone().addScaledVector(offset, 4), offset.clone().negate());
          const hit = raycaster.intersectObjects(shells.map((part) => part.mesh), false)[0];
          anchors.set(landmark.id, hit?.point.clone() ?? center.clone().addScaledVector(offset, 0.18));
        });
      });
      anchorsRef.current = anchors;
    };

    const addTissueMarkers = () => {
      const localRadius = 0.055 / Math.max(root.scale.x, 0.001);
      structuresRef.current.forEach((structure) => {
        if (placementOf(structure.id) !== "surface" || hostsOf(structure.id).length === 0) return;
        const owned = partsRef.current.some((part) => part.role === "shell" && part.structureId === structure.id);
        if (owned) return;
        const points = structure.landmarks
          .map((landmark) => anchorsRef.current.get(landmark.id))
          .filter((point): point is THREE.Vector3 => Boolean(point));
        if (!points.length) return;
        const center = new THREE.Vector3();
        points.forEach((point) => center.add(point));
        center.multiplyScalar(1 / points.length);
        const host = partsRef.current.find(
          (part) => part.role === "shell" && part.structureId !== structure.id && coversStructure(part.structureId, structure.id),
        );
        if (host) {
          const hostCenter = new THREE.Box3().setFromObject(host.mesh).getCenter(new THREE.Vector3());
          const outward = center.clone().sub(hostCenter);
          if (outward.lengthSq() < 1e-8) outward.set(0, 1, 0);
          center.add(outward.normalize().multiplyScalar(0.11));
        }
        const color = new THREE.Color(structure.mesh.color || "#f8fafc");
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(localRadius, 24, 16),
          new THREE.MeshPhysicalMaterial({
            color,
            roughness: 0.35,
            metalness: 0.04,
            emissive: color.clone().multiplyScalar(0.12),
            clearcoat: 0.32,
          }),
        );
        mesh.position.copy(root.worldToLocal(center.clone()));
        mesh.userData.structureId = structure.id;
        root.add(mesh);
        decorate(mesh, structure.id, structure.tissue === "Muscles" ? 0.55 : 0.16);
      });
    };

    const addShell = (structureId: string, position: THREE.Vector3, scale: THREE.Vector3, colorHex: string, warmth: number) => {
      const color = new THREE.Color(colorHex || "#d7b8a8");
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 48, 32),
        new THREE.MeshPhysicalMaterial({
          color,
          roughness: 0.42,
          metalness: 0.02,
          sheen: 0.55,
          sheenColor: new THREE.Color("#ffc2ae"),
          clearcoat: 0.18,
        }),
      );
      mesh.position.copy(position);
      mesh.scale.copy(scale);
      mesh.userData.structureId = structureId;
      root.add(mesh);
      decorate(mesh, structureId, warmth);
    };

    const finishModel = () => {
      fitModel(root);
      ground.position.y = new THREE.Box3().setFromObject(root).min.y + 0.01;
      placeAnchors();
      setModelVersion((value) => value + 1);
    };

    const buildStandIn = () => {
      clearRoot();
      setStandIn(true);
      structuresRef.current.forEach((structure) => {
        if (placementOf(structure.id) !== "surface" || hostsOf(structure.id).length > 0) return;
        addShell(
          structure.id,
          new THREE.Vector3(...structure.mesh.position),
          new THREE.Vector3(...structure.mesh.scale),
          structure.mesh.color,
          0.45,
        );
      });
      finishModel();
    };

    const buildSculpted = () => {
      clearRoot();
      const assembled = Boolean(modelSystemRef.current);
      const assemblyOffset: Record<string, [number, number, number]> = {
        gallbladder: [-0.02, 0.58, 0.02],
        right_kidney: [-0.08, -0.18, -0.02],
        left_kidney: [0.06, -0.1, -0.02],
      };
      let count = 0;
      structuresRef.current.forEach((structure) => {
        if (!hasSculpt(structure.id)) return;
        const organ = organForStructure(structure.id, structure.mesh);
        const shift = assembled ? assemblyOffset[structure.id] : undefined;
        const holder = new THREE.Group();
        if (!assembled) {
          holder.position.set(...structure.mesh.position);
          holder.scale.setScalar(0.38);
        } else if (shift) {
          holder.position.set(shift[0], shift[1], shift[2]);
        }
        organ.parts.forEach((part) => {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
          geometry.setAttribute("normal", new THREE.Float32BufferAttribute(part.normals, 3));
          geometry.setIndex(Array.from(part.indices));
          const color = new THREE.Color(part.color[0], part.color[1], part.color[2]);
          const mesh = new THREE.Mesh(
            geometry,
            new THREE.MeshPhysicalMaterial({
              color,
              roughness: part.role === "internal" ? 0.32 : 0.48,
              metalness: 0.02,
              sheen: part.role === "internal" ? 0.2 : 0.4,
              sheenColor: new THREE.Color("#ffc2ae"),
              clearcoat: 0.14,
              side: THREE.DoubleSide,
            }),
          );
          mesh.userData.structureId = structure.id;
          holder.add(mesh);
          remember(mesh);
          partsRef.current.push({
            mesh,
            rim: null,
            structureId: structure.id,
            role: part.role,
            baseColor: color.clone(),
          });
          count += 1;
        });
        root.add(holder);
      });
      if (!count) {
        buildStandIn();
        return;
      }
      setStandIn(false);
      finishModel();
    };

    const systemIds = modelSystemsRef.current;
    if (!systemIds.length) {
      buildSculpted();
    } else {
      // All system GLBs share the BodyParts3D body frame, so a region can combine several.
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath("/draco/gltf/");
      loader.setDRACOLoader(draco);
      const wanted = new Set(structuresRef.current.map((structure) => structure.id));
      const regional = !modelSystemRef.current;
      Promise.all(systemIds.map((systemId) => loader.loadAsync(`/models/anatomy/${systemId}.glb`)))
        .then((loaded) => {
          draco.dispose();
          if (stopped) return;
          clearRoot();
          setStandIn(false);
          loaded.forEach((gltf, index) => {
            const meshes: THREE.Mesh[] = [];
            gltf.scene.traverse((object) => {
              const mesh = object as THREE.Mesh;
              if (mesh.isMesh) meshes.push(mesh);
            });
            const warmth = systemIds[index] === "musculoskeletal" ? 0.12 : 0.46;
            meshes.forEach((mesh) => {
              const structureId = structureIdOf(mesh);
              if (regional && (!structureId || !wanted.has(structureId))) {
                mesh.removeFromParent();
                return;
              }
              if (!structureId) return;
              decorate(mesh, structureId, warmth);
            });
            root.add(gltf.scene);
          });
          if (!partsRef.current.length) {
            buildSculpted();
            return;
          }
          setModelLoaded(true);
          fitModel(root);
          ground.position.y = new THREE.Box3().setFromObject(root).min.y + 0.01;
          placeAnchors();
          addTissueMarkers();
          setModelVersion((value) => value + 1);
        })
        .catch((err) => {
          console.warn("Anatomy GLB load failed; using sculpted fallback", err);
          draco.dispose();
          if (!stopped) buildSculpted();
        });
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const project = new THREE.Vector3();
    const viewPoint = new THREE.Vector3();
    const labelWorld = new THREE.Vector3();
    let lastTime = 0;

    const draw = (now: number) => {
      if (stopped) return;
      const dt = Math.min(0.05, lastTime ? (now - lastTime) / 1000 : 0.016);
      lastTime = now;
      const width = canvas.clientWidth || 1;
      const height = canvas.clientHeight || 1;
      if (canvas.width !== Math.floor(width * Math.min(window.devicePixelRatio || 1, 2))) {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      controls.enabled = true;
      controls.update();
      if (presetAnimRef.current) {
        const amount = 1 - Math.exp(-8 * dt);
        camera.position.lerp(desiredRef.current, amount);
        controls.target.lerp(targetDesiredRef.current, amount);
        camera.lookAt(controls.target);
        const settled =
          camera.position.distanceTo(desiredRef.current) < 0.04 &&
          controls.target.distanceTo(targetDesiredRef.current) < 0.04;
        if (settled || performance.now() - animStartRef.current > 900) {
          camera.position.copy(desiredRef.current);
          controls.target.copy(targetDesiredRef.current);
          camera.lookAt(controls.target);
          presetAnimRef.current = false;
          controls.enabled = true;
          controls.update();
        }
      }
      renderer.render(scene, camera);
      camera.updateMatrixWorld();

      const visibleLayers = new Set(
        structuresRef.current
          .filter((item) => matchesLayer(item, layerRef.current, layerModeRef.current))
          .map((item) => item.id),
      );
      const pins: SurfacePin[] = [];
      let number = 1;
      structuresRef.current.forEach((structure) => {
        const ownsMesh = partsRef.current.some((part) => part.role === "shell" && part.structureId === structure.id);
        if (!layerRef.current && !ownsMesh && structure.id !== selectedRef.current) return;
        if (!visibleLayers.has(structure.id) && structure.id !== selectedRef.current) return;
        const landmark =
          (structure.id === selectedRef.current
            ? structure.landmarks.find((item) => item.id === landmarkRef.current)
            : undefined) ?? structure.landmarks[0];
        if (!landmark) return;
        const anchor = anchorsRef.current.get(landmark.id);
        if (!anchor) return;
        viewPoint.copy(anchor).applyMatrix4(camera.matrixWorldInverse);
        if (viewPoint.z > -0.05) return;
        project.copy(anchor).project(camera);
        if (project.z < -1 || project.z > 1 || Math.abs(project.x) > 1 || Math.abs(project.y) > 1) return;
        pins.push({
          id: landmark.id,
          structureId: structure.id,
          name: structure.name,
          structureName: structure.name,
          number,
          x: (project.x * 0.5 + 0.5) * width,
          y: (-project.y * 0.5 + 0.5) * height,
          markerX: 0,
          markerY: 0,
        });
        number += 1;
      });
      const organ = frameCenterRef.current;
      project.copy(organ).project(camera);
      const originX = (project.x * 0.5 + 0.5) * width;
      const originY = (-project.y * 0.5 + 0.5) * height;
      const gap = 84;
      const spatial: SpatialLabel[] = pins.map((pin) => {
        const anchor = anchorsRef.current.get(pin.id);
        let dirX = pin.x - originX;
        let dirY = pin.y - originY;
        if (anchor) {
          labelWorld.copy(anchor).sub(organ);
          if (labelWorld.lengthSq() > 1e-8) {
            labelWorld.normalize().multiplyScalar(0.7).add(anchor);
            viewPoint.copy(labelWorld).applyMatrix4(camera.matrixWorldInverse);
            if (viewPoint.z < -0.05) {
              project.copy(labelWorld).project(camera);
              dirX = (project.x * 0.5 + 0.5) * width - pin.x;
              dirY = (-project.y * 0.5 + 0.5) * height - pin.y;
            }
          }
        }
        const len = Math.hypot(dirX, dirY) || 1;
        const labelX = pin.x + (dirX / len) * gap;
        const labelY = pin.y + (dirY / len) * gap;
        return {
          id: pin.id,
          x: labelX,
          y: labelY,
          targetX: labelX,
          targetY: labelY,
          growLeft: labelX < pin.x,
        };
      });
      settleSpatialLabels(spatial, width, height);
      const poses = new Map<string, { x: number; y: number; labelX: number; labelY: number; flip: boolean }>();
      const byId = new Map(spatial.map((item) => [item.id, item]));
      pins.forEach((pin) => {
        const label = byId.get(pin.id);
        poses.set(pin.id, {
          x: pin.x,
          y: pin.y,
          labelX: label?.x ?? pin.x,
          labelY: label?.y ?? pin.y,
          flip: (label?.x ?? pin.x) < pin.x,
        });
      });
      poseRef.current = poses;
      const overlay = overlayRef.current;
      if (overlay) {
        overlay.querySelectorAll<HTMLElement>("[data-pin]").forEach((node) => {
          const pose = poses.get(node.dataset.pin || "");
          if (!pose) {
            node.style.visibility = "hidden";
            return;
          }
          node.style.visibility = "visible";
          node.style.left = `${pose.x}px`;
          node.style.top = `${pose.y}px`;
        });
        overlay.querySelectorAll<SVGLineElement>("line[data-pin-line]").forEach((line) => {
          const pose = poses.get(line.dataset.pinLine || "");
          if (!pose) {
            line.style.visibility = "hidden";
            return;
          }
          line.style.visibility = "visible";
          line.setAttribute("x1", String(pose.x));
          line.setAttribute("y1", String(pose.y));
          line.setAttribute("x2", String(pose.labelX));
          line.setAttribute("y2", String(pose.labelY));
        });
        overlay.querySelectorAll<HTMLElement>("[data-pin-label]").forEach((node) => {
          const pose = poses.get(node.dataset.pinLabel || "");
          if (!pose) return;
          node.style.left = `${pose.labelX}px`;
          node.style.top = `${pose.labelY}px`;
          node.style.transform = pose.flip ? "translate(-100%, -50%)" : "translate(0, -50%)";
        });
      }
      setLabels((current) => {
        const same =
          current.length === pins.length && current.every((pin, index) => pin.id === pins[index].id && pin.number === pins[index].number);
        return same ? current : pins;
      });
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);

    const pick = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const activeLayer = layerRef.current;
      const shells = partsRef.current.filter((part) => part.role === "shell");
      const hit = raycaster.intersectObjects(shells.map((part) => part.mesh), false)[0];
      const landmarkBest: { structureId: string; id: string; distance: number } = {
        structureId: "",
        id: "",
        distance: Number.POSITIVE_INFINITY,
      };
      structuresRef.current.forEach((structure) => {
        if (!matchesLayer(structure, activeLayer, layerModeRef.current) && structure.id !== selectedRef.current) return;
        structure.landmarks.forEach((landmark) => {
          const anchor = anchorsRef.current.get(landmark.id);
          if (!anchor) return;
          const distance = raycaster.ray.distanceToPoint(anchor);
          if (distance < 0.11 && distance < landmarkBest.distance) {
            landmarkBest.structureId = structure.id;
            landmarkBest.id = landmark.id;
            landmarkBest.distance = distance;
          }
        });
      });
      const rawId = hit ? structureIdOf(hit.object) : null;
      const meshId = rawId === "chambers" && hit ? chamberSide(hit.object, hit.point) : rawId;
      if (landmarkBest.id && (!hit || landmarkBest.distance <= 0.11)) {
        onSelect(landmarkBest.structureId, landmarkBest.id);
        return;
      }
      if (meshId && hit) {
        const covered = structuresRef.current.filter(
          (item) => matchesLayer(item, activeLayer, layerModeRef.current) && coversStructure(meshId, item.id),
        );
        const own = structuresRef.current.find((item) => item.id === meshId);
        const preferHosted = Boolean(activeLayer && own && !matchesLayer(own, activeLayer, layerModeRef.current));
        let chosen = (preferHosted ? covered.find((item) => item.id !== meshId) : own) ?? covered[0] ?? own;
        let nearest = chosen?.landmarks[0]?.id ?? null;
        if (chosen) {
          let best = Number.POSITIVE_INFINITY;
          const pool = preferHosted && covered.length ? covered : [chosen];
          pool.forEach((item) => {
            item.landmarks.forEach((landmark) => {
              const anchor = anchorsRef.current.get(landmark.id);
              if (!anchor) return;
              const distance = anchor.distanceTo(hit.point);
              if (distance < best) {
                best = distance;
                nearest = landmark.id;
                chosen = item;
              }
            });
          });
        }
        onSelect(chosen?.id ?? meshId, nearest);
        return;
      }
      onSelect(null, null);
    };
    canvas.dataset.pick = "ready";
    const onPointerUp = (event: PointerEvent) => {
      if (!dragRef.current.moved && event.button === 0) pick(event.clientX, event.clientY);
    };
    const onPointerDown = (event: PointerEvent) => {
      dragRef.current = { x: event.clientX, y: event.clientY, moved: false };
      presetAnimRef.current = false;
      controls.enabled = true;
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons === 0) return;
      if (!dragRef.current.moved && Math.abs(event.clientX - dragRef.current.x) + Math.abs(event.clientY - dragRef.current.y) > 5) {
        dragRef.current.moved = true;
        setPresetId(null);
      }
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);

    return () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      controls.removeEventListener("start", stopFraming);
      controls.dispose();
      partsRef.current = [];
      disposables.forEach((item) => {
        item.geometry?.dispose();
        const materials = Array.isArray(item.material) ? item.material : item.material ? [item.material] : [];
        materials.forEach((material) => material.dispose());
      });
      environment.dispose();
      pmrem.dispose();
      room.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          materials.forEach((material) => material.dispose());
        }
      });
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      renderer.dispose();
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [structureKey, modelSystemsKey]);

  useEffect(() => {
    const activeLayer = layer;
    partsRef.current.forEach((part) => {
      const emphasized = partShown(part.structureId, activeLayer, structuresRef.current, layerModeRef.current);
      const selected = partSelected(part.structureId, selectedId);
      const material = part.mesh.material as THREE.MeshPhysicalMaterial;
      material.color.copy(part.baseColor);
      if (part.role === "internal") {
        part.mesh.visible = peekInside && (emphasized || selected || !activeLayer);
        material.transparent = false;
        material.opacity = 1;
        material.depthWrite = true;
        material.emissive.set(selected ? 0xffb089 : 0x000000);
        material.emissiveIntensity = selected ? 0.62 : 0;
        material.needsUpdate = true;
        return;
      }
      const context = Boolean(activeLayer) && !emphasized && !selected;
      // Tissue filters hide other layers hard so students can study one system at a time.
      if (context && !peekInside) {
        part.mesh.visible = false;
        if (part.rim) part.rim.visible = false;
        return;
      }
      part.mesh.visible = true;
      if (peekInside) {
        material.transparent = true;
        material.opacity = selected ? 0.55 : deepFocus && !selected ? 0.1 : context ? 0.08 : 0.28;
        material.depthWrite = false;
      } else if (selectedId && !selected) {
        material.transparent = true;
        material.opacity = 0.45;
        material.depthWrite = true;
        material.color.multiplyScalar(0.85);
      } else {
        material.transparent = false;
        material.opacity = 1;
        material.depthWrite = true;
        if (emphasized && activeLayer === "Muscles") material.sheen = Math.max(material.sheen || 0, 0.75);
      }
      if (ENCLOSING_STRUCTURES.has(part.structureId) && !selected) {
        material.transparent = true;
        material.opacity = Math.min(material.opacity, 0.2);
        material.depthWrite = false;
      }
      if (selected) {
        material.emissive.setHex(0xffb089);
        material.emissiveIntensity = 0.62;
      } else if (emphasized && activeLayer === "Nerves") {
        material.emissive.setHex(0x8a6a00);
        material.emissiveIntensity = 0.22;
      } else if (emphasized && activeLayer === "Vessels") {
        material.emissive.copy(part.baseColor);
        material.emissiveIntensity = 0.18;
      } else {
        material.emissive.setHex(0x000000);
        material.emissiveIntensity = 0;
      }
      material.needsUpdate = true;
      if (part.rim) part.rim.visible = selected && !peekInside;
    });
    const controls = controlsRef.current;
    if (controls && !presetAnimRef.current) controls.enabled = true;
  }, [peekInside, deepFocus, selectedId, layer, modelVersion, structureKey]);

  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !partsRef.current.length) return;
    const box = shellBounds(partsRef.current, layer, structuresRef.current, layerModeRef.current);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const offset = camera.position.clone().sub(controls.target);
    const radiusNow = Math.max(offset.length(), 0.001);
    const yaw = Math.atan2(offset.x, offset.z);
    const pitch = Math.asin(THREE.MathUtils.clamp(offset.y / radiusNow, -1, 1));
    const radius = fittedRadius(box, radiusRef.current);
    frameCenterRef.current.copy(center);
    targetDesiredRef.current.copy(center);
    yawRef.current = yaw;
    pitchRef.current = pitch;
    radiusRef.current = radius;
    const eye = cameraBasis(yaw, pitch, radius, [center.x, center.y, center.z]).eye;
    desiredRef.current.set(eye[0], eye[1], eye[2]);
    animStartRef.current = performance.now();
    presetAnimRef.current = true;
  }, [layer, modelVersion, structureKey]);

  const applyPreset = (preset: (typeof CAMERA_PRESETS)[number]) => {
    const whole = preset.id === "reset" || !layerRef.current;
    const box = shellBounds(
      partsRef.current,
      whole ? null : layerRef.current,
      structuresRef.current,
      layerModeRef.current,
    );
    const center = box.isEmpty() ? frameCenterRef.current.clone() : box.getCenter(new THREE.Vector3());
    const radius = preset.id === "reset" ? Math.max(fittedRadius(box, STUDIO_CAMERA.radius), 2.2) : fittedRadius(box, radiusRef.current);
    frameCenterRef.current.copy(center);
    targetDesiredRef.current.copy(center);
    yawRef.current = preset.yaw;
    pitchRef.current = preset.pitch;
    radiusRef.current = radius;
    const eye = cameraBasis(preset.yaw, preset.pitch, radius, [center.x, center.y, center.z]).eye;
    desiredRef.current.set(eye[0], eye[1], eye[2]);
    animStartRef.current = performance.now();
    presetAnimRef.current = true;
    setPresetId(preset.id);
  };

  const pillVisible = (pin: SurfacePin) => {
    if (spotter) return false;
    if (showAllLabels) return true;
    return landmarkId === pin.id;
  };

  return (
    <div
      className="relative h-full w-full min-w-0 overflow-hidden"
      style={{ background: "radial-gradient(ellipse at 50% 42%, #547896 0%, #1b3348 48%, #081018 100%)", touchAction: "none" }}
    >
      <canvas
        ref={canvasRef}
        aria-label="Anatomy model"
        className="h-full w-full touch-none"
        style={{ touchAction: "none" }}
      />
      {unavailable ? (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <p className="max-w-sm text-center text-sm leading-6 text-white">
            3D view is unavailable in this browser. The anatomical reference and tutor still work.
          </p>
        </div>
      ) : (
        <>
          {standIn && (
            <p className="pointer-events-none absolute left-2 top-2 z-20 max-w-[14rem] text-[11px] leading-4 text-white/80">
              {modelSystemId
                ? "Simplified stand-in. The reference and tutor still work."
                : "Simplified schematic. The reference and tutor still work."}
            </p>
          )}
          {modelLoaded && (
            <p className="pointer-events-none absolute bottom-[4.75rem] right-3 z-20 max-w-[16rem] text-right text-[10px] leading-3 text-white/55">
              {["BodyParts3D, © DBCLS (CC BY 4.0)", ...new Set(modelSystems.flatMap((id) => MODEL_CREDITS[id] ?? []))].join(" · ")}
            </p>
          )}
          {!spotter && (
            <div ref={overlayRef} className="pointer-events-none absolute inset-0">
              <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
                {labels.filter(pillVisible).map((pin) => {
                  const pose = poseRef.current.get(pin.id);
                  return (
                    <line
                      key={pin.id}
                      data-pin-line={pin.id}
                      x1={pose?.x ?? pin.x}
                      y1={pose?.y ?? pin.y}
                      x2={pose?.labelX ?? pin.x}
                      y2={pose?.labelY ?? pin.y}
                      stroke="rgba(255,255,255,0.78)"
                      strokeWidth="1"
                    />
                  );
                })}
              </svg>
              {labels.map((pin) => {
                const pose = poseRef.current.get(pin.id);
                const active = landmarkId === pin.id || selectedId === pin.structureId;
                const showPill = pillVisible(pin);
                const flip = pose?.flip ?? (pose?.labelX ?? pin.x) < pin.x;
                return (
                  <React.Fragment key={pin.id}>
                    <button
                      type="button"
                      data-pin={pin.id}
                      className={[
                        "pointer-events-auto absolute z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[10px] font-bold shadow-sm ring-1 ring-black/15",
                        active ? "bg-[var(--sp-action)] text-white" : "bg-white text-[#0B1E3F]",
                      ].join(" ")}
                      style={{ left: pose?.x ?? pin.x, top: pose?.y ?? pin.y }}
                      aria-label={pin.name}
                      onMouseEnter={() => setHoveredId(pin.id)}
                      onMouseLeave={() => setHoveredId((current) => (current === pin.id ? null : current))}
                      onFocus={() => setHoveredId(pin.id)}
                      onBlur={() => setHoveredId((current) => (current === pin.id ? null : current))}
                      onClick={() => onSelect(pin.structureId, pin.id)}
                    >
                      {pin.number}
                    </button>
                    {showPill && (
                      <button
                        type="button"
                        data-pin-label={pin.id}
                        className={[
                          "pointer-events-auto absolute z-10 max-w-[10rem] truncate rounded-full px-2 py-1 text-left text-xs font-semibold shadow-sm",
                          active ? "bg-[var(--sp-action)] text-white" : "bg-white/95 text-[#0B1E3F]",
                        ].join(" ")}
                        style={{
                          left: pose?.labelX ?? pin.x,
                          top: pose?.labelY ?? pin.y,
                          transform: flip ? "translate(-100%, -50%)" : "translate(0, -50%)",
                        }}
                        onMouseEnter={() => setHoveredId(pin.id)}
                        onMouseLeave={() => setHoveredId((current) => (current === pin.id ? null : current))}
                        onClick={() => onSelect(pin.structureId, pin.id)}
                      >
                        {pin.structureName}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex max-w-full flex-wrap items-end gap-1 p-2">
            <div className="pointer-events-auto flex min-w-0 flex-1 flex-wrap gap-1" role="group" aria-label="Camera orientation">
              {CAMERA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={presetId === preset.id ? hudButtonOn : hudButton}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="pointer-events-auto flex max-w-full flex-wrap justify-end gap-1">
              <button
                type="button"
                className={peekInside ? hudButtonOn : hudButton}
                aria-pressed={peekInside}
                onClick={() => setXray((value) => !value)}
              >
                X-Ray / Internal View
              </button>
              <button
                type="button"
                className={showAllLabels ? hudButtonOn : hudButton}
                aria-pressed={showAllLabels}
                onClick={() => setShowAllLabels((value) => !value)}
              >
                Show All Labels
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default AnatomyViewport;
