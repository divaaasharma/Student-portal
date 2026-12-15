/** Which atlas structures can be clicked in the 3D view. */

export type AnatomyPlacement = "surface" | "approximate" | "list";

/** No everyday pin. An X-Ray pin may show an approximate position. */
export const APPROXIMATE_STRUCTURES = new Set([
  "tricuspid_valve",
  "mitral_valve",
  "aortic_valve",
  "pulmonary_valve",
  "sinuatrial_node",
  "atrioventricular_node",
  "atrioventricular_bundle",
  "coronary_sinus",
  "right_coronary_artery",
  "anterior_interventricular_artery",
  "circumflex_artery",
  "left_coronary_artery",
  "posterior_descending_artery",
  "great_cardiac_vein",
  "right_bundle_branch",
  "left_bundle_branch",
  "purkinje_fibers",
  "chordae_tendineae",
  "lv_papillary_muscles",
  "rv_papillary_muscles",
  "moderator_band",
  "mitral_annulus",
  "aortic_sinuses",
  "fossa_ovalis",
  "crista_terminalis",
  "triangle_of_koch",
  "infundibulum",
  "left_ventricular_outflow",
  "interventricular_septum",
  "interatrial_septum",
  "pulmonary_vein_openings",
  "caval_openings",
  "coronary_sinus_opening",
  // CBD has no leftover mesh once right/left/common hepatic ducts are claimed.
  "bile_duct",
  // Soft-tissue items that still lack their own mesh in the shipped GLB.
  "intervertebral_ligaments",
  "sciatic_nerve",
  "femoral_nerve",
  // Bronchopulmonary segments pin onto their parent lobe (HRA ships lobe aggregates).
  "right_apical_segment",
  "right_posterior_segment",
  "right_anterior_segment",
  "right_lateral_segment",
  "right_medial_segment",
  "right_superior_segment",
  "right_medial_basal_segment",
  "right_anterior_basal_segment",
  "right_lateral_basal_segment",
  "right_posterior_basal_segment",
  "left_apical_segment",
  "left_posterior_segment",
  "left_anterior_segment",
  "left_lingula_superior_segment",
  "left_lingula_inferior_segment",
  "left_superior_segment",
  "left_medial_basal_segment",
  "left_anterior_basal_segment",
  "left_lateral_basal_segment",
  "left_posterior_basal_segment",
  // Couinaud segments pin onto lobe meshes (BodyParts3D ships lobe aggregates).
  "hepatic_segment_1",
  "hepatic_segment_2",
  "hepatic_segment_3",
  "hepatic_segment_4",
  "hepatic_segment_5",
  "hepatic_segment_6",
  "hepatic_segment_7",
  "hepatic_segment_8",
]);

/**
 * Reference list only. There is no single point on a mesh in the local model.
 * Heart wall layers, some liver ducts, and digestive parts without a named
 * mesh stay here. Soft tissue that ships in musculoskeletal.glb is surface.
 */
export const LIST_ONLY_STRUCTURES = new Set([
  "pericardium",
  "endocardium",
  "myocardium",
  "epicardium",
  "left_atrial_appendage",
  "left_atrial_posterior_wall",
  "right_atrial_appendage",
  "left_ventricular_apex",
  "left_ventricular_walls",
  "right_ventricular_inflow",
  "fibrous_pericardium",
  "transverse_pericardial_sinus",
  "oblique_pericardial_sinus",
  "bronchopulmonary_segments",
  "costodiaphragmatic_recess",
  "hepatic_segments",
  // No digestive mesh is shipped, so none of these is pinned.
  "oral_cavity",
  "pharynx",
  "salivary_glands",
  "oesophagus",
  "abdominal_oesophagus",
  "stomach",
  "pylorus",
  "duodenum",
  "jejunum",
  "ileum",
  "ileocaecal_valve",
  "caecum",
  "appendix",
  "ascending_colon",
  "transverse_colon",
  "descending_colon",
  "sigmoid_colon",
  "pancreas",
  "rectum",
  "anal_canal",
  "peritoneum",
  "greater_omentum",
  "lesser_omentum",
  "mesentery",
]);

/**
 * Meshes that can carry a structure that is not itself a named part of the model.
 * `chambers` is the heart mesh. `left_ventricle` is the stand-in sphere used when that mesh is absent.
 */
export const STRUCTURE_HOSTS: Record<string, readonly string[]> = {
  sciatic_nerve: ["hip_joint"],
  femoral_nerve: ["hip_joint"],
  intervertebral_ligaments: ["lumbar_spine", "intervertebral_discs"],
  right_atrium: ["chambers", "right_ventricle", "left_ventricle"],
  left_atrium: ["chambers", "left_ventricle"],
  tricuspid_valve: ["chambers", "right_ventricle"],
  mitral_valve: ["chambers", "left_ventricle"],
  aortic_valve: ["chambers", "left_ventricle"],
  pulmonary_valve: ["chambers", "right_ventricle"],
  right_coronary_artery: ["chambers", "right_ventricle"],
  anterior_interventricular_artery: ["chambers", "left_ventricle"],
  circumflex_artery: ["chambers", "left_ventricle"],
  coronary_sinus: ["chambers", "left_ventricle"],
  sinuatrial_node: ["chambers", "right_ventricle", "right_atrium"],
  atrioventricular_node: ["chambers", "right_ventricle", "right_atrium"],
  atrioventricular_bundle: ["chambers", "left_ventricle"],
  endocardium: ["chambers", "left_ventricle", "right_ventricle", "left_atrium", "right_atrium"],
  myocardium: ["chambers", "left_ventricle", "right_ventricle"],
  epicardium: ["chambers", "left_ventricle", "pericardium"],
  left_atrial_appendage: ["chambers", "left_atrium", "left_ventricle"],
  left_atrial_posterior_wall: ["chambers", "left_atrium", "left_ventricle"],
  pulmonary_vein_openings: ["chambers", "left_atrium", "left_ventricle"],
  interatrial_septum: ["chambers", "left_atrium", "right_atrium", "left_ventricle"],
  fossa_ovalis: ["chambers", "right_atrium", "right_ventricle"],
  right_atrial_appendage: ["chambers", "right_atrium", "right_ventricle"],
  crista_terminalis: ["chambers", "right_atrium", "right_ventricle"],
  caval_openings: ["chambers", "right_atrium", "right_ventricle"],
  coronary_sinus_opening: ["chambers", "right_atrium", "right_ventricle"],
  triangle_of_koch: ["chambers", "right_atrium", "right_ventricle"],
  left_ventricular_apex: ["chambers", "left_ventricle"],
  left_ventricular_walls: ["chambers", "left_ventricle"],
  lv_papillary_muscles: ["chambers", "left_ventricle"],
  chordae_tendineae: ["chambers", "left_ventricle", "right_ventricle"],
  interventricular_septum: ["chambers", "left_ventricle", "right_ventricle"],
  left_ventricular_outflow: ["chambers", "left_ventricle"],
  right_ventricular_inflow: ["chambers", "right_ventricle"],
  moderator_band: ["chambers", "right_ventricle"],
  infundibulum: ["chambers", "right_ventricle"],
  rv_papillary_muscles: ["chambers", "right_ventricle"],
  mitral_annulus: ["chambers", "left_ventricle"],
  aortic_sinuses: ["chambers", "left_ventricle", "aortic_arch"],
  left_coronary_artery: ["chambers", "left_ventricle"],
  posterior_descending_artery: ["chambers", "right_ventricle", "left_ventricle"],
  great_cardiac_vein: ["chambers", "left_ventricle"],
  right_bundle_branch: ["chambers", "right_ventricle", "left_ventricle"],
  left_bundle_branch: ["chambers", "left_ventricle"],
  purkinje_fibers: ["chambers", "left_ventricle", "right_ventricle"],
  fibrous_pericardium: ["pericardium", "chambers", "left_ventricle"],
  transverse_pericardial_sinus: ["pericardium", "chambers", "left_ventricle"],
  oblique_pericardial_sinus: ["pericardium", "chambers", "left_atrium", "left_ventricle"],
  right_oblique_fissure: ["right_upper_lobe", "right_middle_lobe", "right_lower_lobe"],
  horizontal_fissure: ["right_upper_lobe", "right_middle_lobe"],
  left_oblique_fissure: ["left_upper_lobe", "left_lower_lobe"],
  right_apical_segment: ["right_upper_lobe"],
  right_posterior_segment: ["right_upper_lobe"],
  right_anterior_segment: ["right_upper_lobe"],
  right_lateral_segment: ["right_middle_lobe"],
  right_medial_segment: ["right_middle_lobe"],
  right_superior_segment: ["right_lower_lobe"],
  right_medial_basal_segment: ["right_lower_lobe"],
  right_anterior_basal_segment: ["right_lower_lobe"],
  right_lateral_basal_segment: ["right_lower_lobe"],
  right_posterior_basal_segment: ["right_lower_lobe"],
  left_apical_segment: ["left_upper_lobe"],
  left_posterior_segment: ["left_upper_lobe"],
  left_anterior_segment: ["left_upper_lobe"],
  left_lingula_superior_segment: ["left_upper_lobe"],
  left_lingula_inferior_segment: ["left_upper_lobe"],
  left_superior_segment: ["left_lower_lobe"],
  left_medial_basal_segment: ["left_lower_lobe"],
  left_anterior_basal_segment: ["left_lower_lobe"],
  left_lateral_basal_segment: ["left_lower_lobe"],
  left_posterior_basal_segment: ["left_lower_lobe"],
  renal_hilum: ["right_kidney", "left_kidney"],
  bile_duct: ["common_hepatic_duct", "right_hepatic_duct", "left_hepatic_duct", "liver"],
  hepatic_segment_1: ["caudate_lobe", "liver"],
  hepatic_segment_2: ["left_liver_lobe", "liver"],
  hepatic_segment_3: ["left_liver_lobe", "liver"],
  hepatic_segment_4: ["left_liver_lobe", "liver"],
  hepatic_segment_5: ["right_liver_lobe", "liver"],
  hepatic_segment_6: ["right_liver_lobe", "liver"],
  hepatic_segment_7: ["right_liver_lobe", "liver"],
  hepatic_segment_8: ["right_liver_lobe", "liver"],
};

export function placementOf(structureId: string): AnatomyPlacement {
  if (LIST_ONLY_STRUCTURES.has(structureId)) return "list";
  if (APPROXIMATE_STRUCTURES.has(structureId)) return "approximate";
  return "surface";
}

export function hostsOf(structureId: string): readonly string[] {
  return STRUCTURE_HOSTS[structureId] ?? [];
}

export function parentIdOf(structure: { parent_id?: string } | null | undefined): string {
  return (structure?.parent_id || "").trim();
}

export function childrenOf<T extends { id: string; parent_id?: string; name: string; layer: string }>(
  structures: T[],
  parentId: string | null | undefined,
): T[] {
  if (!parentId) return [];
  return structures.filter((item) => parentIdOf(item) === parentId);
}

export function rootStructures<T extends { parent_id?: string }>(structures: T[]): T[] {
  return structures.filter((item) => !parentIdOf(item));
}

const HEART_CHAMBERS = new Set(["left_atrium", "right_atrium", "left_ventricle", "right_ventricle"]);
const HEART_WALL_LAYERS = ["endocardium", "myocardium", "epicardium"] as const;

/** Children of a structure, plus shared heart wall layers when a chamber is open. */
export function deepPartsFor<T extends { id: string; parent_id?: string; name: string; layer: string }>(
  structures: T[],
  selectedId: string | null | undefined,
): T[] {
  if (!selectedId) return [];
  const byId = new Map(structures.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const parts: T[] = [];
  const push = (id: string) => {
    if (seen.has(id) || id === selectedId) return;
    const row = byId.get(id);
    if (!row) return;
    seen.add(id);
    parts.push(row);
  };
  childrenOf(structures, selectedId).forEach((item) => push(item.id));
  if (HEART_CHAMBERS.has(selectedId)) {
    HEART_WALL_LAYERS.forEach((id) => push(id));
  }
  if (selectedId === "pericardium") {
    ["epicardium", "fibrous_pericardium", "transverse_pericardial_sinus", "oblique_pericardial_sinus"].forEach(push);
  }
  if (selectedId === "atrioventricular_bundle") {
    ["right_bundle_branch", "left_bundle_branch", "purkinje_fibers"].forEach(push);
  }
  if (selectedId === "cerebrum") {
    [
      "frontal_lobe",
      "parietal_lobe",
      "temporal_lobe",
      "occipital_lobe",
      "insula",
      "cingulate_gyrus",
      "precentral_gyrus",
      "postcentral_gyrus",
      "lateral_ventricle",
      "corpus_callosum",
      "internal_capsule",
      "caudate_nucleus",
      "lentiform_nucleus",
      "thalamus",
      "hippocampus",
      "amygdala",
    ].forEach(push);
  }
  if (selectedId === "midbrain") {
    ["cerebral_aqueduct", "midbrain_tectum", "cerebral_peduncle"].forEach(push);
  }
  if (selectedId === "circle_of_willis") {
    ["basilar_artery", "middle_cerebral_artery", "anterior_cerebral_artery", "posterior_cerebral_artery", "communicating_arteries"].forEach(push);
  }
  if (selectedId === "right_lung") {
    [
      "right_upper_lobe",
      "right_middle_lobe",
      "right_lower_lobe",
      "right_hilum",
      "right_oblique_fissure",
      "horizontal_fissure",
      "right_pleura",
    ].forEach(push);
  }
  if (selectedId === "left_lung") {
    ["left_upper_lobe", "left_lower_lobe", "left_hilum", "left_oblique_fissure", "left_pleura"].forEach(push);
  }
  if (selectedId === "right_upper_lobe") {
    ["right_apical_segment", "right_posterior_segment", "right_anterior_segment", "horizontal_fissure", "right_oblique_fissure"].forEach(push);
  }
  if (selectedId === "right_middle_lobe") {
    ["right_lateral_segment", "right_medial_segment", "horizontal_fissure", "right_oblique_fissure"].forEach(push);
  }
  if (selectedId === "right_lower_lobe") {
    [
      "right_superior_segment",
      "right_medial_basal_segment",
      "right_anterior_basal_segment",
      "right_lateral_basal_segment",
      "right_posterior_basal_segment",
      "right_oblique_fissure",
    ].forEach(push);
  }
  if (selectedId === "left_upper_lobe") {
    [
      "left_apical_segment",
      "left_posterior_segment",
      "left_anterior_segment",
      "left_lingula_superior_segment",
      "left_lingula_inferior_segment",
      "left_oblique_fissure",
    ].forEach(push);
  }
  if (selectedId === "left_lower_lobe") {
    [
      "left_superior_segment",
      "left_medial_basal_segment",
      "left_anterior_basal_segment",
      "left_lateral_basal_segment",
      "left_posterior_basal_segment",
      "left_oblique_fissure",
    ].forEach(push);
  }
  if (selectedId === "trachea" || selectedId === "bronchi") {
    [
      "right_superior_lobar_bronchus",
      "right_intermediate_bronchus",
      "right_middle_lobar_bronchus",
      "right_lower_lobar_bronchus",
      "left_superior_lobar_bronchus",
      "left_lingular_bronchus",
      "left_inferior_lobar_bronchus",
      "segmental_bronchi",
    ].forEach(push);
  }
  if (selectedId === "liver") {
    [
      "right_liver_lobe",
      "left_liver_lobe",
      "caudate_lobe",
      "gallbladder",
      "portal_vein",
      "hepatic_artery_proper",
      "common_hepatic_duct",
      "bile_duct",
      "right_hepatic_vein",
      "middle_hepatic_vein",
      "left_hepatic_vein",
      "hepatic_segments",
    ].forEach(push);
  }
  if (selectedId === "right_liver_lobe") {
    ["hepatic_segment_5", "hepatic_segment_6", "hepatic_segment_7", "hepatic_segment_8", "right_hepatic_vein"].forEach(push);
  }
  if (selectedId === "left_liver_lobe") {
    ["hepatic_segment_2", "hepatic_segment_3", "hepatic_segment_4", "left_hepatic_vein"].forEach(push);
  }
  if (selectedId === "caudate_lobe") {
    ["hepatic_segment_1"].forEach(push);
  }
  if (selectedId === "right_kidney") {
    ["renal_hilum", "right_renal_artery", "right_renal_vein", "right_ureter", "right_adrenal"].forEach(push);
  }
  if (selectedId === "left_kidney") {
    ["renal_hilum", "left_renal_artery", "left_renal_vein", "left_ureter", "left_adrenal"].forEach(push);
  }
  if (selectedId === "gallbladder") {
    ["cystic_duct", "common_hepatic_duct", "bile_duct"].forEach(push);
  }
  return parts;
}

export function breadcrumbOf<T extends { id: string; name: string; parent_id?: string }>(
  structures: T[],
  selectedId: string | null,
): T[] {
  if (!selectedId) return [];
  const byId = new Map(structures.map((item) => [item.id, item]));
  const chain: T[] = [];
  let current = byId.get(selectedId);
  const guard = new Set<string>();
  while (current && !guard.has(current.id)) {
    chain.unshift(current);
    guard.add(current.id);
    const parent = parentIdOf(current);
    current = parent ? byId.get(parent) : undefined;
  }
  return chain;
}

export interface AnatomyDescription {
  title: string;
  context: string;
  role: string;
  related: string[];
}

type DescribableStructure = {
  id: string;
  name: string;
  layer: string;
  location: string;
  summary: string;
  parent_id?: string;
  landmarks: { id: string; name: string }[];
};

/** Name, parent system and layer, role or location, and the nearby sub-parts for the open detail. */
export function describePart(
  structures: DescribableStructure[],
  selectedId: string | null,
  landmarkId: string | null,
  systemTitle: string,
): AnatomyDescription | null {
  if (!selectedId) return null;
  const structure = structures.find((item) => item.id === selectedId);
  if (!structure) return null;
  const landmark = structure.landmarks.find((item) => item.id === landmarkId);
  const title = landmark && landmark.name !== structure.name ? `${structure.name} · ${landmark.name}` : structure.name;
  const parent = structures.find((item) => item.id === parentIdOf(structure));
  const context = [systemTitle.trim(), parent?.name, structure.layer.trim()].filter(Boolean).join(" · ");
  const role = (structure.location || structure.summary || "").trim();
  const names: string[] = [];
  const push = (name: string | undefined) => {
    const trimmed = name?.trim();
    if (!trimmed || trimmed === landmark?.name || trimmed === structure.name || names.includes(trimmed)) return;
    names.push(trimmed);
  };
  structure.landmarks.forEach((item) => push(item.name));
  childrenOf(structures, structure.id).forEach((item) => push(item.name));
  structures.forEach((item) => {
    if (item.id === structure.id) return;
    const linked = hostsOf(item.id).includes(structure.id) || hostsOf(structure.id).includes(item.id);
    if (linked) push(item.name);
  });
  structures.forEach((item) => {
    if (item.id !== structure.id && item.layer === structure.layer) push(item.name);
  });
  return { title, context, role, related: names.slice(0, 8) };
}

export function partCovers(partId: string, structureId: string): boolean {
  if (partId === structureId) return true;
  const hosts = hostsOf(structureId);
  if (hosts.includes(partId)) return true;
  const heart = partId === "chambers" || hosts.includes("chambers");
  if (partId === "chambers" && (structureId === "left_ventricle" || structureId === "right_ventricle" || hosts.includes("left_ventricle") || hosts.includes("right_ventricle"))) {
    return true;
  }
  if ((partId === "left_ventricle" || partId === "right_ventricle") && heart && hosts.includes("chambers")) return true;
  return false;
}

/** Spotter questions are landmarks on structures the student can click without turning X-Ray on. */
export function spotterStructures<T extends { id: string }>(structures: T[]): T[] {
  return structures.filter((structure) => placementOf(structure.id) === "surface");
}
