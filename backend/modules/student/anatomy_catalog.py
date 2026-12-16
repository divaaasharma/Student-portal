"""Static anatomy atlas for the student studio. Reference text is served without a model call."""

from __future__ import annotations

import logging
import re
from datetime import date

SYSTEM_IDS = (
    "cardiovascular",
    "cns",
    "respiratory",
    "musculoskeletal",
    "renal_hepatobiliary",
    "digestive",
)


def _landmark(landmark_id: str, name: str, position: tuple[float, float, float]) -> dict:
    return {"id": landmark_id, "name": name, "position": [float(v) for v in position]}


# `layer` stays on each system's original pair so older clients keep working.
# `tissue` is what the studio uses to isolate bones, ligaments, muscles, vessels, and nerves.
logger = logging.getLogger(__name__)

REGION_IDS = (
    "upper_limb",
    "lower_limb",
    "thorax",
    "abdomen",
    "pelvis_perineum",
    "head_neck",
    "back",
    "general",
)
REGION_TITLES = {
    "upper_limb": "Upper limb",
    "lower_limb": "Lower limb",
    "thorax": "Thorax",
    "abdomen": "Abdomen",
    "pelvis_perineum": "Pelvis and perineum",
    "head_neck": "Head and neck",
    "back": "Back",
    "general": "General",
}
EXAM_TAGS = frozenset({"MBBS", "NEET-PG", "USMLE"})
REVIEW_STATUSES = frozenset({"draft", "reviewed"})
CBME_CODE = re.compile(r"^AN \d{1,3}\.\d{1,2}$")
MUSCLE_DETAIL_KEYS = ("origin", "insertion", "nerve_supply", "blood_supply", "action", "clinical_note")
NERVE_DETAIL_KEYS = ("roots", "course", "branches", "territory", "injury_effect")
VESSEL_DETAIL_KEYS = ("origin", "course", "branches", "territory", "anastomoses")
SOURCE_KEYS = ("work", "locator")

# Limb vessels and nerves stay with that limb. Great vessels and the diaphragm
# stay with the thorax. The spine and its muscles and ligaments stay with the back.
# Trachea, vagus, and phrenic cross regions and stay general.
REGION_BY_ID = {
    "left_ventricle": "thorax",
    "right_ventricle": "thorax",
    "aortic_arch": "thorax",
    "pulmonary_trunk": "thorax",
    "cerebrum": "head_neck",
    "cerebellum": "head_neck",
    "midbrain": "head_neck",
    "medulla": "head_neck",
    "trachea": "general",
    "bronchi": "thorax",
    "right_lung": "thorax",
    "left_lung": "thorax",
    "cervical_spine": "back",
    "lumbar_spine": "back",
    "glenohumeral_joint": "upper_limb",
    "hip_joint": "lower_limb",
    "acl": "lower_limb",
    "pcl": "lower_limb",
    "mcl": "lower_limb",
    "lcl": "lower_limb",
    "rotator_cuff_tendons": "upper_limb",
    "intervertebral_ligaments": "back",
    "biceps_brachii": "upper_limb",
    "deltoid": "upper_limb",
    "quadriceps_femoris": "lower_limb",
    "diaphragm": "thorax",
    "paraspinal_muscles": "back",
    "femoral_artery": "lower_limb",
    "femoral_vein": "lower_limb",
    "brachial_artery": "upper_limb",
    "brachial_vein": "upper_limb",
    "median_nerve": "upper_limb",
    "ulnar_nerve": "upper_limb",
    "radial_nerve": "upper_limb",
    "sciatic_nerve": "lower_limb",
    "vagus_nerve": "general",
    "phrenic_nerve": "general",
    "right_atrium": "thorax",
    "left_atrium": "thorax",
    "tricuspid_valve": "thorax",
    "mitral_valve": "thorax",
    "aortic_valve": "thorax",
    "pulmonary_valve": "thorax",
    "pericardium": "thorax",
    "sinuatrial_node": "thorax",
    "atrioventricular_node": "thorax",
    "atrioventricular_bundle": "thorax",
    "right_coronary_artery": "thorax",
    "anterior_interventricular_artery": "thorax",
    "circumflex_artery": "thorax",
    "coronary_sinus": "thorax",
    "endocardium": "thorax",
    "myocardium": "thorax",
    "epicardium": "thorax",
    "left_atrial_appendage": "thorax",
    "left_atrial_posterior_wall": "thorax",
    "pulmonary_vein_openings": "thorax",
    "interatrial_septum": "thorax",
    "fossa_ovalis": "thorax",
    "right_atrial_appendage": "thorax",
    "crista_terminalis": "thorax",
    "caval_openings": "thorax",
    "coronary_sinus_opening": "thorax",
    "triangle_of_koch": "thorax",
    "left_ventricular_apex": "thorax",
    "left_ventricular_walls": "thorax",
    "lv_papillary_muscles": "thorax",
    "chordae_tendineae": "thorax",
    "interventricular_septum": "thorax",
    "left_ventricular_outflow": "thorax",
    "right_ventricular_inflow": "thorax",
    "moderator_band": "thorax",
    "infundibulum": "thorax",
    "rv_papillary_muscles": "thorax",
    "mitral_annulus": "thorax",
    "aortic_sinuses": "thorax",
    "left_coronary_artery": "thorax",
    "posterior_descending_artery": "thorax",
    "great_cardiac_vein": "thorax",
    "right_bundle_branch": "thorax",
    "left_bundle_branch": "thorax",
    "purkinje_fibers": "thorax",
    "fibrous_pericardium": "thorax",
    "transverse_pericardial_sinus": "thorax",
    "oblique_pericardial_sinus": "thorax",
    "right_upper_lobe": "thorax",
    "right_middle_lobe": "thorax",
    "right_lower_lobe": "thorax",
    "left_upper_lobe": "thorax",
    "left_lower_lobe": "thorax",
    "right_oblique_fissure": "thorax",
    "horizontal_fissure": "thorax",
    "left_oblique_fissure": "thorax",
    "costodiaphragmatic_recess": "thorax",
    "bronchopulmonary_segments": "thorax",
    "frontal_lobe": "head_neck",
    "parietal_lobe": "head_neck",
    "temporal_lobe": "head_neck",
    "occipital_lobe": "head_neck",
    "lateral_ventricle": "head_neck",
    "third_ventricle": "head_neck",
    "fourth_ventricle": "head_neck",
    "caudate_nucleus": "head_neck",
    "lentiform_nucleus": "head_neck",
    "pons": "head_neck",
    "circle_of_willis": "head_neck",
    "renal_hilum": "abdomen",
    "hepatic_segments": "abdomen",
    "hepatic_artery_proper": "abdomen",
    "portal_vein": "abdomen",
    "common_hepatic_duct": "abdomen",
    "cystic_duct": "abdomen",
    "bile_duct": "abdomen",
    "brachial_plexus": "upper_limb",
    "femoral_nerve": "lower_limb",
    "tibia": "lower_limb",
    "fibula": "lower_limb",
    "skull": "head_neck",
    "mandible": "head_neck",
    "hyoid": "head_neck",
    "thoracic_spine": "back",
    "sacrum": "pelvis_perineum",
    "ribs": "thorax",
    "sternum": "thorax",
    "clavicle": "upper_limb",
    "radius": "upper_limb",
    "ulna": "upper_limb",
    "hand_skeleton": "upper_limb",
    "patella": "lower_limb",
    "foot_skeleton": "lower_limb",
    "intervertebral_discs": "back",
    "trapezius": "back",
    "sternocleidomastoid": "head_neck",
    "pectoralis_major": "upper_limb",
    "serratus_anterior": "upper_limb",
    "teres_major": "upper_limb",
    "gluteus_maximus": "lower_limb",
    "gluteus_medius": "lower_limb",
    "psoas_major": "abdomen",
    "iliacus": "abdomen",
    "hamstrings": "lower_limb",
    "gastrocnemius": "lower_limb",
    "soleus": "lower_limb",
    "tibialis_anterior": "lower_limb",
    "musculocutaneous_nerve": "upper_limb",
    "right_kidney": "abdomen",
    "left_kidney": "abdomen",
    "liver": "abdomen",
    "gallbladder": "abdomen",
    "oral_cavity": "head_neck",
    "pharynx": "head_neck",
    "salivary_glands": "head_neck",
    "oesophagus": "thorax",
    "abdominal_oesophagus": "abdomen",
    "stomach": "abdomen",
    "pylorus": "abdomen",
    "duodenum": "abdomen",
    "jejunum": "abdomen",
    "ileum": "abdomen",
    "ileocaecal_valve": "abdomen",
    "caecum": "abdomen",
    "appendix": "abdomen",
    "ascending_colon": "abdomen",
    "transverse_colon": "abdomen",
    "descending_colon": "abdomen",
    "sigmoid_colon": "abdomen",
    "pancreas": "abdomen",
    "rectum": "pelvis_perineum",
    "anal_canal": "pelvis_perineum",
    "peritoneum": "abdomen",
    "greater_omentum": "abdomen",
    "lesser_omentum": "abdomen",
    "mesentery": "abdomen",
}

TISSUE_BY_ID = {
    "aortic_arch": "Vessels",
    "pulmonary_trunk": "Vessels",
    "cervical_spine": "Bones",
    "lumbar_spine": "Bones",
    "glenohumeral_joint": "Bones",
    "hip_joint": "Bones",
}
MOTION_TISSUES = frozenset({"Ligaments", "Muscles"})
TISSUES = frozenset({"", "Bones", "Ligaments", "Muscles", "Vessels", "Nerves"})


def _structure(
    structure_id: str,
    name: str,
    layer: str,
    summary: str,
    location: str,
    arterial_supply: str,
    venous_drainage: str,
    innervation: str,
    clinical_correlations: str,
    kind: str,
    position: tuple[float, float, float],
    rotation: tuple[float, float, float],
    scale: tuple[float, float, float],
    color: str,
    landmarks: tuple[tuple[str, str, tuple[float, float, float]], tuple[str, str, tuple[float, float, float]]],
    *,
    tissue: str = "",
    origin: str = "",
    insertion: str = "",
    action: str = "",
    parent_id: str = "",
) -> dict:
    resolved_tissue = tissue or TISSUE_BY_ID.get(structure_id, "")
    return {
        "id": structure_id,
        "name": name,
        "layer": layer,
        "tissue": resolved_tissue,
        "parent_id": str(parent_id or ""),
        "summary": summary,
        "location": location,
        "origin": origin,
        "insertion": insertion,
        "action": action,
        "arterial_supply": arterial_supply,
        "venous_drainage": venous_drainage,
        "innervation": innervation,
        "clinical_correlations": clinical_correlations,
        "region": "",
        "cbme_codes": [],
        "exam_tags": [],
        "high_yield": False,
        "mnemonic": "",
        "sources": [],
        "review_status": "draft",
        "last_reviewed": None,
        "muscle": None,
        "nerve": None,
        "vessel": None,
        "landmarks": [_landmark(*item) for item in landmarks],
        "mesh": {
            "kind": kind,
            "position": [float(v) for v in position],
            "rotation": [float(v) for v in rotation],
            "scale": [float(v) for v in scale],
            "color": color,
            "layer": layer,
        },
    }


def _system(system_id: str, title: str, summary: str, layers: tuple[str, ...], structures: tuple[dict, ...]) -> dict:
    return {
        "id": system_id,
        "title": title,
        "summary": summary,
        "layers": list(layers),
        "structures": list(structures),
    }


SYSTEMS: tuple[dict, ...] = (
    _system(
        "cardiovascular",
        "Cardiovascular — Heart & Great Vessels",
        "Interactive 3D heart, great vessels, and coronary circulation. The ventricles form the anterior surface, and the aortic arch and pulmonary trunk rise above them.",
        ("Chambers", "Valves", "Vessels", "Conduction", "Coverings", "Walls", "Internal"),
        (
            _structure(
                "left_ventricle",
                "Left ventricle",
                "Chambers",
                "Thick-walled chamber that forms the apex and pumps into the aorta.",
                "Forms the apex and most of the left border of the heart, to the left of the interventricular septum and behind the right ventricle.",
                "Left coronary artery, chiefly the anterior interventricular artery and the circumflex artery.",
                "Great cardiac vein and middle cardiac vein into the coronary sinus.",
                "Cardiac plexus, from sympathetic segments T1 to T4 and vagal parasympathetic fibers.",
                "Occlusion of the anterior interventricular artery produces an anterior myocardial infarction and can leave the left ventricle failing.",
                "ellipsoid",
                (0.22, -0.08, 0.06),
                (0.0, 0.2, 0.0),
                (0.46, 0.62, 0.4),
                "#b42318",
                (
                    ("lv_apex", "Apex", (0.22, -0.72, 0.06)),
                    ("lv_mitral", "Mitral orifice", (0.22, 0.46, 0.08)),
                ),
            ),
            _structure(
                "right_ventricle",
                "Right ventricle",
                "Chambers",
                "Anterior chamber that pumps into the pulmonary trunk.",
                "Forms most of the sternocostal surface, in front of the left ventricle and to the left of the right atrium.",
                "Right coronary artery, including the conus branch and the acute marginal branch.",
                "Anterior cardiac veins drain directly into the right atrium, with the small cardiac vein joining the coronary sinus.",
                "Cardiac plexus, shared with the other chambers.",
                "A right ventricular infarct often accompanies an inferior infarct when the right coronary artery is occluded.",
                "ellipsoid",
                (-0.28, 0.0, 0.28),
                (0.15, -0.4, 0.0),
                (0.4, 0.55, 0.36),
                "#9f1239",
                (
                    ("rv_tricuspid", "Tricuspid orifice", (-0.28, 0.46, 0.22)),
                    ("rv_conus", "Conus arteriosus", (-0.12, 0.32, 0.52)),
                ),
            ),
            _structure(
                "aortic_arch",
                "Aortic arch",
                "Vessels",
                "The arch carries output from the left ventricle toward the head, neck, and arms.",
                "Continues from the ascending aorta in the superior mediastinum and arches backward over the left main bronchus.",
                "The wall is supplied by vasa vasorum from the brachiocephalic trunk, left common carotid artery, and left subclavian artery.",
                "Vasa vasorum drain into neighboring mediastinal veins.",
                "Aortic baroreceptors travel in the vagus nerve through the aortic nerve.",
                "Disruption near the ligamentum arteriosum can narrow flow into the head and the left arm.",
                "capsule",
                (0.18, 0.78, -0.02),
                (0.0, 0.0, 1.05),
                (0.22, 0.58, 0.22),
                "#e11d48",
                (
                    ("arch_brachiocephalic", "Brachiocephalic origin", (0.48, 1.02, -0.02)),
                    ("arch_ligamentum", "Ligamentum arteriosum", (0.02, 0.48, -0.02)),
                ),
            ),
            _structure(
                "pulmonary_trunk",
                "Pulmonary trunk",
                "Vessels",
                "The trunk carries blood from the right ventricle toward both lungs.",
                "Leaves the conus arteriosus in front of and to the left of the ascending aorta, then divides into the right and left pulmonary arteries.",
                "The trunk wall receives vasa vasorum from coronary and bronchial arteries. The lumen carries deoxygenated blood to the lungs.",
                "Vasa vasorum drain toward the cardiac veins.",
                "Cardiac plexus fibers surround the trunk and its bifurcation.",
                "A saddle embolus lodged at the bifurcation obstructs outflow to both lungs.",
                "capsule",
                (-0.02, 0.62, 0.42),
                (0.4, 0.0, 0.15),
                (0.2, 0.48, 0.2),
                "#1d4ed8",
                (
                    ("pt_valve", "Pulmonary valve", (-0.02, 0.28, 0.38)),
                    ("pt_bifurcation", "Bifurcation", (-0.02, 0.98, 0.46)),
                ),
            ),
        ),
    ),
    _system(
        "cns",
        "Central Nervous System — Brain & Brainstem",
        "Interactive 3D brain and brainstem from BodyParts3D: hemispheres, deep nuclei, ventricles, white-matter pathways, circle of Willis vessels, meninges, and spinal cord.",
        ("Forebrain", "Brainstem", "Ventricles", "Deep nuclei", "Pathways", "Vessels", "Coverings", "Spinal"),
        (
            _structure(
                "cerebrum",
                "Cerebrum",
                "Forebrain",
                "The cerebral hemispheres fill the vault above the tentorium.",
                "Occupies the cranial cavity above the tentorium cerebelli. The longitudinal fissure separates the hemispheres.",
                "Internal carotid and vertebrobasilar arteries meet at the circle of Willis and continue as the anterior, middle, and posterior cerebral arteries.",
                "Superficial and deep cerebral veins drain into the dural venous sinuses.",
                "Brain tissue itself has no pain fibers. The meninges and larger vessels are supplied by the trigeminal nerve and upper cervical nerves.",
                "Occlusion of the middle cerebral artery can cause contralateral face and arm weakness, and aphasia when the dominant hemisphere is affected.",
                "ellipsoid",
                (0.0, 0.42, 0.05),
                (0.0, 0.0, 0.0),
                (0.9, 0.52, 0.7),
                "#e7c4a8",
                (
                    ("cerebrum_fissure", "Longitudinal fissure", (0.0, 0.92, 0.05)),
                    ("cerebrum_sylvian", "Lateral sulcus", (0.72, 0.28, 0.28)),
                ),
            ),
            _structure(
                "cerebellum",
                "Cerebellum",
                "Forebrain",
                "The cerebellum sits in the posterior fossa and coordinates movement.",
                "Lies in the posterior cranial fossa, behind the pons and medulla and under the tentorium cerebelli.",
                "Superior cerebellar artery, anterior inferior cerebellar artery, and posterior inferior cerebellar artery.",
                "Superior and inferior cerebellar veins drain toward the straight, transverse, and sigmoid sinuses.",
                "The cerebellar cortex has no somatic pain innervation. Nearby dura is supplied by cervical and trigeminal branches.",
                "A cerebellar hemisphere lesion causes ipsilateral limb ataxia.",
                "ellipsoid",
                (0.0, -0.28, -0.42),
                (0.3, 0.0, 0.0),
                (0.58, 0.32, 0.42),
                "#d4a574",
                (
                    ("cerebellum_vermis", "Vermis", (0.0, -0.08, -0.42)),
                    ("cerebellum_hemisphere", "Hemisphere", (0.42, -0.32, -0.28)),
                ),
            ),
            _structure(
                "midbrain",
                "Midbrain",
                "Brainstem",
                "The shortest brainstem segment, crossed by the cerebral aqueduct.",
                "Lies between the diencephalon and the pons. The cerebral aqueduct runs through it.",
                "Paramedian branches of the basilar artery, with contributions from the posterior cerebral and superior cerebellar arteries.",
                "Basal veins and the great cerebral vein drain this region.",
                "Contains the oculomotor and trochlear nuclei and their intra-axial fibers.",
                "A ventral midbrain infarct can pair an ipsilateral oculomotor palsy with contralateral hemiparesis.",
                "sphere",
                (0.0, 0.02, -0.12),
                (0.0, 0.0, 0.0),
                (0.3, 0.24, 0.3),
                "#b08968",
                (
                    ("midbrain_aqueduct", "Cerebral aqueduct", (0.0, 0.02, 0.02)),
                    ("midbrain_peduncle", "Cerebral peduncle", (0.22, -0.08, 0.08)),
                ),
            ),
            _structure(
                "medulla",
                "Medulla oblongata",
                "Brainstem",
                "The medulla continues the brainstem into the spinal cord.",
                "Extends from the lower border of the pons to the foramen magnum, where it becomes the spinal cord.",
                "Vertebral arteries, the anterior spinal artery, and the posterior inferior cerebellar artery.",
                "Anterior and posterior spinal and medullary veins drain toward the dural sinuses.",
                "Contains nuclei of the glossopharyngeal, vagus, accessory, and hypoglossal nerves.",
                "A lateral medullary infarct can cause ipsilateral facial sensory loss and contralateral loss of pain and temperature on the body.",
                "capsule",
                (0.0, -0.55, -0.08),
                (0.15, 0.0, 0.0),
                (0.24, 0.42, 0.24),
                "#a16207",
                (
                    ("medulla_pyramid", "Pyramid", (0.12, -0.62, 0.08)),
                    ("medulla_olive", "Olive", (0.24, -0.48, 0.0)),
                ),
            ),
        ),
    ),
    _system(
        "respiratory",
        "Respiratory — Tracheobronchial Tree & Lungs",
        "Interactive 3D airway and lungs, from the larynx through the trachea and bronchi into the lobes, segments, vessels, and pleura.",
        ("Larynx", "Airways", "Lungs", "Segments", "Fissures", "Pleura", "Vessels"),
        (
            _structure(
                "trachea",
                "Trachea",
                "Airways",
                "Midline airway from the larynx to the carina.",
                "Descends in the midline from the cricoid cartilage through the superior mediastinum to the carina near the T4 vertebra.",
                "Inferior thyroid arteries and bronchial arteries.",
                "Inferior thyroid veins and bronchial veins.",
                "Vagus and recurrent laryngeal nerves, with sympathetic fibers from the middle cervical ganglion.",
                "A low tracheostomy must stay clear of the left brachiocephalic vein.",
                "capsule",
                (0.0, 0.82, 0.0),
                (0.0, 0.0, 0.0),
                (0.16, 0.52, 0.16),
                "#fdba74",
                (
                    ("trachea_cricoid", "Cricoid end", (0.0, 1.22, 0.0)),
                    ("trachea_carina", "Carina", (0.0, 0.4, 0.02)),
                ),
            ),
            _structure(
                "bronchi",
                "Main bronchi",
                "Airways",
                "The airway splits at the carina into a shorter right bronchus and a longer left bronchus.",
                "Begin at the carina. The right main bronchus is shorter, wider, and closer to vertical than the left.",
                "Bronchial arteries, usually from the thoracic aorta on the left and from the aorta or a posterior intercostal artery on the right.",
                "Bronchial veins drain to the azygos vein on the right and the accessory hemiazygos vein on the left.",
                "Pulmonary plexus, from the vagus nerves and the sympathetic trunks.",
                "Aspirated material more often enters the right main bronchus because it is wider and steeper.",
                "ellipsoid",
                (-0.05, 0.22, 0.04),
                (0.0, 0.0, 0.0),
                (0.62, 0.16, 0.22),
                "#fb923c",
                (
                    ("bronchus_right", "Right main bronchus", (-0.48, 0.08, 0.08)),
                    ("bronchus_left", "Left main bronchus", (0.42, 0.16, 0.04)),
                ),
            ),
            _structure(
                "right_lung",
                "Right lung",
                "Lungs",
                "Three-lobed lung filling the right thoracic cavity.",
                "Occupies the right hemithorax, with three lobes. The diaphragm and liver lie below it, and the superior vena cava and esophagus lie medially.",
                "The right pulmonary artery brings blood for gas exchange. Bronchial arteries supply the bronchi and visceral pleura.",
                "Right pulmonary veins return oxygenated blood to the left atrium. Bronchial veins drain to the azygos vein.",
                "Pulmonary plexus on the bronchus and vessels at the hilum.",
                "Irritation of the diaphragmatic pleura can refer pain to the shoulder through the phrenic nerve.",
                "ellipsoid",
                (-0.58, -0.28, 0.0),
                (0.0, 0.0, -0.08),
                (0.4, 0.66, 0.34),
                "#fb7185",
                (
                    ("right_lung_hilum", "Hilum", (-0.28, -0.08, 0.08)),
                    ("right_lung_base", "Base", (-0.58, -0.9, 0.0)),
                ),
            ),
            _structure(
                "left_lung",
                "Left lung",
                "Lungs",
                "Two-lobed lung with the cardiac notch.",
                "Occupies the left hemithorax. It has two lobes, a lingula, and a cardiac notch on the anterior border.",
                "The left pulmonary artery and the bronchial arteries.",
                "Left pulmonary veins to the left atrium, and bronchial veins toward the accessory hemiazygos vein.",
                "Pulmonary plexus at the left hilum.",
                "A mass at the left hilum can compress the left recurrent laryngeal nerve where it passes under the aortic arch.",
                "ellipsoid",
                (0.58, -0.22, 0.0),
                (0.0, 0.0, 0.08),
                (0.36, 0.6, 0.32),
                "#f43f5e",
                (
                    ("left_lung_notch", "Cardiac notch", (0.28, -0.02, 0.16)),
                    ("left_lung_hilum", "Hilum", (0.3, -0.16, 0.06)),
                ),
            ),
        ),
    ),
    _system(
        "musculoskeletal",
        "Musculoskeletal — Bones, Joints & Neurovascular Structures",
        "Interactive 3D skeleton with joints, ligaments, tendons, skeletal muscles, limb arteries and veins, and peripheral and cranial nerves. Meshes come from BodyParts3D and the SPL knee atlas.",
        ("Bones", "Ligaments", "Muscles", "Vessels", "Nerves"),
        (
            _structure(
                "cervical_spine",
                "Cervical spine",
                "Bones",
                "Seven vertebrae that support the skull and enclose the cervical cord.",
                "The cervical column runs from the atlas under the skull to the C7 vertebra at the root of the neck.",
                "Vertebral arteries and ascending cervical branches.",
                "Internal and external vertebral venous plexuses.",
                "Dorsal rami of the cervical spinal nerves.",
                "A disc herniation at C5 to C6 can compress the C6 root and weaken wrist extension.",
                "capsule",
                (0.0, 0.62, 0.0),
                (0.08, 0.0, 0.0),
                (0.22, 0.7, 0.22),
                "#d6d3d1",
                (
                    ("c_spine_atlas", "Atlas", (0.0, 1.15, 0.0)),
                    ("c_spine_c7", "Vertebra C7", (0.0, 0.12, 0.1)),
                ),
            ),
            _structure(
                "lumbar_spine",
                "Lumbar spine",
                "Bones",
                "Five large vertebrae forming the lumbar lordosis.",
                "Lies between the thoracic cage and the sacrum in the lower back.",
                "Four pairs of lumbar arteries from the abdominal aorta, with a contribution from the median sacral artery below.",
                "Lumbar veins and the internal vertebral venous plexus, which communicates with pelvic veins.",
                "Dorsal rami of the lumbar spinal nerves.",
                "A disc herniation at L4 to L5 commonly compresses the L5 root and weakens ankle dorsiflexion.",
                "capsule",
                (0.0, -0.42, 0.0),
                (0.12, 0.0, 0.0),
                (0.28, 0.62, 0.28),
                "#a8a29e",
                (
                    ("l_spine_l1", "Vertebra L1", (0.0, 0.08, 0.12)),
                    ("l_spine_l5", "Vertebra L5", (0.0, -0.98, 0.1)),
                ),
            ),
            _structure(
                "glenohumeral_joint",
                "Glenohumeral joint",
                "Bones",
                "The shoulder joint between the humeral head and the glenoid.",
                "The humeral head meets the glenoid fossa of the scapula at the lateral shoulder.",
                "Anterior and posterior circumflex humeral arteries and the suprascapular artery.",
                "Circumflex humeral veins drain into the axillary vein.",
                "Suprascapular, axillary, and lateral pectoral nerves.",
                "Anterior dislocation can stretch the axillary nerve and numb the skin over the deltoid.",
                "sphere",
                (0.72, 0.18, 0.12),
                (0.0, 0.0, 0.0),
                (0.3, 0.3, 0.3),
                "#94a3b8",
                (
                    ("shoulder_head", "Humeral head", (0.72, 0.18, 0.38)),
                    ("shoulder_glenoid", "Glenoid", (0.46, 0.18, 0.0)),
                ),
            ),
            _structure(
                "hip_joint",
                "Hip joint",
                "Bones",
                "The ball-and-socket joint of the femoral head and acetabulum.",
                "The femoral head sits in the acetabulum where the pelvis meets the thigh.",
                "Medial and lateral circumflex femoral arteries, with a smaller artery to the head in the ligament of the head of the femur.",
                "Circumflex femoral veins drain into the femoral vein.",
                "Femoral, obturator, superior gluteal, and the nerve to quadratus femoris.",
                "A displaced fracture of the femoral neck can interrupt the retinacular arteries and lead to avascular necrosis of the head.",
                "sphere",
                (-0.48, -0.88, 0.1),
                (0.0, 0.0, 0.0),
                (0.32, 0.32, 0.32),
                "#64748b",
                (
                    ("hip_head", "Femoral head", (-0.48, -0.88, 0.38)),
                    ("hip_acetabulum", "Acetabulum", (-0.22, -0.88, 0.0)),
                ),
            ),
            _structure(
                "acl",
                "Anterior cruciate ligament",
                "Joints",
                "Intra-articular knee ligament that resists anterior translation of the tibia.",
                "Inside the knee, from the lateral femoral condyle to the anterior intercondylar area of the tibia.",
                "Middle genicular artery.",
                "Genicular veins into the popliteal vein.",
                "Branches of the tibial nerve, with some contribution from the posterior articular nerve.",
                "A pivot-shift or non-contact twisting injury tears the ACL and leaves the tibia sliding forward on the femur.",
                "capsule",
                (-0.55, -0.95, 0.28),
                (0.4, 0.0, 0.2),
                (0.08, 0.28, 0.08),
                "#d97706",
                (
                    ("acl_femur", "Femoral attachment", (-0.62, -0.78, 0.22)),
                    ("acl_tibia", "Tibial attachment", (-0.42, -1.12, 0.36)),
                ),
                tissue="Ligaments",
                origin="Posteromedial surface of the lateral femoral condyle.",
                insertion="Anterior intercondylar area of the tibia.",
                action="Resists anterior tibial translation and internal rotation of the tibia on the femur.",
            ),
            _structure(
                "pcl",
                "Posterior cruciate ligament",
                "Joints",
                "Stronger cruciate that resists posterior translation of the tibia.",
                "Inside the knee, passing from the medial femoral condyle to the posterior intercondylar tibia.",
                "Middle genicular artery.",
                "Genicular veins into the popliteal vein.",
                "Tibial nerve articular branches.",
                "A dashboard injury driving the tibia backward tears the PCL.",
                "capsule",
                (-0.38, -0.98, 0.16),
                (0.5, 0.2, 0.0),
                (0.08, 0.26, 0.08),
                "#b45309",
                (
                    ("pcl_femur", "Femoral attachment", (-0.3, -0.8, 0.08)),
                    ("pcl_tibia", "Tibial attachment", (-0.46, -1.16, 0.22)),
                ),
                tissue="Ligaments",
                origin="Anterolateral surface of the medial femoral condyle.",
                insertion="Posterior intercondylar area of the tibia.",
                action="Resists posterior tibial translation, especially in flexion.",
            ),
            _structure(
                "mcl",
                "Medial collateral ligament",
                "Joints",
                "Broad medial knee ligament that resists valgus opening.",
                "Runs from the medial femoral epicondyle to the medial tibial condyle, with deep fibers attached to the medial meniscus.",
                "Superior and inferior medial genicular arteries.",
                "Genicular veins into the popliteal vein.",
                "Medial articular nerve from the tibial nerve.",
                "A valgus force tears the MCL, often with the medial meniscus when the deep fibers are involved.",
                "capsule",
                (-0.28, -0.9, 0.22),
                (0.0, 0.0, 0.1),
                (0.07, 0.32, 0.07),
                "#f59e0b",
                (
                    ("mcl_femur", "Femoral attachment", (-0.22, -0.72, 0.18)),
                    ("mcl_tibia", "Tibial attachment", (-0.32, -1.1, 0.28)),
                ),
                tissue="Ligaments",
                origin="Medial epicondyle of the femur.",
                insertion="Medial condyle and shaft of the tibia, and the medial meniscus via the deep fibers.",
                action="Resists valgus stress and limits external rotation of the tibia.",
            ),
            _structure(
                "lcl",
                "Lateral collateral ligament",
                "Joints",
                "Cord-like lateral knee ligament that resists varus opening.",
                "From the lateral femoral epicondyle to the fibular head, outside the joint capsule.",
                "Superior and inferior lateral genicular arteries.",
                "Genicular veins into the popliteal vein.",
                "Lateral articular nerve from the common fibular nerve.",
                "A varus force tears the LCL and can injure the posterolateral corner and the common fibular nerve.",
                "capsule",
                (-0.7, -0.92, 0.18),
                (0.0, 0.0, -0.1),
                (0.06, 0.3, 0.06),
                "#fbbf24",
                (
                    ("lcl_femur", "Femoral attachment", (-0.78, -0.74, 0.1)),
                    ("lcl_fibula", "Fibular attachment", (-0.64, -1.12, 0.24)),
                ),
                tissue="Ligaments",
                origin="Lateral epicondyle of the femur.",
                insertion="Head of the fibula.",
                action="Resists varus stress at the knee.",
            ),
            _structure(
                "rotator_cuff_tendons",
                "Rotator cuff tendons",
                "Joints",
                "The supraspinatus, infraspinatus, teres minor, and subscapularis tendons cap the humeral head.",
                "They cross the glenohumeral joint and insert on the greater and lesser tubercles of the humerus.",
                "Suprascapular artery and the anterior and posterior circumflex humeral arteries.",
                "Circumflex humeral veins into the axillary vein.",
                "Suprascapular, axillary, and subscapular nerves.",
                "A degenerative or traumatic tear of the supraspinatus tendon is the usual rotator cuff rupture and weakens abduction.",
                "ellipsoid",
                (0.62, 0.28, 0.22),
                (0.2, 0.4, 0.0),
                (0.28, 0.1, 0.16),
                "#ea580c",
                (
                    ("cuff_supraspinatus", "Supraspinatus tendon", (0.58, 0.4, 0.12)),
                    ("cuff_tubercle", "Humeral tubercle", (0.78, 0.16, 0.32)),
                ),
                tissue="Muscles",
                origin="Supraspinous fossa, infraspinous fossa, lateral border of the scapula, and subscapular fossa.",
                insertion="Greater tubercle (supraspinatus, infraspinatus, teres minor) and lesser tubercle (subscapularis) of the humerus.",
                action="Keeps the humeral head centered in the glenoid and rotates and abducts the arm.",
            ),
            _structure(
                "intervertebral_ligaments",
                "Intervertebral ligaments",
                "Spine",
                "The anterior and posterior longitudinal ligaments, ligamentum flavum, and interspinous and supraspinous ligaments bind the column.",
                "They run along the vertebral bodies and arches from the cervical spine through the lumbar spine.",
                "Segmental vertebral, ascending cervical, and lumbar arteries.",
                "Internal and external vertebral venous plexuses.",
                "Recurrent meningeal nerves and dorsal rami of the spinal nerves.",
                "Thickened ligamentum flavum narrows the lumbar canal and contributes to spinal stenosis.",
                "capsule",
                (0.12, -0.2, 0.08),
                (0.1, 0.0, 0.0),
                (0.1, 0.7, 0.08),
                "#ca8a04",
                (
                    ("iv_ligament_cervical", "Cervical ligaments", (0.08, 0.7, 0.12)),
                    ("iv_ligament_lumbar", "Lumbar ligaments", (0.08, -0.7, 0.12)),
                ),
                tissue="Ligaments",
                origin="Anterior and posterior surfaces of vertebral bodies, laminae, and spinous processes of the vertebra above.",
                insertion="Matching surfaces of the vertebra below, with the supraspinous ligament along the spinous tips.",
                action="Limits excess flexion, extension, and separation of adjacent vertebrae.",
            ),
            _structure(
                "biceps_brachii",
                "Biceps brachii",
                "Joints",
                "Two-headed arm flexor that also supinates the forearm.",
                "Anterior compartment of the arm, from the scapula to the proximal radius.",
                "Brachial artery.",
                "Brachial veins into the axillary vein.",
                "Musculocutaneous nerve, from the lateral cord of the brachial plexus (C5 to C7).",
                "Rupture of the long-head tendon produces a Popeye bulge in the arm.",
                "capsule",
                (0.84, -0.05, 0.2),
                (0.15, 0.0, 0.2),
                (0.1, 0.42, 0.1),
                "#dc2626",
                (
                    ("biceps_long_head", "Long head", (0.7, 0.28, 0.16)),
                    ("biceps_tuberosity", "Radial tuberosity", (0.92, -0.38, 0.26)),
                ),
                tissue="Muscles",
                origin="Long head from the supraglenoid tubercle; short head from the coracoid process of the scapula.",
                insertion="Radial tuberosity and the bicipital aponeurosis into the deep fascia of the forearm.",
                action="Flexes the elbow, supinates the forearm, and assists flexion of the shoulder.",
            ),
            _structure(
                "deltoid",
                "Deltoid",
                "Joints",
                "The cap of the shoulder that abducts the arm.",
                "Covers the glenohumeral joint from the clavicle and scapular spine down to the humeral shaft.",
                "Posterior circumflex humeral artery and the deltoid branch of the thoracoacromial artery.",
                "Circumflex humeral veins into the axillary vein.",
                "Axillary nerve (C5 to C6).",
                "Axillary nerve palsy after an anterior shoulder dislocation paralyzes the deltoid and numbs the skin over its lower half.",
                "ellipsoid",
                (0.86, 0.22, 0.18),
                (0.0, 0.3, 0.0),
                (0.28, 0.22, 0.22),
                "#b91c1c",
                (
                    ("deltoid_origin", "Scapular origin", (0.7, 0.38, 0.08)),
                    ("deltoid_tuberosity", "Deltoid tuberosity", (0.96, 0.02, 0.28)),
                ),
                tissue="Muscles",
                origin="Lateral third of the clavicle, the acromion, and the spine of the scapula.",
                insertion="Deltoid tuberosity of the humerus.",
                action="Abducts the arm after the first 15 degrees; the anterior fibers flex and the posterior fibers extend the shoulder.",
            ),
            _structure(
                "quadriceps_femoris",
                "Quadriceps femoris",
                "Joints",
                "Four-headed extensor of the knee on the front of the thigh.",
                "Anterior thigh, from the ilium and femur to the patella and tibial tuberosity.",
                "Femoral artery, through the lateral circumflex femoral and descending genicular branches.",
                "Femoral vein.",
                "Femoral nerve (L2 to L4).",
                "Rupture of the quadriceps tendon or the patellar tendon leaves the patient unable to extend the knee against gravity.",
                "capsule",
                (-0.62, -1.15, 0.22),
                (0.1, 0.0, 0.05),
                (0.14, 0.4, 0.12),
                "#ef4444",
                (
                    ("quad_rectus", "Rectus femoris origin", (-0.5, -0.88, 0.16)),
                    ("quad_tendon", "Patellar tendon", (-0.7, -1.42, 0.3)),
                ),
                tissue="Muscles",
                origin="Rectus femoris from the anterior inferior iliac spine; vastus lateralis, medialis, and intermedius from the femoral shaft.",
                insertion="Patella, then the tibial tuberosity through the patellar tendon.",
                action="Extends the knee. Rectus femoris also flexes the hip.",
            ),
            _structure(
                "diaphragm",
                "Diaphragm",
                "Spine",
                "The dome-shaped muscle that separates the thorax from the abdomen and drives inspiration.",
                "Attaches around the inferior thoracic aperture and rises to a central tendon under the lungs and heart.",
                "Pericardiacophrenic, musculophrenic, and inferior phrenic arteries.",
                "Inferior phrenic veins, with the right vein entering the inferior vena cava.",
                "Phrenic nerves (C3 to C5).",
                "A phrenic nerve palsy elevates one hemidiaphragm and weakens inspiration on that side.",
                "ellipsoid",
                (0.0, -0.15, 0.16),
                (0.4, 0.0, 0.0),
                (0.7, 0.1, 0.42),
                "#f87171",
                (
                    ("diaphragm_tendon", "Central tendon", (0.0, -0.02, 0.22)),
                    ("diaphragm_crura", "Crura", (0.0, -0.32, -0.02)),
                ),
                tissue="Muscles",
                origin="Xiphoid process, lower six costal cartilages and ribs, the lumbar crura, and the medial and lateral arcuate ligaments.",
                insertion="Central tendon.",
                action="Descends in inspiration, expanding the thoracic cavity. The abdominal muscles drive it upward in forced expiration.",
            ),
            _structure(
                "paraspinal_muscles",
                "Paraspinal muscles",
                "Spine",
                "The erector spinae and transversospinalis group that extends the vertebral column.",
                "They fill the gutters on either side of the spinous processes from the sacrum to the skull.",
                "Segmental posterior intercostal, lumbar, and vertebral arteries.",
                "Vertebral venous plexuses and posterior intercostal veins.",
                "Dorsal rami of the spinal nerves.",
                "Strain of the paraspinal muscles is a common cause of mechanical low-back pain after lifting.",
                "capsule",
                (0.16, 0.05, -0.08),
                (0.08, 0.0, 0.0),
                (0.12, 0.85, 0.1),
                "#be123c",
                (
                    ("paraspinal_cervical", "Cervical portion", (0.16, 0.72, -0.02)),
                    ("paraspinal_lumbar", "Lumbar portion", (0.18, -0.62, -0.02)),
                ),
                tissue="Muscles",
                origin="Sacrum, iliac crest, and the spinous processes of the lumbar and lower thoracic vertebrae.",
                insertion="Ribs, transverse and spinous processes, and the mastoid process.",
                action="Extends the spine and head and assists lateral flexion and rotation.",
            ),
            _structure(
                "femoral_artery",
                "Femoral artery",
                "Joints",
                "The main artery of the thigh, continuing the external iliac artery.",
                "Begins behind the inguinal ligament, midway between the anterior superior iliac spine and the pubic symphysis, and ends at the adductor hiatus.",
                "It is the artery of the thigh. Its wall is fed by vasa vasorum. Named branches include the deep artery of the thigh and the descending genicular artery.",
                "Vasa vasorum drain into the femoral vein.",
                "Femoral nerve sympathetic fibers travel along the artery.",
                "The femoral pulse is felt just below the inguinal ligament. Occlusion produces thigh and leg ischemia.",
                "capsule",
                (-0.58, -1.05, 0.32),
                (0.15, 0.0, 0.05),
                (0.06, 0.38, 0.06),
                "#e11d48",
                (
                    ("femoral_pulse", "Femoral pulse", (-0.48, -0.82, 0.36)),
                    ("femoral_hiatus", "Adductor hiatus", (-0.68, -1.32, 0.28)),
                ),
                tissue="Vessels",
            ),
            _structure(
                "femoral_vein",
                "Femoral vein",
                "Joints",
                "The deep vein of the thigh, medial to the femoral artery in the femoral triangle.",
                "Begins at the adductor hiatus as the continuation of the popliteal vein and becomes the external iliac vein behind the inguinal ligament.",
                "Vasa vasorum from the femoral artery.",
                "It is the vein of the thigh and receives the deep femoral vein and the great saphenous vein.",
                "Sympathetic fibers along the femoral vessels.",
                "Thrombosis in the femoral vein is a deep-vein thrombosis and can embolize to the lungs.",
                "capsule",
                (-0.42, -1.08, 0.3),
                (0.12, 0.0, 0.0),
                (0.06, 0.36, 0.06),
                "#1d4ed8",
                (
                    ("femoral_vein_saphenous", "Saphenous opening", (-0.36, -0.84, 0.34)),
                    ("femoral_vein_thigh", "Mid-thigh", (-0.5, -1.28, 0.26)),
                ),
                tissue="Vessels",
            ),
            _structure(
                "brachial_artery",
                "Brachial artery",
                "Joints",
                "The continuation of the axillary artery through the arm.",
                "Runs in the medial arm with the median nerve, from the lower border of teres major to its bifurcation in the cubital fossa.",
                "It is the artery of the arm. Its wall is fed by vasa vasorum. The profunda brachii is its largest branch.",
                "Vasa vasorum drain into the brachial veins.",
                "Sympathetic fibers from the median and radial nerves travel along the artery.",
                "A supracondylar humeral fracture can kink the brachial artery and threaten the forearm compartments.",
                "capsule",
                (0.9, -0.12, 0.28),
                (0.2, 0.0, 0.15),
                (0.05, 0.36, 0.05),
                "#fb7185",
                (
                    ("brachial_pulse", "Brachial pulse", (0.82, 0.12, 0.3)),
                    ("brachial_bifurcation", "Cubital bifurcation", (0.98, -0.36, 0.26)),
                ),
                tissue="Vessels",
            ),
            _structure(
                "brachial_vein",
                "Brachial veins",
                "Joints",
                "Paired deep veins that accompany the brachial artery.",
                "They ascend on either side of the brachial artery and join the basilic vein to form the axillary vein.",
                "Vasa vasorum from the brachial artery.",
                "They drain the deep compartments of the arm into the axillary vein.",
                "Sympathetic fibers along the brachial vessels.",
                "Thrombosis of a brachial vein can follow venous catheterization and swell the arm.",
                "capsule",
                (0.78, -0.16, 0.32),
                (0.2, 0.1, 0.1),
                (0.05, 0.34, 0.05),
                "#2563eb",
                (
                    ("brachial_vein_arm", "Mid-arm", (0.74, 0.08, 0.34)),
                    ("brachial_vein_axilla", "Axillary junction", (0.7, 0.22, 0.24)),
                ),
                tissue="Vessels",
            ),
            _structure(
                "median_nerve",
                "Median nerve",
                "Joints",
                "A terminal branch of the brachial plexus that supplies most forearm flexors and the thenar muscles.",
                "Forms from the lateral and medial cords, crosses the brachial artery in the arm, and enters the hand through the carpal tunnel.",
                "Vasa nervorum from the brachial artery and the arterial arches of the forearm and hand.",
                "Vasa nervorum drain into the accompanying brachial and forearm veins.",
                "Root values C6 to T1. It is the nerve itself, formed by the lateral and medial cords.",
                "Compression in the carpal tunnel causes median nerve palsy, with thenar wasting and numbness in the thumb, index, and middle fingers.",
                "capsule",
                (0.74, -0.2, 0.34),
                (0.15, 0.0, 0.2),
                (0.04, 0.4, 0.04),
                "#facc15",
                (
                    ("median_arm", "Arm crossing", (0.7, 0.08, 0.32)),
                    ("median_carpal", "Carpal tunnel", (0.86, -0.48, 0.36)),
                ),
                tissue="Nerves",
            ),
            _structure(
                "ulnar_nerve",
                "Ulnar nerve",
                "Joints",
                "A terminal branch of the medial cord that supplies most intrinsic hand muscles.",
                "Descends medial to the brachial artery, passes behind the medial epicondyle, and enters the hand through Guyon canal.",
                "Vasa nervorum from the superior ulnar collateral artery and the ulnar artery.",
                "Vasa nervorum drain into the basilic and ulnar veins.",
                "Root values C8 to T1. It continues the medial cord of the brachial plexus.",
                "Compression at the cubital tunnel causes ulnar nerve palsy, with clawing of the ring and little fingers and numbness on the ulnar hand.",
                "capsule",
                (0.66, -0.08, 0.12),
                (0.2, 0.2, 0.1),
                (0.04, 0.4, 0.04),
                "#eab308",
                (
                    ("ulnar_epicondyle", "Medial epicondyle", (0.62, -0.22, 0.16)),
                    ("ulnar_guyon", "Guyon canal", (0.74, -0.42, 0.1)),
                ),
                tissue="Nerves",
            ),
            _structure(
                "radial_nerve",
                "Radial nerve",
                "Joints",
                "The continuation of the posterior cord, supplying elbow, wrist, and finger extensors.",
                "Leaves the axilla, winds in the spiral groove of the humerus with the profunda brachii artery, and divides anterior to the lateral epicondyle.",
                "Vasa nervorum from the profunda brachii artery.",
                "Vasa nervorum drain into the profunda brachii veins.",
                "Root values C5 to T1. It continues the posterior cord of the brachial plexus.",
                "Compression in the spiral groove causes radial nerve palsy, with wrist drop and loss of finger extension.",
                "capsule",
                (0.96, 0.02, 0.08),
                (0.3, 0.0, -0.2),
                (0.04, 0.38, 0.04),
                "#fde047",
                (
                    ("radial_groove", "Spiral groove", (0.98, 0.12, 0.02)),
                    ("radial_epicondyle", "Lateral epicondyle", (0.9, -0.28, 0.14)),
                ),
                tissue="Nerves",
            ),
            _structure(
                "sciatic_nerve",
                "Sciatic nerve",
                "Joints",
                "The largest peripheral nerve, formed by the tibial and common fibular divisions.",
                "Leaves the pelvis through the greater sciatic foramen, usually below piriformis, and descends the posterior thigh.",
                "Vasa nervorum from the inferior gluteal artery and the perforating branches of the deep artery of the thigh.",
                "Vasa nervorum drain into the accompanying gluteal and profunda femoris veins.",
                "Ventral rami of L4 to S3.",
                "Injury to the common fibular division of the sciatic nerve causes a foot-drop palsy.",
                "capsule",
                (-0.72, -1.12, -0.02),
                (0.1, 0.0, 0.0),
                (0.06, 0.42, 0.06),
                "#f59e0b",
                (
                    ("sciatic_foramen", "Greater sciatic foramen", (-0.58, -0.9, -0.06)),
                    ("sciatic_thigh", "Posterior thigh", (-0.82, -1.38, 0.02)),
                ),
                tissue="Nerves",
            ),
            _structure(
                "vagus_nerve",
                "Vagus nerve",
                "Spine",
                "The tenth cranial nerve, the main parasympathetic supply to the thorax and upper abdomen.",
                "Leaves the medulla through the jugular foramen and descends in the carotid sheath, then through the mediastinum.",
                "Vasa nervorum from the ascending pharyngeal and inferior thyroid arteries.",
                "Vasa nervorum drain into the internal jugular vein.",
                "Rootlets from the medulla. It carries visceral motor and sensory fibers, including the recurrent laryngeal nerves.",
                "A vagus nerve palsy high in the neck hoarsens the voice by weakening the ipsilateral vocal cord.",
                "capsule",
                (0.18, 0.55, 0.16),
                (0.05, 0.0, 0.0),
                (0.04, 0.55, 0.04),
                "#facc15",
                (
                    ("vagus_jugular", "Jugular foramen", (0.16, 0.95, 0.12)),
                    ("vagus_recurrent", "Recurrent laryngeal", (0.2, 0.28, 0.18)),
                ),
                tissue="Nerves",
            ),
            _structure(
                "phrenic_nerve",
                "Phrenic nerve",
                "Spine",
                "The motor nerve of the diaphragm, with sensory fibers from the central diaphragmatic pleura and peritoneum.",
                "Forms on scalenus anterior from C3 to C5 and descends through the thorax to the diaphragm.",
                "Vasa nervorum from the pericardiacophrenic artery.",
                "Vasa nervorum drain into the pericardiacophrenic vein.",
                "Ventral rami of C3, C4, and C5.",
                "A phrenic nerve palsy paralyzes that half of the diaphragm, which sits high on a chest radiograph.",
                "capsule",
                (-0.16, 0.48, 0.18),
                (0.08, 0.0, 0.0),
                (0.035, 0.5, 0.035),
                "#fde68a",
                (
                    ("phrenic_scalene", "Scalenus anterior", (-0.14, 0.82, 0.16)),
                    ("phrenic_dome", "Diaphragmatic entry", (-0.18, 0.12, 0.22)),
                ),
                tissue="Nerves",
            ),
        ),
    ),
    _system(
        "renal_hepatobiliary",
        "Renal / Hepatobiliary",
        "Interactive 3D kidneys, adrenals, liver lobes, porta hepatis vessels, bile ducts, and gallbladder.",
        ("Renal", "Hepatobiliary", "Lobes", "Segments", "Vessels", "Ducts", "Adrenals"),
        (
            _structure(
                "right_kidney",
                "Right kidney",
                "Renal",
                "The right kidney sits slightly lower than the left because of the liver.",
                "Retroperitoneal, about T12 to L3, behind the liver, with the duodenum and the hepatic flexure in front.",
                "Right renal artery from the abdominal aorta, passing behind the inferior vena cava.",
                "A short right renal vein enters the inferior vena cava directly.",
                "Renal plexus from the celiac and aorticorenal ganglia, with vagal fibers.",
                "Infection in the perinephric fat can spread inside the renal fascia and present as a flank swelling.",
                "ellipsoid",
                (-0.48, 0.05, -0.05),
                (0.0, 0.0, -0.15),
                (0.22, 0.42, 0.18),
                "#c2410c",
                (
                    ("right_kidney_hilum", "Hilum", (-0.28, 0.05, 0.08)),
                    ("right_kidney_pole", "Upper pole", (-0.48, 0.46, -0.05)),
                ),
            ),
            _structure(
                "left_kidney",
                "Left kidney",
                "Renal",
                "The higher of the two kidneys, related to the spleen and pancreas.",
                "Retroperitoneal and slightly higher than the right kidney, related to the spleen, pancreas, and left colic flexure.",
                "Left renal artery from the abdominal aorta.",
                "The left renal vein crosses in front of the aorta and receives the left gonadal and left suprarenal veins before reaching the inferior vena cava.",
                "Renal plexus, as on the right.",
                "Compression of the left renal vein between the aorta and the superior mesenteric artery can cause left flank pain and hematuria.",
                "ellipsoid",
                (0.52, 0.28, -0.05),
                (0.0, 0.0, 0.12),
                (0.22, 0.42, 0.18),
                "#ea580c",
                (
                    ("left_kidney_hilum", "Hilum", (0.32, 0.28, 0.08)),
                    ("left_kidney_vein", "Left renal vein", (0.12, 0.28, 0.08)),
                ),
            ),
            _structure(
                "liver",
                "Liver",
                "Hepatobiliary",
                "The largest solid organ in the right upper abdomen.",
                "Lies under the right dome of the diaphragm, from the right body wall across to the left midclavicular line.",
                "The hepatic artery proper provides about a quarter of the inflow and the portal vein about three quarters.",
                "Hepatic veins drain the parenchyma into the inferior vena cava. The portal vein is an inflow vessel, not the venous drainage.",
                "Hepatic plexus, with sympathetic fibers through the celiac plexus and parasympathetic fibers from the vagus.",
                "Portal hypertension opens portosystemic connections, including esophageal varices.",
                "ellipsoid",
                (-0.05, 0.62, 0.12),
                (0.15, 0.2, 0.0),
                (0.78, 0.32, 0.42),
                "#7f1d1d",
                (
                    ("liver_porta", "Porta hepatis", (0.02, 0.42, 0.4)),
                    ("liver_bare", "Bare area", (-0.15, 0.9, -0.12)),
                ),
            ),
            _structure(
                "gallbladder",
                "Gallbladder",
                "Hepatobiliary",
                "A pear-shaped sac on the underside of the liver that stores bile.",
                "Lies in the gallbladder fossa on the visceral surface of the liver, near the tip of the right ninth costal cartilage.",
                "Cystic artery, usually from the right hepatic artery, inside Calot triangle.",
                "Cystic veins drain into the portal vein and directly into the liver.",
                "Celiac plexus, with referred shoulder pain carried by the right phrenic nerve.",
                "A stone impacted in the gallbladder neck can compress the common hepatic duct.",
                "ellipsoid",
                (-0.38, 0.18, 0.38),
                (0.2, 0.0, -0.3),
                (0.14, 0.3, 0.14),
                "#65a30d",
                (
                    ("gallbladder_fundus", "Fundus", (-0.44, -0.1, 0.46)),
                    ("gallbladder_duct", "Cystic duct", (-0.22, 0.4, 0.28)),
                ),
            ),
        ),
    ),
)


def system_by_id(system_id: str) -> dict | None:
    for system in SYSTEMS:
        if system["id"] == system_id:
            return system
    return None


def structure_by_id(system: dict, structure_id: str) -> dict | None:
    for structure in system["structures"]:
        if structure["id"] == structure_id:
            return structure
    return None


ORIGINAL_STRUCTURE_IDS = {
    "cardiovascular": ("left_ventricle", "right_ventricle", "aortic_arch", "pulmonary_trunk"),
    "cns": ("cerebrum", "cerebellum", "midbrain", "medulla"),
    "respiratory": ("trachea", "bronchi", "right_lung", "left_lung"),
    "musculoskeletal": ("cervical_spine", "lumbar_spine", "glenohumeral_joint", "hip_joint"),
    "renal_hepatobiliary": ("right_kidney", "left_kidney", "liver", "gallbladder"),
}


def _assign_regions() -> None:
    for system in SYSTEMS:
        for structure in system["structures"]:
            structure["region"] = REGION_BY_ID.get(structure["id"], "")


def _require_text_block(value: object, keys: tuple[str, ...], label: str, structure_id: str) -> None:
    if value is None:
        return
    if not isinstance(value, dict) or set(value) != set(keys):
        raise RuntimeError(f"Anatomy {label} block drifted for {structure_id}.")
    for key in keys:
        if not isinstance(value[key], str):
            raise RuntimeError(f"Anatomy {label} {key} drifted for {structure_id}.")


def validate_curriculum(structure: dict) -> None:
    """Schema rules for the additive curriculum fields. Raises RuntimeError when invalid."""
    structure_id = str(structure.get("id") or "")
    region = structure.get("region")
    if region not in REGION_IDS:
        raise RuntimeError(f"Anatomy region drifted for {structure_id}.")
    codes = structure.get("cbme_codes")
    if not isinstance(codes, list) or len(codes) != len(set(codes)):
        raise RuntimeError(f"Anatomy cbme_codes drifted for {structure_id}.")
    for code in codes:
        if not isinstance(code, str) or CBME_CODE.fullmatch(code) is None:
            raise RuntimeError(f"Anatomy cbme code {code!r} is not an NMC AN code.")
    tags = structure.get("exam_tags")
    if not isinstance(tags, list) or len(tags) != len(set(tags)) or any(tag not in EXAM_TAGS for tag in tags):
        raise RuntimeError(f"Anatomy exam_tags drifted for {structure_id}.")
    if type(structure.get("high_yield")) is not bool:
        raise RuntimeError(f"Anatomy high_yield drifted for {structure_id}.")
    if not isinstance(structure.get("mnemonic"), str):
        raise RuntimeError(f"Anatomy mnemonic drifted for {structure_id}.")
    sources = structure.get("sources")
    if not isinstance(sources, list):
        raise RuntimeError(f"Anatomy sources drifted for {structure_id}.")
    for source in sources:
        if not isinstance(source, dict) or set(source) != set(SOURCE_KEYS):
            raise RuntimeError(f"Anatomy source drifted for {structure_id}.")
        if not str(source["work"]).strip() or not str(source["locator"]).strip():
            raise RuntimeError(f"Anatomy source drifted for {structure_id}.")
    status = structure.get("review_status")
    if status not in REVIEW_STATUSES:
        raise RuntimeError(f"Anatomy review_status drifted for {structure_id}.")
    reviewed = structure.get("last_reviewed")
    if status == "draft":
        if reviewed is not None:
            raise RuntimeError(f"Anatomy last_reviewed drifted for {structure_id}.")
    else:
        if not isinstance(reviewed, str):
            raise RuntimeError(f"Anatomy last_reviewed drifted for {structure_id}.")
        try:
            date.fromisoformat(reviewed)
        except ValueError as exc:
            raise RuntimeError(f"Anatomy last_reviewed drifted for {structure_id}.") from exc
    _require_text_block(structure.get("muscle"), MUSCLE_DETAIL_KEYS, "muscle", structure_id)
    _require_text_block(structure.get("nerve"), NERVE_DETAIL_KEYS, "nerve", structure_id)
    _require_text_block(structure.get("vessel"), VESSEL_DETAIL_KEYS, "vessel", structure_id)


def validate_catalog(systems: tuple | list | None = None) -> None:
    """Check system ids, structure ids, and curriculum fields. Tests call this. Import does not."""
    systems = SYSTEMS if systems is None else systems
    ids = tuple(system["id"] for system in systems)
    if systems is SYSTEMS and ids != SYSTEM_IDS:
        raise RuntimeError("Anatomy system ids drifted.")
    seen: dict[str, str] = {}
    for system in systems:
        for structure in system["structures"]:
            structure_id = structure["id"]
            if structure_id in seen:
                raise RuntimeError(
                    f"Anatomy structure id {structure_id} is duplicated in {seen[structure_id]} and {system['id']}."
                )
            seen[structure_id] = system["id"]
    reference = (
        "location",
        "arterial_supply",
        "venous_drainage",
        "innervation",
        "clinical_correlations",
    )
    for system in systems:
        structure_ids = [structure["id"] for structure in system["structures"]]
        if len(system["layers"]) < 2 or len(structure_ids) < 4:
            raise RuntimeError(f"Anatomy system {system['id']} is incomplete.")
        if system["id"] in ORIGINAL_STRUCTURE_IDS:
            original = ORIGINAL_STRUCTURE_IDS[system["id"]]
            if tuple(structure_ids[: len(original)]) != tuple(original):
                raise RuntimeError(f"Anatomy system {system['id']} no longer starts with its original structures.")
        for structure in system["structures"]:
            if structure["layer"] not in system["layers"]:
                raise RuntimeError(f"Anatomy layer drifted for {structure['id']}.")
            if structure.get("tissue", "") not in TISSUES:
                raise RuntimeError(f"Anatomy tissue drifted for {structure['id']}.")
            if len(structure["landmarks"]) != 2:
                raise RuntimeError(f"Anatomy landmarks drifted for {structure['id']}.")
            for key in reference:
                if not str(structure[key]).strip():
                    raise RuntimeError(f"Anatomy reference drifted for {structure['id']}.")
            if structure["tissue"] in MOTION_TISSUES:
                for key in ("origin", "insertion", "action"):
                    if not str(structure[key]).strip():
                        raise RuntimeError(f"Anatomy {key} drifted for {structure['id']}.")
            if structure["mesh"]["kind"] not in {"sphere", "ellipsoid", "capsule"}:
                raise RuntimeError(f"Anatomy mesh drifted for {structure['id']}.")
            validate_curriculum(structure)


def _warn_if_invalid() -> None:
    try:
        validate_catalog()
    except RuntimeError as exc:
        logger.warning("Anatomy catalog failed validation: %s", exc)


def _install_added_structures() -> None:
    from modules.student.anatomy_phase2 import added_structures

    for system_id, kwargs in added_structures():
        system = system_by_id(system_id)
        if system is None:
            raise RuntimeError(f"Anatomy system {system_id} is missing.")
        system["structures"].append(_structure(**kwargs))


def _install_heart_deep_structures() -> None:
    from modules.student.anatomy_heart_deep import heart_deep_layers, heart_deep_structures

    system = system_by_id("cardiovascular")
    if system is None:
        raise RuntimeError("Anatomy system cardiovascular is missing.")
    for layer in heart_deep_layers():
        if layer not in system["layers"]:
            system["layers"].append(layer)
    known = {item["id"] for item in system["structures"]}
    for kwargs in heart_deep_structures():
        parent_id = str(kwargs.get("parent_id") or "")
        if parent_id and parent_id not in known:
            raise RuntimeError(f"Heart deep parent {parent_id} is missing for {kwargs['structure_id']}.")
        structure = _structure(**kwargs)
        system["structures"].append(structure)
        known.add(structure["id"])


def _install_cns_dense_structures() -> None:
    from modules.student.anatomy_cns_dense import cns_dense_layers, cns_dense_regions, cns_dense_structures

    system = system_by_id("cns")
    if system is None:
        raise RuntimeError("Anatomy system cns is missing.")
    for layer in cns_dense_layers():
        if layer not in system["layers"]:
            system["layers"].append(layer)
    known = {item["id"] for item in system["structures"]}
    for kwargs in cns_dense_structures():
        structure_id = str(kwargs["structure_id"])
        if structure_id in known:
            raise RuntimeError(f"CNS dense structure {structure_id} already exists.")
        structure = _structure(**kwargs)
        system["structures"].append(structure)
        known.add(structure["id"])
    REGION_BY_ID.update(cns_dense_regions())


def _install_respiratory_dense_structures() -> None:
    from modules.student.anatomy_respiratory_dense import (
        respiratory_dense_layers,
        respiratory_dense_regions,
        respiratory_dense_structures,
    )

    system = system_by_id("respiratory")
    if system is None:
        raise RuntimeError("Anatomy system respiratory is missing.")
    system["layers"] = list(respiratory_dense_layers())
    # Keep existing Airway label aligned with the denser Airways chip.
    for structure in system["structures"]:
        if structure["layer"] == "Airway":
            structure["layer"] = "Airways"
            structure["mesh"]["layer"] = "Airways"
    known = {item["id"] for item in system["structures"]}
    for kwargs in respiratory_dense_structures():
        structure_id = str(kwargs["structure_id"])
        if structure_id in known:
            raise RuntimeError(f"Respiratory dense structure {structure_id} already exists.")
        structure = _structure(**kwargs)
        system["structures"].append(structure)
        known.add(structure["id"])
    REGION_BY_ID.update(respiratory_dense_regions())


def _install_renal_dense_structures() -> None:
    from modules.student.anatomy_renal_dense import (
        renal_dense_layers,
        renal_dense_regions,
        renal_dense_structures,
    )

    system = system_by_id("renal_hepatobiliary")
    if system is None:
        raise RuntimeError("Anatomy system renal_hepatobiliary is missing.")
    system["layers"] = list(renal_dense_layers())
    # Align phase-2 vessel and duct chips with the denser layer set.
    layer_by_id = {
        "hepatic_artery_proper": "Vessels",
        "portal_vein": "Vessels",
        "common_hepatic_duct": "Ducts",
        "cystic_duct": "Ducts",
        "bile_duct": "Ducts",
        "hepatic_segments": "Segments",
        "renal_hilum": "Renal",
    }
    for structure in system["structures"]:
        next_layer = layer_by_id.get(structure["id"])
        if next_layer:
            structure["layer"] = next_layer
            structure["mesh"]["layer"] = next_layer
    known = {item["id"] for item in system["structures"]}
    for kwargs in renal_dense_structures():
        structure_id = str(kwargs["structure_id"])
        if structure_id in known:
            raise RuntimeError(f"Renal dense structure {structure_id} already exists.")
        structure = _structure(**kwargs)
        system["structures"].append(structure)
        known.add(structure["id"])
    REGION_BY_ID.update(renal_dense_regions())


def _install_msk_deep_structures() -> None:
    from modules.student.anatomy_msk_deep import msk_deep_layers, msk_deep_structures
    from modules.student.anatomy_msk_dense import msk_dense_regions, msk_dense_structures

    system = system_by_id("musculoskeletal")
    if system is None:
        raise RuntimeError("Anatomy system musculoskeletal is missing.")
    system["layers"] = list(msk_deep_layers())
    known = {item["id"] for item in system["structures"]}
    for kwargs in (*msk_deep_structures(), *msk_dense_structures()):
        structure_id = str(kwargs["structure_id"])
        if structure_id in known:
            raise RuntimeError(f"MSK deep structure {structure_id} already exists.")
        structure = _structure(**kwargs)
        system["structures"].append(structure)
        known.add(structure["id"])
    REGION_BY_ID.update(msk_dense_regions())


def _normalize_msk_tissue_layers() -> None:
    """Align every MSK structure layer with its tissue tag for Bones/Ligaments/Muscles/Vessels/Nerves chips."""
    system = system_by_id("musculoskeletal")
    if system is None:
        return
    system["layers"] = ["Bones", "Ligaments", "Muscles", "Vessels", "Nerves"]
    for structure in system["structures"]:
        tissue = str(structure.get("tissue") or TISSUE_BY_ID.get(structure["id"], "")).strip()
        if tissue not in TISSUES - {""}:
            raise RuntimeError(f"MSK structure {structure['id']} is missing a tissue tag.")
        structure["tissue"] = tissue
        structure["layer"] = tissue
        structure["mesh"]["layer"] = tissue


def _install_digestive_system() -> None:
    global SYSTEMS
    from modules.student.anatomy_phase2b import digestive_system

    SYSTEMS = SYSTEMS + (digestive_system(_structure, _system),)


_install_added_structures()
_install_heart_deep_structures()
_install_cns_dense_structures()
_install_respiratory_dense_structures()
_install_renal_dense_structures()
_install_msk_deep_structures()
_normalize_msk_tissue_layers()
_install_digestive_system()
_assign_regions()
_warn_if_invalid()
