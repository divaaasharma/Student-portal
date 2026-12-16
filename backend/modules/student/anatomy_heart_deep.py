"""Deep-dive heart atlas parts for paid-style chamber study.

Each row is a child of a surface chamber, valve, vessel, or covering.
Students open a region in the studio, then drill into walls, openings,
internal features, and clinical relations without leaving the heart view.
"""

from __future__ import annotations


def _part(
    structure_id: str,
    name: str,
    layer: str,
    parent_id: str,
    summary: str,
    location: str,
    arterial_supply: str,
    venous_drainage: str,
    innervation: str,
    clinical_correlations: str,
    color: str,
    mark_a: str,
    mark_b: str,
    *,
    tissue: str = "",
    kind: str = "sphere",
    index: int = 0,
) -> dict:
    column = index % 6
    row = index // 6
    x = -0.85 + column * 0.28
    y = 0.72 - row * 0.22
    return {
        "structure_id": structure_id,
        "name": name,
        "layer": layer,
        "parent_id": parent_id,
        "summary": summary,
        "location": location,
        "arterial_supply": arterial_supply,
        "venous_drainage": venous_drainage,
        "innervation": innervation,
        "clinical_correlations": clinical_correlations,
        "kind": kind,
        "position": (x, y, 0.08),
        "rotation": (0.0, 0.0, 0.0),
        "scale": (0.08, 0.07, 0.07),
        "color": color,
        "landmarks": (
            (f"{structure_id}_a", mark_a, (x + 0.1, y + 0.08, 0.2)),
            (f"{structure_id}_b", mark_b, (x - 0.08, y - 0.08, 0.0)),
        ),
        "tissue": tissue,
    }


def heart_deep_structures() -> tuple[dict, ...]:
    heart = "Cardiac plexus (sympathetic T1–T4 and vagal parasympathetic fibers)."
    coronary_variable = (
        "Coronary branches reach this wall. Which named artery does so varies, "
        "so a single artery is not stated as the only supply."
    )
    wall_veins = "Small veins of the wall join the cardiac veins or open directly into a chamber."
    rows: list[dict] = []
    n = 0

    def add(**kwargs: object) -> None:
        nonlocal n
        rows.append(_part(**kwargs, index=n))  # type: ignore[arg-type]
        n += 1

    # Shared wall layers — study these under any chamber.
    add(
        structure_id="endocardium",
        name="Endocardium",
        layer="Walls",
        parent_id="left_ventricle",
        summary="Thin inner lining of the heart chambers. It is continuous with the endothelium of vessels entering and leaving the heart.",
        location="Lines every chamber and covers the valves on the chamber side.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Infective endocarditis settles on the endocardial surface of valves and chamber walls.",
        color="#fda4af",
        mark_a="Chamber lining",
        mark_b="Valve surface",
    )
    add(
        structure_id="myocardium",
        name="Myocardium",
        layer="Walls",
        parent_id="left_ventricle",
        summary="The contractile muscle mass of the heart. Thickness is greatest in the left ventricle and least in the atria.",
        location="Between endocardium and epicardium in every chamber wall and in the interventricular septum.",
        arterial_supply="Coronary arteries. Occlusion here produces myocardial infarction.",
        venous_drainage="Cardiac veins into the coronary sinus, or Thebesian veins into a chamber.",
        innervation=heart,
        clinical_correlations="Infarction, hypertrophy, and cardiomyopathy are diseases of this layer.",
        color="#e11d48",
        mark_a="Ventricular wall",
        mark_b="Septal muscle",
    )
    add(
        structure_id="epicardium",
        name="Epicardium (visceral pericardium)",
        layer="Walls",
        parent_id="pericardium",
        summary="Visceral serous pericardium on the outer surface of the heart. Fat and coronary vessels run in this layer.",
        location="Covers the heart surface and reflects onto the great vessels.",
        arterial_supply="Coronary and pericardiacophrenic branches.",
        venous_drainage="Cardiac veins and pericardiacophrenic veins.",
        innervation="Shares cardiac plexus fibers; pain from visceral pericardium is poorly localized.",
        clinical_correlations="Epicardial fat and vessels are the surgical plane for coronary bypass grafting.",
        color="#fecdd3",
        mark_a="Outer surface",
        mark_b="Coronary fat",
    )

    # Left atrium deep dive
    add(
        structure_id="left_atrial_appendage",
        name="Left atrial appendage",
        layer="Chambers",
        parent_id="left_atrium",
        summary="A narrow, trabeculated outpouching of the left atrium. It is a common site of thrombus in atrial fibrillation.",
        location="Projects leftward and anteriorly from the left atrium, overlapping the left atrioventricular groove.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Appendage closure or excision is used to reduce embolic risk in selected patients with atrial fibrillation.",
        color="#be123c",
        mark_a="Appendage tip",
        mark_b="Orifice into atrium",
    )
    add(
        structure_id="left_atrial_posterior_wall",
        name="Left atrial posterior wall",
        layer="Walls",
        parent_id="left_atrium",
        summary="Forms most of the base of the heart. The four pulmonary veins open here.",
        location="Posterior surface of the left atrium, related to the oesophagus and descending aorta.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Related to the oesophagus — left atrial enlargement can cause dysphagia, and ablation can risk atrio-oesophageal injury.",
        color="#9f1239",
        mark_a="Pulmonary vein field",
        mark_b="Oesophageal relation",
    )
    add(
        structure_id="pulmonary_vein_openings",
        name="Pulmonary vein openings",
        layer="Internal",
        parent_id="left_atrium",
        summary="Usually four openings — two right and two left pulmonary veins — that return oxygenated blood to the left atrium.",
        location="On the posterior wall of the left atrium.",
        arterial_supply="Not chamber myocardium; the veins themselves have their own vasa.",
        venous_drainage="These openings are the venous return of the lungs.",
        innervation=heart,
        clinical_correlations="Ectopic foci near pulmonary vein ostia trigger many cases of atrial fibrillation; isolation of these veins is a common ablation target.",
        color="#fb7185",
        mark_a="Right pulmonary veins",
        mark_b="Left pulmonary veins",
    )
    add(
        structure_id="interatrial_septum",
        name="Interatrial septum",
        layer="Internal",
        parent_id="left_atrium",
        summary="The wall between the atria. On the right side it shows the fossa ovalis; on the left it is smoother.",
        location="Between right and left atria, continuous inferiorly with the atrioventricular septum.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="A patent foramen ovale or atrial septal defect allows interatrial shunting.",
        color="#f43f5e",
        mark_a="Fossa ovalis (right face)",
        mark_b="Left atrial face",
    )
    add(
        structure_id="fossa_ovalis",
        name="Fossa ovalis",
        layer="Internal",
        parent_id="right_atrium",
        summary="A thin oval depression in the right face of the interatrial septum — remnant of the fetal foramen ovale.",
        location="In the interatrial septum, above the opening of the inferior vena cava.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Incomplete closure leaves a patent foramen ovale, a route for paradoxical embolism.",
        color="#fb7185",
        mark_a="Limbus of fossa",
        mark_b="Floor of fossa",
    )

    # Right atrium deep dive
    add(
        structure_id="right_atrial_appendage",
        name="Right atrial appendage",
        layer="Chambers",
        parent_id="right_atrium",
        summary="A broad, triangular appendage of the right atrium with pectinate muscles.",
        location="Overlaps the aortic root and the right atrioventricular groove from the right.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Used surgically as a cannulation and pacing site; thrombus is less common here than in the left appendage but can occur.",
        color="#9f1239",
        mark_a="Appendage tip",
        mark_b="Crista terminalis border",
    )
    add(
        structure_id="crista_terminalis",
        name="Crista terminalis",
        layer="Internal",
        parent_id="right_atrium",
        summary="A muscular ridge separating the smooth venous component of the right atrium from the rough pectinate (appendage) part.",
        location="Runs from the superior vena cava opening down toward the inferior vena cava opening on the right atrial wall.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="Near the sinuatrial node at its superior end.",
        clinical_correlations="The sinuatrial node lies at the superior end of the crista, where the superior vena cava meets the atrium.",
        color="#e11d48",
        mark_a="Superior (SA) end",
        mark_b="Inferior end",
    )
    add(
        structure_id="caval_openings",
        name="Superior and inferior vena cava openings",
        layer="Internal",
        parent_id="right_atrium",
        summary="Systemic venous return enters the right atrium through the superior and inferior venae cavae.",
        location="Superior vena cava opens into the upper part of the right atrium; inferior vena cava opens inferiorly, guarded in part by the Eustachian valve remnant.",
        arterial_supply="Vasa of the caval walls.",
        venous_drainage="These are the venous inflows themselves.",
        innervation=heart,
        clinical_correlations="Central venous catheters and pacing leads enter through these routes; IVC filters and congenital anomalies alter flow patterns.",
        color="#1d4ed8",
        mark_a="SVC opening",
        mark_b="IVC opening",
    )
    add(
        structure_id="coronary_sinus_opening",
        name="Coronary sinus opening",
        layer="Internal",
        parent_id="right_atrium",
        summary="The coronary sinus returns most cardiac venous blood into the right atrium near the interatrial septum.",
        location="Between the opening of the inferior vena cava and the tricuspid orifice, often guarded by the Thebesian valve.",
        arterial_supply="Nearby atrial wall coronary twigs.",
        venous_drainage="This is the main cardiac venous outlet.",
        innervation=heart,
        clinical_correlations="Landmark for the atrioventricular node (triangle of Koch) and for coronary-sinus pacing leads.",
        color="#2563eb",
        mark_a="Ostium",
        mark_b="Thebesian valve",
    )
    add(
        structure_id="triangle_of_koch",
        name="Triangle of Koch",
        layer="Internal",
        parent_id="right_atrium",
        summary="A triangular region of the right atrial septal wall that marks the atrioventricular node.",
        location="Bounded by the tendon of Todaro, the coronary sinus ostium, and the septal leaflet of the tricuspid valve.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="Contains the atrioventricular node.",
        clinical_correlations="Ablation near this triangle risks atrioventricular block.",
        color="#d97706",
        mark_a="Coronary sinus limb",
        mark_b="Tricuspid septal leaflet",
    )

    # Left ventricle deep dive
    add(
        structure_id="left_ventricular_apex",
        name="Left ventricular apex",
        layer="Chambers",
        parent_id="left_ventricle",
        summary="The tip of the left ventricle forms the apex of the heart, pointing down, forward, and to the left.",
        location="Usually in the left fifth intercostal space near the midclavicular line in adults.",
        arterial_supply="Terminal branches of the anterior interventricular artery.",
        venous_drainage="Great cardiac vein territory.",
        innervation=heart,
        clinical_correlations="The apex beat is palpated here; apical thrombus can form after anterior infarction.",
        color="#b42318",
        mark_a="Apex beat",
        mark_b="Apical cavity",
    )
    add(
        structure_id="left_ventricular_walls",
        name="Left ventricular walls",
        layer="Walls",
        parent_id="left_ventricle",
        summary="Thick myocardium forming anterior, lateral (obtuse), inferior (diaphragmatic), and septal walls.",
        location="Surrounds the left ventricular cavity from base (mitral and aortic orifices) to apex.",
        arterial_supply="Anterior interventricular and circumflex arteries, with variable right-coronary contribution to the inferior wall.",
        venous_drainage="Great, middle, and posterior cardiac veins into the coronary sinus.",
        innervation=heart,
        clinical_correlations="Regional wall-motion abnormalities on echo map to coronary territories after infarction.",
        color="#9f1239",
        mark_a="Anterior wall",
        mark_b="Inferior wall",
    )
    add(
        structure_id="lv_papillary_muscles",
        name="Left ventricular papillary muscles",
        layer="Internal",
        parent_id="left_ventricle",
        summary="Anterolateral and posteromedial papillary muscles tether the mitral leaflets through chordae tendineae.",
        location="Arise from the ventricular wall and project into the cavity toward the mitral orifice.",
        arterial_supply="Dual supply is common for the posteromedial papillary muscle; ischaemia here can cause acute mitral regurgitation.",
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Papillary muscle rupture after infarction produces acute severe mitral regurgitation.",
        color="#e11d48",
        mark_a="Anterolateral papillary",
        mark_b="Posteromedial papillary",
    )
    add(
        structure_id="chordae_tendineae",
        name="Chordae tendineae",
        layer="Internal",
        parent_id="mitral_valve",
        summary="Fibrous cords from papillary muscles to valve leaflets that prevent leaflet prolapse into the atrium in systole.",
        location="Within both ventricles, densest under the mitral and tricuspid valves.",
        arterial_supply="Share the papillary and leaflet supply.",
        venous_drainage=wall_veins,
        innervation="Largely connective tissue; nearby myocardium is innervated by the cardiac plexus.",
        clinical_correlations="Elongation or rupture of chordae contributes to mitral valve prolapse and regurgitation.",
        color="#fb7185",
        mark_a="Primary chordae",
        mark_b="Leaflet attachment",
    )
    add(
        structure_id="interventricular_septum",
        name="Interventricular septum",
        layer="Internal",
        parent_id="left_ventricle",
        summary="Muscular septum between the ventricles, with a thin membranous part superiorly near the aortic and tricuspid valves.",
        location="Oblique wall between left and right ventricles; forms part of the left ventricular outflow tract on the left face.",
        arterial_supply="Septal perforators of the anterior interventricular artery, with posterior septal branches from the posterior descending artery.",
        venous_drainage=wall_veins,
        innervation="Contains the atrioventricular bundle and its branches.",
        clinical_correlations="Ventricular septal defect and post-infarct septal rupture are lesions of this wall; bundle-branch block reflects conduction within it.",
        color="#be123c",
        mark_a="Muscular septum",
        mark_b="Membranous septum",
    )
    add(
        structure_id="left_ventricular_outflow",
        name="Left ventricular outflow tract",
        layer="Internal",
        parent_id="left_ventricle",
        summary="Smooth outflow path from the left ventricle into the aortic valve, bounded by the interventricular septum and the anterior mitral leaflet.",
        location="Between the mitral orifice and the aortic valve at the base of the left ventricle.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Hypertrophic cardiomyopathy can obstruct this tract in systole (LVOTO).",
        color="#f43f5e",
        mark_a="Septal wall",
        mark_b="Aortic orifice",
    )

    # Right ventricle deep dive
    add(
        structure_id="right_ventricular_inflow",
        name="Right ventricular inflow (tricuspid region)",
        layer="Internal",
        parent_id="right_ventricle",
        summary="The rough trabeculated inflow portion of the right ventricle beneath the tricuspid valve.",
        location="From the right atrioventricular orifice toward the apex of the right ventricle.",
        arterial_supply="Often right coronary artery territory; patterns vary.",
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Right ventricular infarction accompanies some inferior infarcts when the right coronary artery is occluded.",
        color="#9f1239",
        mark_a="Tricuspid orifice",
        mark_b="Trabeculae carneae",
    )
    add(
        structure_id="moderator_band",
        name="Moderator band (septomarginal trabecula)",
        layer="Internal",
        parent_id="right_ventricle",
        summary="A muscular band from the interventricular septum to the anterior papillary muscle of the right ventricle. It carries part of the right bundle branch.",
        location="Crossing the right ventricular cavity near the apex.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="Conveys right bundle-branch fibers.",
        clinical_correlations="A landmark in echocardiography and congenital surgery; injury can affect right ventricular conduction.",
        color="#d97706",
        mark_a="Septal origin",
        mark_b="Anterior papillary insertion",
    )
    add(
        structure_id="infundibulum",
        name="Infundibulum (conus arteriosus)",
        layer="Internal",
        parent_id="right_ventricle",
        summary="Smooth outflow portion of the right ventricle leading to the pulmonary valve.",
        location="Superior and leftward part of the right ventricle, below the pulmonary trunk.",
        arterial_supply="Conal (infundibular) branch of the right coronary artery is common.",
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Infundibular stenosis can obstruct right ventricular outflow in congenital heart disease.",
        color="#fb7185",
        mark_a="Pulmonary orifice",
        mark_b="Supraventricular crest",
    )
    add(
        structure_id="rv_papillary_muscles",
        name="Right ventricular papillary muscles",
        layer="Internal",
        parent_id="right_ventricle",
        summary="Anterior, posterior, and septal papillary muscles support the three tricuspid leaflets via chordae.",
        location="Within the right ventricular cavity beneath the tricuspid valve.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Distortion after right ventricular dilatation contributes to functional tricuspid regurgitation.",
        color="#e11d48",
        mark_a="Anterior papillary",
        mark_b="Septal papillary",
    )

    # Valve deep features
    add(
        structure_id="mitral_annulus",
        name="Mitral annulus",
        layer="Valves",
        parent_id="mitral_valve",
        summary="Fibrous ring supporting the mitral leaflets at the left atrioventricular junction.",
        location="Between left atrium and left ventricle; continuous with the cardiac fibrous skeleton.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation=heart,
        clinical_correlations="Annular dilatation in left ventricular remodeling causes functional mitral regurgitation.",
        color="#e11d48",
        mark_a="Anterior annulus",
        mark_b="Posterior annulus",
    )
    add(
        structure_id="aortic_sinuses",
        name="Aortic sinuses of Valsalva",
        layer="Valves",
        parent_id="aortic_valve",
        summary="Three dilations above the aortic cusps. The right and left coronary arteries usually arise from the right and left sinuses.",
        location="At the root of the ascending aorta, immediately above the aortic valve.",
        arterial_supply="Coronary ostia open from these sinuses.",
        venous_drainage="Vasa of the aortic root.",
        innervation="Cardiac plexus around the aortic root.",
        clinical_correlations="Sinus aneurysm, coronary ostial stenosis, and root abscess in endocarditis involve this region.",
        color="#f43f5e",
        mark_a="Left coronary sinus",
        mark_b="Right coronary sinus",
    )

    # Coronary tree extras
    add(
        structure_id="left_coronary_artery",
        name="Left coronary artery (main stem)",
        layer="Vessels",
        parent_id="",
        summary="Short trunk arising from the left aortic sinus. It divides into the anterior interventricular (LAD) and circumflex arteries.",
        location="Between the pulmonary trunk and the left atrial appendage in the left atrioventricular groove origin.",
        arterial_supply="This is an artery; its wall is nourished by vasa vasorum.",
        venous_drainage="Companion veins join the great cardiac vein / coronary sinus.",
        innervation="Cardiac plexus on the coronary arteries.",
        clinical_correlations="Left main occlusion threatens a large portion of the left ventricle and is a surgical emergency pattern.",
        color="#be123c",
        mark_a="Left aortic sinus origin",
        mark_b="Bifurcation into LAD and Cx",
        tissue="Vessels",
        kind="capsule",
    )
    add(
        structure_id="posterior_descending_artery",
        name="Posterior descending artery",
        layer="Vessels",
        parent_id="right_coronary_artery",
        summary="Runs in the posterior interventricular groove toward the apex. It may arise from the right coronary artery or from the circumflex; which pattern is present varies.",
        location="Posterior interventricular groove on the diaphragmatic surface of the heart.",
        arterial_supply="This is a coronary branch; wall supply is from vasa vasorum.",
        venous_drainage="Middle cardiac vein runs with it.",
        innervation="Cardiac plexus on the coronary arteries.",
        clinical_correlations="Occlusion threatens the inferior wall and posterior septum. Whether this artery arises from the right coronary or the circumflex varies, so the parent artery is not stated as one fixed pattern.",
        color="#9f1239",
        mark_a="Posterior IV groove",
        mark_b="Toward apex",
        tissue="Vessels",
        kind="capsule",
    )
    add(
        structure_id="great_cardiac_vein",
        name="Great cardiac vein",
        layer="Vessels",
        parent_id="coronary_sinus",
        summary="Begins at the apex, ascends in the anterior interventricular groove with the LAD, then turns into the left atrioventricular groove to become the coronary sinus.",
        location="Anterior interventricular and left atrioventricular grooves.",
        arterial_supply="Vasa from nearby coronary arteries.",
        venous_drainage="Drains into the coronary sinus.",
        innervation="Cardiac plexus beside the vessels.",
        clinical_correlations="Landmark vein accompanying the LAD during anterior cardiac surgery.",
        color="#1d4ed8",
        mark_a="Anterior IV groove",
        mark_b="Into coronary sinus",
        tissue="Vessels",
        kind="capsule",
    )

    # Conduction deep dive
    add(
        structure_id="right_bundle_branch",
        name="Right bundle branch",
        layer="Conduction",
        parent_id="atrioventricular_bundle",
        summary="Continuation of the atrioventricular bundle along the right side of the interventricular septum toward the moderator band and right ventricular apex.",
        location="Right septal surface of the interventricular septum.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="This is conduction tissue.",
        clinical_correlations="Right bundle-branch block widens the QRS with an rSR' pattern in right precordial leads.",
        color="#b45309",
        mark_a="Septal course",
        mark_b="Toward moderator band",
    )
    add(
        structure_id="left_bundle_branch",
        name="Left bundle branch",
        layer="Conduction",
        parent_id="atrioventricular_bundle",
        summary="Fans on the left septal surface into fascicles that activate the left ventricle.",
        location="Left face of the interventricular septum beneath the aortic valve.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="This is conduction tissue.",
        clinical_correlations="Left bundle-branch block and fascicular blocks alter the QRS and can mark ischaemic or cardiomyopathic disease.",
        color="#d97706",
        mark_a="Left septal surface",
        mark_b="Fascicular spread",
    )
    add(
        structure_id="purkinje_fibers",
        name="Purkinje fibers",
        layer="Conduction",
        parent_id="atrioventricular_bundle",
        summary="Terminal conduction fibers beneath the endocardium that activate ventricular myocardium rapidly.",
        location="Subendocardial network in both ventricles, densest toward the apex.",
        arterial_supply=coronary_variable,
        venous_drainage=wall_veins,
        innervation="Specialized conduction myocardium.",
        clinical_correlations="Purkinje-related ectopy can trigger ventricular arrhythmias.",
        color="#f59e0b",
        mark_a="Subendocardial net",
        mark_b="Apical ramifications",
    )

    # Pericardium deep dive
    add(
        structure_id="fibrous_pericardium",
        name="Fibrous pericardium",
        layer="Coverings",
        parent_id="pericardium",
        summary="Tough outer sac fused with the diaphragmatic central tendon and continuous with the adventitia of the great vessels.",
        location="Middle mediastinum, enclosing the heart and great-vessel roots.",
        arterial_supply="Pericardiacophrenic and musculophrenic arteries.",
        venous_drainage="Pericardiacophrenic veins.",
        innervation="Phrenic nerves (sensitive).",
        clinical_correlations="Limits acute dilatation; rapid fluid accumulation raises intrapericardial pressure (tamponade).",
        color="#fecdd3",
        mark_a="Diaphragmatic attachment",
        mark_b="Great-vessel cuff",
    )
    add(
        structure_id="transverse_pericardial_sinus",
        name="Transverse pericardial sinus",
        layer="Coverings",
        parent_id="pericardium",
        summary="A passage behind the aortic and pulmonary trunks and in front of the atria — used surgically to pass a ligature around the great arteries.",
        location="Superiorly within the pericardial cavity at the arterial roots.",
        arterial_supply="Pericardial vessels.",
        venous_drainage="Pericardiacophrenic veins.",
        innervation="Phrenic and cardiac plexus nearby.",
        clinical_correlations="Surgical landmark for clamping the aorta and pulmonary trunk.",
        color="#fda4af",
        mark_a="Behind great arteries",
        mark_b="In front of atria",
    )
    add(
        structure_id="oblique_pericardial_sinus",
        name="Oblique pericardial sinus",
        layer="Coverings",
        parent_id="pericardium",
        summary="A recess behind the left atrium, between the pulmonary veins — shaped like an inverted U.",
        location="Posterior pericardial cavity behind the left atrium.",
        arterial_supply="Pericardial vessels.",
        venous_drainage="Pericardiacophrenic veins.",
        innervation="Phrenic and cardiac plexus nearby.",
        clinical_correlations="Fluid or clot can collect here after cardiac surgery.",
        color="#fb7185",
        mark_a="Behind left atrium",
        mark_b="Between pulmonary veins",
    )

    return tuple(rows)


def heart_deep_layers() -> tuple[str, ...]:
    return ("Walls", "Internal")
