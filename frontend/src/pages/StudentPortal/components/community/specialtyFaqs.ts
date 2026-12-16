import type { StudentCommunityChannel } from "../../types";

export interface SpecialtyFaqItem {
  question: string;
  answer: string;
}

const TOPIC_FAQS: Record<string, SpecialtyFaqItem[]> = {
  anatomy: [
    {
      question: "How can I quickly recall the brachial plexus roots, trunks, divisions, cords, and branches?",
      answer:
        "Use 'Read That Damn Cadaver Book' (Roots C5–T1 -> Trunks -> Divisions -> Cords -> Branches) and group terminal nerves by cord: Lateral (Musculocutaneous, lateral root of Median), Posterior (Axillary, Radial), Medial (Ulnar, medial root of Median).",
    },
    {
      question: "Which vessels form the Circle of Willis and why are berry aneurysms common there?",
      answer:
        "Anteriorly: ACA + AComA + ICA; posteriorly: PComA + PCA (from basilar). Saccular aneurysms commonly occur at arterial bifurcations—especially AComA, PComA, and MCA—due to turbulent flow and thin tunica media.",
    },
    {
      question: "What are the key cranial nerve foramina in the skull base?",
      answer:
        "Cribriform plate (CN I), Optic canal (CN II), Superior orbital fissure (CN III, IV, V1, VI), Foramen rotundum (V2), Foramen ovale (V3), Internal acoustic meatus (CN VII, VIII), Jugular foramen (CN IX, X, XI), Hypoglossal canal (CN XII).",
    },
  ],
  physiology: [
    {
      question: "What shifts the oxyhemoglobin dissociation curve to the right vs left?",
      answer:
        "Right shift (unloads O2 to tissues): increased CO2, H+ (low pH), temperature, and 2,3-BPG ('CADET, face Right'). Left shift (higher O2 affinity): fetal Hb, CO, alkalosis, hypothermia.",
    },
    {
      question: "How does the Frank–Starling mechanism regulate stroke volume?",
      answer:
        "Increased venous return (preload) stretches ventricular myocytes, optimizing actin-myosin overlap and increasing contractility up to a physiological limit.",
    },
    {
      question: "Which nephron segment is responsible for the countercurrent multiplier?",
      answer:
        "The Loop of Henle: the descending limb is permeable to water only, while the thick ascending limb actively pumps Na+/K+/2Cl- (NKCC2) without water permeability, creating the medullary osmotic gradient.",
    },
  ],
  pathology: [
    {
      question: "How do coagulative, liquefactive, and caseous necrosis differ?",
      answer:
        "Coagulative (ischemia in heart/kidney) preserves tissue architecture; liquefactive (brain infarcts, bacterial abscesses) digests tissue via enzymes; caseous (TB granulomas) leaves cheese-like acellular debris.",
    },
    {
      question: "What distinguishes reversible from irreversible cell injury?",
      answer:
        "Reversible injury shows cellular swelling and fatty change; irreversible injury is marked by severe mitochondrial dysfunction, plasma membrane damage, and nuclear changes (pyknosis, karyorrhexis, karyolysis).",
    },
    {
      question: "How do TNM staging and histologic grading differ in oncology?",
      answer:
        "Grade reflects cellular differentiation and mitotic activity on biopsy; TNM Stage (Tumor size, Nodes, Metastasis) measures anatomic spread and is the stronger predictor of prognosis.",
    },
  ],
  pharmacology: [
    {
      question: "What is the clinical difference between zero-order and first-order elimination?",
      answer:
        "First-order eliminates a constant fraction per hour (constant half-life); zero-order (phenytoin, ethanol, high-dose aspirin) eliminates a constant amount due to enzyme saturation, so small dose increases can cause toxicity.",
    },
    {
      question: "How do beta-1 selective blockers differ from non-selective beta blockers?",
      answer:
        "Beta-1 selective agents (metoprolol, atenolol, bisoprolol) primarily target heart rate and renin release with lower risk of bronchospasm in asthma/COPD compared to non-selective agents like propranolol.",
    },
    {
      question: "What are the classic mechanisms of beta-lactam antibiotic resistance?",
      answer:
        "Beta-lactamase enzymatic hydrolysis (e.g., ESBLs), altered penicillin-binding proteins (e.g., MRSA mecA), reduced porin permeability, and active efflux pumps.",
    },
  ],
  "clinical-cases": [
    {
      question: "How do I structure a high-yield differential diagnosis for acute chest pain?",
      answer:
        "Rule out life-threatening causes first: ACS, aortic dissection, pulmonary embolism, tension pneumothorax, and esophageal rupture—then evaluate GI, musculoskeletal, and pericardial causes.",
    },
    {
      question: "What is the step-by-step approach to interpreting an ABG?",
      answer:
        "1) Check pH (acidemia vs alkalemia), 2) Match PaCO2 vs HCO3- for primary respiratory vs metabolic disorder, 3) Check compensation (Winter's formula for metabolic acidosis), 4) Calculate anion gap and delta-delta.",
    },
    {
      question: "What are the immediate priorities in the initial sepsis bundle?",
      answer:
        "Obtain lactate and blood cultures (before antibiotics if no delay), administer broad-spectrum IV antibiotics promptly, give 30 mL/kg crystalloid for hypotension or lactate >= 4 mmol/L, and start vasopressors if MAP < 65.",
    },
  ],
  research: [
    {
      question: "How do I frame a clinical question using PICO?",
      answer:
        "Define Population/Patient, Intervention/Exposure, Comparison, and Outcome—this narrows literature searches and clarifies study endpoints.",
    },
    {
      question: "When should I use a cohort study vs a case-control study?",
      answer:
        "Cohort studies follow exposed vs unexposed groups forward/backward to measure incidence and relative risk; case-control studies start with outcome (cases vs controls) and are ideal for rare diseases using odds ratios.",
    },
    {
      question: "How do sensitivity, specificity, and likelihood ratios guide test selection?",
      answer:
        "High sensitivity rules OUT disease when negative (SnNOut); high specificity rules IN disease when positive (SpPIn). Likelihood ratios combine both and are independent of disease prevalence.",
    },
  ],
  cardiology: [
    {
      question: "Walk through the staging and guideline-directed therapy of HFrEF.",
      answer:
        "Core 4 pillars for HFrEF (LVEF <= 40%): ARNI (or ACEi/ARB), evidence-based beta-blocker, MRA (spironolactone/eplerenone), and SGLT2 inhibitor—titrated to target doses with loop diuretics for congestion.",
    },
    {
      question: "What should we check systematically on every 12-lead ECG?",
      answer:
        "Rate, Rhythm, Axis, Intervals (PR, QRS, QTc), Chamber hypertrophy/enlargement, and ST-segment/T-wave ischemic changes across contiguous leads.",
    },
    {
      question: "How do STEMI, NSTEMI, and unstable angina differ?",
      answer:
        "STEMI shows transmural injury (ST elevation / new LBBB) + elevated troponin; NSTEMI has elevated troponin without persistent ST elevation; unstable angina has ischemic symptoms without troponin rise.",
    },
  ],
  neurology: [
    {
      question: "How do upper motor neuron (UMN) and lower motor neuron (LMN) lesions differ?",
      answer:
        "UMN lesions cause spasticity, hyperreflexia, and Babinski sign; LMN lesions cause flaccid weakness, hyporeflexia, fasciculations, and early muscle atrophy.",
    },
    {
      question: "What is the acute stroke imaging and thrombolysis window checklist?",
      answer:
        "Obtain non-contrast head CT immediately to rule out hemorrhage; assess NIHSS, glucose, BP (< 185/110 for IV thrombolysis), and time last known well (<= 4.5h IV thrombolysis; up to 24h for mechanical thrombectomy with perfusion mismatch).",
    },
    {
      question: "How do MCA, ACA, and PCA strokes present clinically?",
      answer:
        "ACA: contralateral leg > arm weakness; MCA: contralateral face/arm > leg weakness + aphasia (dominant) or neglect (non-dominant); PCA: contralateral homonymous hemianopia with macular sparing.",
    },
  ],
};

const GENERAL_FAQS: SpecialtyFaqItem[] = [
  {
    question: "How do I use the Student Lounge and Specialty rooms effectively?",
    answer:
      "Use Student Lounge for cross-topic questions and study tips, and switch to Specialty rooms for focused subject discussions, PDF notes, and exam prep.",
  },
  {
    question: "Can I bookmark important explanations for exam revision?",
    answer:
      "Yes—click the bookmark icon on any message to save it privately to your Saved Study Notes list.",
  },
  {
    question: "How do I invite classmates to a study group or specialty room?",
    answer:
      "Owners and moderators can share the invite code shown under the room title for private groups. Open specialty rooms join automatically when you open them.",
  },
];

export function faqsForChannel(channel: StudentCommunityChannel | null, fallbackSlug?: string): SpecialtyFaqItem[] {
  if (!channel) {
    const key = (fallbackSlug || "").trim().toLowerCase();
    return TOPIC_FAQS[key] ?? GENERAL_FAQS;
  }
  if (channel.kind === "general") {
    return GENERAL_FAQS;
  }
  const slugKey = channel.slug.trim().toLowerCase();
  if (TOPIC_FAQS[slugKey]) {
    return TOPIC_FAQS[slugKey];
  }
  const nameKey = channel.name.trim().toLowerCase().replace(/\s+/g, "-");
  if (TOPIC_FAQS[nameKey]) {
    return TOPIC_FAQS[nameKey];
  }
  const tagKey = (channel.specialty_tag || "").trim().toLowerCase().replace(/\s+/g, "-");
  if (tagKey && TOPIC_FAQS[tagKey]) {
    return TOPIC_FAQS[tagKey];
  }

  const label = channel.name || channel.specialty_tag || "this specialty";
  return [
    {
      question: `What are the high-yield core concepts to master first in ${label}?`,
      answer: `Start with foundational anatomy/mechanisms in ${label}, build a one-page summary sheet of key classifications, and practice clinical vignettes with peers in this room.`,
    },
    {
      question: `Which clinical red flags and diagnostic workups are essential in ${label}?`,
      answer: `Focus on life-threatening presentations, first-line diagnostic tests, and initial stabilization steps specific to ${label}.`,
    },
    {
      question: `How can we share and review ${label} study notes together?`,
      answer: `Attach PDFs or plain-text notes (up to 10 MB) in this room, bookmark high-yield replies into Saved Study Notes, and use 'Ask in room' to quiz each other.`,
    },
  ];
}
