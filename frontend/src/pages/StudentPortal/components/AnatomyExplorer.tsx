import React, { useEffect, useMemo, useRef, useState } from "react";
import { Bone } from "lucide-react";
import { askAnatomy, fetchAnatomyRegion, fetchAnatomyRegions, fetchAnatomySystem, fetchAnatomySystems } from "../../../api/student";
import type { AnatomyAnswer, AnatomyRegionSummary, AnatomyStructure, AnatomySystemDetail, AnatomySystemSummary } from "../types";
import { card } from "../ui/tokens";
import {
  breadcrumbOf,
  childrenOf,
  deepPartsFor,
  describePart,
  parentIdOf,
  placementOf,
  rootStructures,
  spotterStructures,
} from "./anatomyPlacement";
import AbdominalRegions from "./AbdominalRegions";
import AnatomyViewport from "./AnatomyViewport";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

const SAMPLE_QUESTIONS = [
  "What is the clinical correlation of this structure?",
  "Which nerves supply this anatomical region?",
  "Describe the arterial supply of the heart in this view.",
];

const REFERENCE = [
  ["Location & Relations", "location"],
  ["Arterial Supply", "arterial_supply"],
  ["Venous Drainage", "venous_drainage"],
  ["Innervation", "innervation"],
  ["Clinical Correlation", "clinical_correlations"],
] as const;

const TISSUE_FILTERS = ["Bones", "Ligaments", "Muscles", "Vessels", "Nerves"] as const;

const MOTION = [
  ["Origin", "origin"],
  ["Insertion", "insertion"],
  ["Action", "action"],
] as const;

function learningFocus(structure: AnatomyStructure, landmarkName?: string): string {
  if (landmarkName && landmarkName !== structure.name) return `${structure.name} ${landmarkName}`;
  return structure.name;
}

function AnatomyLearningLinks({ structure, landmarkName }: { structure: AnatomyStructure; landmarkName?: string }) {
  const focus = learningFocus(structure, landmarkName);
  const links = [
    {
      label: "YouTube anatomy lesson",
      href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${focus} anatomy`)}`,
    },
    {
      label: "YouTube dissection walkthrough",
      href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${focus} anatomy dissection`)}`,
    },
    {
      label: "TeachMeAnatomy",
      href: `https://teachmeanatomy.info/?s=${encodeURIComponent(focus)}`,
    },
    {
      label: "Kenhub atlas",
      href: `https://www.kenhub.com/en/search?q=${encodeURIComponent(focus)}`,
    },
    {
      label: "PubMed",
      href: `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(`${focus} anatomy`)}`,
    },
    {
      label: "StatPearls",
      href: `https://www.ncbi.nlm.nih.gov/books/?term=${encodeURIComponent(`${focus} StatPearls`)}`,
    },
  ];
  return (
    <div className="mt-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">Learning resources</h3>
      <p className="mt-1 text-sm leading-6 text-[var(--sp-ink-soft)]">
        Videos and cited references for {landmarkName && landmarkName !== structure.name ? `${structure.name} · ${landmarkName}` : structure.name}.
      </p>
      <ul className="mt-2 space-y-1.5">
        {links.map((link) => (
          <li key={link.label}>
            <a
              href={link.href}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-semibold text-[var(--sp-action)] underline-offset-2 hover:underline"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

const SYSTEM_SHORT: Record<string, string> = {
  cardiovascular: "Cardiovascular",
  cns: "CNS",
  respiratory: "Respiratory",
  musculoskeletal: "Musculoskeletal",
  renal_hepatobiliary: "Renal / Liver",
  digestive: "Digestive",
};

type RefKey = (typeof REFERENCE)[number][1];
type StudioMode = "explore" | "spotter";
type AtlasMode = "systems" | "regions";
type LayerMode = "tissue" | "catalog";

interface QuizItem {
  landmarkId: string;
  landmarkName: string;
  structureId: string;
  structureName: string;
  correlation: string;
}

interface QuizState {
  items: QuizItem[];
  index: number;
  correct: number;
  feedback: { correct: boolean; item: QuizItem } | null;
  finished: boolean;
}

function errorText(err: unknown, fallback: string): string {
  const status = (err as { response?: { status?: number } })?.response?.status;
  if (status === 401) return "Sign in again to load the anatomy atlas.";
  if (!status && (err as { code?: string })?.code === "ERR_NETWORK") {
    return "Anatomy API is offline. Start it with: npm run api (port 8000).";
  }
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function shuffle<T>(items: T[]): T[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = next[i];
    next[i] = next[j];
    next[j] = swap;
  }
  return next;
}

function layerModeFor(atlas: AtlasMode, detail: AnatomySystemDetail | null): LayerMode {
  if (atlas === "regions") return "catalog";
  if (detail && detail.layers.length >= 2) return "catalog";
  return "tissue";
}

function layerLabel(layer: string): string {
  if (layer === "Airway") return "Airways";
  return layer;
}

function inLayer(structure: AnatomyStructure, activeLayer: string | null, mode: LayerMode): boolean {
  if (!activeLayer) return true;
  if (mode === "tissue") return structure.tissue === activeLayer;
  return structure.layer === activeLayer;
}

function defaultLayer(_detail: AnatomySystemDetail, _atlas: AtlasMode): string | null {
  return null;
}

function firstVisibleLandmark(
  detail: AnatomySystemDetail,
  activeLayer: string | null,
  mode: LayerMode,
): { structureId: string; landmarkId: string | null } | null {
  const visible = detail.structures.filter((item) => inLayer(item, activeLayer, mode));
  const structure = visible.find((item) => placementOf(item.id) === "surface") ?? visible[0];
  if (!structure) return null;
  return { structureId: structure.id, landmarkId: structure.landmarks[0]?.id ?? null };
}

function makeQuiz(system: AnatomySystemDetail): QuizState {
  const items = spotterStructures(system.structures).flatMap((structure) =>
    structure.landmarks.map((landmark) => ({
      landmarkId: landmark.id,
      landmarkName: landmark.name,
      structureId: structure.id,
      structureName: structure.name,
      correlation: structure.clinical_correlations,
    })),
  );
  return { items: shuffle(items), index: 0, correct: 0, feedback: null, finished: false };
}

const AnatomyExplorer: React.FC = () => {
  const [systems, setSystems] = useState<AnatomySystemSummary[]>([]);
  const [regions, setRegions] = useState<AnatomyRegionSummary[]>([]);
  const [atlas, setAtlas] = useState<AtlasMode>("systems");
  const [system, setSystem] = useState<AnatomySystemDetail | null>(null);
  const [layer, setLayer] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [landmarkId, setLandmarkId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<AnatomyAnswer | null>(null);
  const [loading, setLoading] = useState(true);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<StudioMode>("explore");
  const [sideTab, setSideTab] = useState<"reference" | "tutor">("reference");
  const [refField, setRefField] = useState<RefKey>("location");
  const [quiz, setQuiz] = useState<QuizState | null>(null);
  const openToken = useRef(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchAnatomySystems(), fetchAnatomyRegions()])
      .then(([items, regionItems]) => {
        if (cancelled) return null;
        setSystems(items);
        setRegions(regionItems);
        if (items[0]) return fetchAnatomySystem(items[0].id);
        return null;
      })
      .then((detail) => {
        if (cancelled || !detail) return;
        const nextLayer = defaultLayer(detail, "systems");
        const first = firstVisibleLandmark(detail, nextLayer, layerModeFor("systems", detail));
        setLayer(nextLayer);
        setSystem(detail);
        setSelectedId(first?.structureId ?? null);
        setLandmarkId(null);
        setSideTab("reference");
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorText(err, "The anatomy atlas could not be loaded."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openSystem = (systemId: string) => {
    setError("");
    setReply(null);
    setMode("explore");
    setQuiz(null);
    setAtlas("systems");
    setLayer(null);
    const token = ++openToken.current;
    fetchAnatomySystem(systemId)
      .then((detail) => {
        if (token !== openToken.current) return;
        const nextLayer = defaultLayer(detail, "systems");
        const first = firstVisibleLandmark(detail, nextLayer, layerModeFor("systems", detail));
        setLayer(nextLayer);
        setSystem(detail);
        setSelectedId(first?.structureId ?? null);
        setLandmarkId(null);
        setSideTab("reference");
        setRefField("location");
      })
      .catch((err) => setError(errorText(err, "That anatomy system could not be opened.")));
  };

  const openRelated = (systemId: string, structureId: string) => {
    setError("");
    setReply(null);
    setMode("explore");
    setQuiz(null);
    setAtlas("systems");
    setLayer(null);
    const token = ++openToken.current;
    fetchAnatomySystem(systemId)
      .then((detail) => {
        if (token !== openToken.current) return;
        const structure = detail.structures.find((item) => item.id === structureId);
        setSystem(detail);
        setLayer(null);
        setSelectedId(structureId);
        setLandmarkId(structure?.landmarks[0]?.id ?? null);
        setSideTab("reference");
        setRefField("location");
      })
      .catch((err) => setError(errorText(err, "That anatomy system could not be opened.")));
  };

  const openRegion = (regionId: string) => {
    setError("");
    setReply(null);
    setMode("explore");
    setQuiz(null);
    setAtlas("regions");
    setLayer(null);
    const token = ++openToken.current;
    fetchAnatomyRegion(regionId)
      .then((detail) => {
        if (token !== openToken.current) return;
        const view: AnatomySystemDetail = {
          id: detail.id,
          title: detail.title,
          summary: detail.summary,
          layers: [],
          structures: detail.structures,
        };
        const first = firstVisibleLandmark(view, null, "catalog");
        setSystem(view);
        setSelectedId(first?.structureId ?? null);
        setLandmarkId(null);
        setSideTab("reference");
        setRefField("location");
      })
      .catch((err) => setError(errorText(err, "That region could not be opened.")));
  };

  const enterExplore = () => {
    setMode("explore");
    setQuiz(null);
  };

  const enterSpotter = () => {
    if (!system) return;
    const next = makeQuiz(system);
    if (!next.items.length) return;
    setMode("spotter");
    setLayer(null);
    setSelectedId(null);
    setLandmarkId(null);
    setReply(null);
    setSideTab("reference");
    setQuiz(next);
  };

  const select = (structureId: string | null, landmarkIdNext: string | null) => {
    if (mode === "spotter" && quiz && !quiz.finished) {
      if (quiz.feedback || !structureId || placementOf(structureId) !== "surface") return;
      const item = quiz.items[quiz.index];
      const correct = structureId === item.structureId;
      setQuiz({
        ...quiz,
        correct: quiz.correct + (correct ? 1 : 0),
        feedback: { correct, item },
      });
      setSelectedId(item.structureId);
      setLandmarkId(item.landmarkId);
      setSideTab("reference");
      setRefField("clinical_correlations");
      setReply(null);
      return;
    }
    setSelectedId(structureId);
    setLandmarkId(landmarkIdNext);
    setReply(null);
  };

  const nextQuestion = () => {
    if (!quiz?.feedback) return;
    if (quiz.index + 1 >= quiz.items.length) {
      setQuiz({ ...quiz, finished: true });
      return;
    }
    setQuiz({ ...quiz, index: quiz.index + 1, feedback: null });
    setSelectedId(null);
    setLandmarkId(null);
  };

  const retryQuiz = () => {
    if (!system) return;
    setQuiz(makeQuiz(system));
    setSelectedId(null);
    setLandmarkId(null);
    setReply(null);
  };

  const ask = (text: string) => {
    const trimmed = text.trim();
    const tutorSystemId = atlas === "regions" ? selected?.system_id : system?.id;
    if (!tutorSystemId || !trimmed || asking) return;
    if (atlas === "regions" && !selected) return;
    setQuestion(trimmed);
    setAsking(true);
    setError("");
    setSideTab("tutor");
    askAnatomy({
      system_id: tutorSystemId,
      structure_id: selectedId,
      question: trimmed,
    })
      .then(setReply)
      .catch((err) => setError(errorText(err, "The anatomy tutor could not answer.")))
      .finally(() => setAsking(false));
  };

  const selected: AnatomyStructure | undefined = system?.structures.find((item) => item.id === selectedId);
  const activeLayerMode = layerModeFor(atlas, system);
  const layered = (system?.structures ?? []).filter((item) => mode === "spotter" || inLayer(item, layer, activeLayerMode));
  const deepParts = deepPartsFor(system?.structures ?? [], selected?.id);
  const inView = layer
    ? layered
    : rootStructures(layered).length
      ? rootStructures(layered)
      : layered;
  const listed = selected && !inView.some((item) => item.id === selected.id)
    ? [selected, ...inView.filter((item) => item.id !== selected.id)]
    : inView;
  const description = describePart(system?.structures ?? [], selectedId, landmarkId, system?.title ?? "");
  const trail = breadcrumbOf(system?.structures ?? [], selectedId);
  const layerChoices = atlas === "systems" && system && system.layers.length >= 2 ? system.layers : [...TISSUE_FILTERS];
  const tutorSystemId = atlas === "regions" ? selected?.system_id : system?.id;
  const spotterReady = Boolean(system && spotterStructures(system.structures).length);
  const landmark = selected?.landmarks.find((item) => item.id === landmarkId);
  const relatedStructures = (description?.related ?? [])
    .map((name) => (system?.structures ?? []).find((item) => item.name === name))
    .filter((item): item is AnatomyStructure => Boolean(item));
  const deepFocus = Boolean(selected && parentIdOf(selected));
  const referenceCopy = REFERENCE.find((item) => item[1] === refField);
  const target = quiz && !quiz.finished ? quiz.items[quiz.index] : null;
  const showGutMap = atlas === "systems" && system?.id === "digestive";
  const regionSystemIds = useMemo(
    () =>
      atlas === "regions"
        ? [...new Set((system?.structures ?? []).map((item) => item.system_id).filter((id): id is string => Boolean(id)))].sort()
        : [],
    [atlas, system],
  );

  return (
    <div className="grid min-w-0 max-w-full items-stretch gap-4 overflow-x-hidden lg:h-[calc(100vh-8rem)] lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <section className={`${card} relative min-h-[26rem] min-w-0 overflow-hidden p-0 lg:h-full lg:min-h-0`}>
        {showGutMap ? (
          <div className="h-full overflow-y-auto bg-[#e7eef6] px-3 pb-4 pt-40 sm:pt-36">
            <AbdominalRegions onPick={(structureId) => { setLayer(null); select(structureId, null); }} onOpenRelated={openRelated} />
          </div>
        ) : (
          <AnatomyViewport
            structures={system?.structures ?? []}
            layer={mode === "spotter" ? null : layer}
            layerMode={activeLayerMode}
            modelSystemId={atlas === "systems" ? system?.id ?? null : null}
            regionSystemIds={regionSystemIds}
            selectedId={selectedId}
            landmarkId={landmarkId}
            spotter={mode === "spotter"}
            deepFocus={deepFocus}
            onSelect={select}
          />
        )}
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-between p-2 sm:p-3">
          <div className="pointer-events-auto grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex rounded-full bg-[#071422]/80 p-0.5" role="group" aria-label="Atlas organization">
                <button
                  type="button"
                  className={["rounded-full px-2.5 py-1 text-xs font-semibold", atlas === "systems" ? "bg-white text-[#0B1E3F]" : "text-white"].join(" ")}
                  onClick={() => {
                    if (atlas === "systems") return;
                    const current = systems[0];
                    if (current) openSystem(current.id);
                  }}
                >
                  Systems
                </button>
                <button
                  type="button"
                  className={["rounded-full px-2.5 py-1 text-xs font-semibold", atlas === "regions" ? "bg-white text-[#0B1E3F]" : "text-white"].join(" ")}
                  onClick={() => {
                    if (atlas === "regions") return;
                    const current = regions.find((item) => item.structure_count > 0) ?? regions[0];
                    if (current) openRegion(current.id);
                  }}
                >
                  Regions
                </button>
              </div>
              <div className="flex rounded-full bg-[#071422]/80 p-0.5" role="group" aria-label="Studio mode">
                <button
                  type="button"
                  className={["rounded-full px-2.5 py-1 text-xs font-semibold", mode === "explore" ? "bg-white text-[#0B1E3F]" : "text-white"].join(" ")}
                  onClick={enterExplore}
                >
                  Explore
                </button>
                <button
                  type="button"
                  disabled={!spotterReady}
                  className={["rounded-full px-2.5 py-1 text-xs font-semibold disabled:opacity-40", mode === "spotter" ? "bg-white text-[#0B1E3F]" : "text-white"].join(" ")}
                  onClick={enterSpotter}
                >
                  Spotter Quiz
                </button>
              </div>
            </div>
            <div className="flex max-w-full items-center gap-2 overflow-x-auto">
              <div className="flex min-w-0 gap-1.5" role="group" aria-label={atlas === "systems" ? "Anatomy systems" : "Anatomy regions"}>
                {atlas === "systems"
                  ? systems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.title}
                    className={[
                      "max-w-full rounded-full px-2.5 py-1 text-left text-xs font-semibold",
                      system?.id === item.id ? "bg-white text-[#0B1E3F]" : "bg-[#071422]/75 text-white",
                    ].join(" ")}
                    onClick={() => openSystem(item.id)}
                  >
                    {SYSTEM_SHORT[item.id] ?? item.title}
                  </button>
                  ))
                  : regions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.title}
                    className={[
                      "max-w-full shrink-0 rounded-full px-2.5 py-1 text-left text-xs font-semibold",
                      system?.id === item.id ? "bg-white text-[#0B1E3F]" : "bg-[#071422]/75 text-white",
                    ].join(" ")}
                    onClick={() => openRegion(item.id)}
                  >
                    {item.title}
                  </button>
                  ))}
              </div>
            </div>
            {system && mode === "explore" && atlas === "systems" && (
              <div className="flex max-w-full gap-1.5 overflow-x-auto" role="group" aria-label="Layers">
                <button
                  type="button"
                  className={[
                    "rounded-full px-2.5 py-1 text-xs font-semibold",
                    layer === null ? "bg-[var(--sp-navy)] text-[var(--sp-navy-ink)]" : "bg-white/90 text-[#0B1E3F]",
                  ].join(" ")}
                  onClick={() => {
                    setLayer(null);
                    const first = system ? firstVisibleLandmark(system, null, activeLayerMode) : null;
                    setSelectedId(first?.structureId ?? null);
                    setLandmarkId(null);
                  }}
                >
                  All Layers
                </button>
                {layerChoices.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={[
                      "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
                      layer === item ? "bg-[var(--sp-navy)] text-[var(--sp-navy-ink)]" : "bg-white/90 text-[#0B1E3F]",
                    ].join(" ")}
                    onClick={() => {
                      setLayer(item);
                      const first = system ? firstVisibleLandmark(system, item, activeLayerMode) : null;
                      setSelectedId(first?.structureId ?? null);
                      setLandmarkId(null);
                    }}
                  >
                    {layerLabel(item)}
                  </button>
                ))}
              </div>
            )}
            {mode === "spotter" && quiz && (
              <div className="max-w-xl rounded-2xl bg-[#071422]/80 px-3 py-2 text-white backdrop-blur-sm" aria-live="polite">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {quiz.finished
                      ? "Spotter complete"
                      : quiz.feedback
                        ? quiz.feedback.correct
                          ? `Correct · ${quiz.feedback.item.landmarkName}`
                          : `Review · ${quiz.feedback.item.landmarkName}`
                        : `Identify & click: ${target?.landmarkName ?? ""}`}
                  </p>
                  <p className="text-xs font-semibold">
                    Score {quiz.correct}/{quiz.items.length}
                  </p>
                </div>
                {quiz.feedback && (
                  <p className="mt-1 max-h-24 overflow-y-auto text-xs leading-5 text-white/90">{quiz.feedback.item.correlation}</p>
                )}
                {quiz.feedback && !quiz.finished && (
                  <button type="button" className="mt-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#0B1E3F]" onClick={nextQuestion}>
                    {quiz.index + 1 >= quiz.items.length ? "Finish" : "Next landmark"}
                  </button>
                )}
                {quiz.finished && (
                  <button type="button" className="mt-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#0B1E3F]" onClick={retryQuiz}>
                    Retry quiz
                  </button>
                )}
              </div>
            )}
            {loading && <p className="text-sm text-white">Loading the atlas…</p>}
          </div>
        </div>
      </section>

      <section className={`${card} flex min-h-0 min-w-0 flex-col p-4 sm:p-5 lg:h-full lg:overflow-y-auto`}>
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--sp-action)]">
          <Bone size={16} />
          Interactive 3D Anatomy Studio
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2" role="tablist" aria-label="Studio panels">
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === "reference"}
            className={[
              "rounded-xl px-3 py-2 text-xs font-semibold leading-tight sm:text-sm",
              sideTab === "reference"
                ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
                : "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]",
            ].join(" ")}
            onClick={() => setSideTab("reference")}
          >
            Anatomical Reference
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === "tutor"}
            className={[
              "rounded-xl px-3 py-2 text-xs font-semibold leading-tight sm:text-sm",
              sideTab === "tutor"
                ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
                : "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]",
            ].join(" ")}
            onClick={() => setSideTab("tutor")}
          >
            AI Anatomy Tutor
          </button>
        </div>

        {sideTab === "reference" ? (
          <div className="mt-4 min-w-0" role="tabpanel">
            <h2 className="text-lg font-semibold text-[var(--sp-ink)]">
              {selected ? selected.name : system?.title || "Anatomical reference"}
            </h2>
            {trail.length > 1 && (
              <nav className="mt-2 flex flex-wrap items-center gap-1 text-xs font-semibold text-[var(--sp-ink-soft)]" aria-label="Anatomy breadcrumb">
                {trail.map((item, index) => (
                  <span key={item.id} className="inline-flex items-center gap-1">
                    {index > 0 && <span aria-hidden="true">/</span>}
                    <button
                      type="button"
                      className={index === trail.length - 1 ? "text-[var(--sp-action)]" : "underline-offset-2 hover:underline"}
                      onClick={() => select(item.id, item.landmarks[0]?.id ?? null)}
                    >
                      {item.name}
                    </button>
                  </span>
                ))}
              </nav>
            )}
            {selected && description && (
              <div className="mt-2 rounded-xl bg-[var(--sp-bg)] px-3 py-2">
                <p className="text-sm font-semibold text-[var(--sp-ink)]">{description.title}</p>
                <p className="mt-0.5 text-xs font-semibold text-[var(--sp-action)]">{description.context}</p>
                <p className="mt-1 break-words text-sm leading-6 text-[var(--sp-ink)]">{description.role}</p>
                {relatedStructures.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="w-full text-[11px] font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">Related</span>
                    {relatedStructures.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="rounded-full bg-[var(--sp-action-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--sp-action-soft-ink)]"
                        onClick={() => select(item.id, item.landmarks[0]?.id ?? null)}
                      >
                        {item.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {landmark && <p className="mt-2 text-sm font-semibold text-[var(--sp-action)]">Landmark: {landmark.name}</p>}
            <p className="mt-2 break-words text-sm leading-6 text-[var(--sp-ink-soft)]">
              {selected?.summary || system?.summary || "Choose a system to read the reference."}
            </p>
            {deepParts.length > 0 && (
              <div className="mt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">
                  Go deeper inside {selected?.name}
                </h3>
                <p className="mt-1 text-xs leading-5 text-[var(--sp-ink-soft)]">
                  Open walls, openings, valves, vessels, and internal landmarks for detailed study — the same drill-down path used in a full 3D anatomy atlas.
                </p>
                <div className="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto" role="list" aria-label="Deep parts">
                  {deepParts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      className="min-h-11 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2 text-left text-sm font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)]"
                      onClick={() => {
                        setLayer(null);
                        select(item.id, item.landmarks[0]?.id ?? null);
                      }}
                    >
                      {item.name}
                      <span className="mt-0.5 block text-xs font-medium text-[var(--sp-ink-soft)]">{item.layer}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {listed.length > 0 && (
              <div className="mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto" role="list" aria-label="Structures">
                {listed.map((item) => {
                  const placement = placementOf(item.id);
                  const childCount = childrenOf(system?.structures ?? [], item.id).length;
                  const note = placement === "approximate"
                    ? "Approximate position"
                    : placement === "list"
                      ? "Study detail · list marker"
                      : childCount
                        ? `${childCount} deeper parts`
                        : "";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      className={[
                        "min-h-11 rounded-xl px-3 py-2 text-left text-sm font-semibold",
                        selectedId === item.id ? "bg-[var(--sp-navy)] text-[var(--sp-navy-ink)]" : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
                      ].join(" ")}
                      onClick={() => select(item.id, item.landmarks[0]?.id ?? null)}
                    >
                      {item.name}
                      {note ? <span className="mt-0.5 block text-xs font-medium opacity-80">{note}</span> : null}
                    </button>
                  );
                })}
              </div>
            )}
            {selected ? (
              <>
                {(selected.tissue === "Muscles" || selected.tissue === "Ligaments") && (
                  <dl className="mt-4 grid gap-2">
                    {MOTION.map(([label, key]) => (
                      <div key={key} className="min-w-0 rounded-xl bg-[var(--sp-bg)] px-3 py-2">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--sp-action)]">{label}</dt>
                        <dd className="mt-1 break-words text-sm leading-6 text-[var(--sp-ink)]">{selected[key]}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Reference sections">
                  {REFERENCE.map(([label, key]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={refField === key}
                      className={[
                        "rounded-full px-3 py-1.5 text-left text-xs font-semibold",
                        refField === key
                          ? "bg-[var(--sp-navy)] text-[var(--sp-navy-ink)]"
                          : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
                      ].join(" ")}
                      onClick={() => setRefField(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">
                  {referenceCopy?.[0]}
                </h3>
                <p className="mt-1 break-words text-sm leading-6 text-[var(--sp-ink)]">{selected[refField]}</p>
                {selected.landmarks.length > 0 && (
                  <div className="mt-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">Surface landmarks</h3>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selected.landmarks.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={[
                            "rounded-full px-2.5 py-1 text-xs font-semibold",
                            landmarkId === item.id
                              ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
                              : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
                          ].join(" ")}
                          onClick={() => select(selected.id, item.id)}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <AnatomyLearningLinks structure={selected} landmarkName={landmark?.name} />
              </>
            ) : (
              <p className="mt-4 text-sm leading-6 text-[var(--sp-ink-soft)]">
                Select a structure in the studio to read its relations, vessels, innervation, and clinical correlation. On the heart, open a chamber and use Go deeper for walls, openings, and internal features.
              </p>
            )}
          </div>
        ) : (
          <div className="mt-4 min-w-0" role="tabpanel">
            <h2 className="text-lg font-semibold text-[var(--sp-ink)]">AI Anatomy Tutor</h2>
            <p className="mt-2 text-sm font-semibold text-[var(--sp-ink)]">
              {selected
                ? `Selected structure: ${selected.name}${landmark ? ` · ${landmark.name}` : ""}`
                : atlas === "regions"
                  ? "Select a structure. The tutor answers from that structure's own system."
                  : "No structure selected. Questions use the whole system."}
            </p>
            <p className="mt-2 text-sm leading-6 text-[var(--sp-ink-soft)]">
              Ask about the system or the selected structure. Answers use the reference on this page, including origin, insertion, and action when the structure has them.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SAMPLE_QUESTIONS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  className="max-w-full rounded-full bg-[var(--sp-action-soft)] px-3 py-2 text-left text-sm font-semibold text-[var(--sp-action-soft-ink)]"
                  onClick={() => ask(sample)}
                >
                  {sample}
                </button>
              ))}
            </div>
            <form
              className="mt-4 grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                ask(question);
              }}
            >
              <label className="grid min-w-0 gap-1 text-sm font-semibold text-[var(--sp-ink)]">
                Question
                <textarea
                  className={`${field} min-h-24`}
                  maxLength={1000}
                  value={question}
                  placeholder="Ask about blood supply, innervation, or a clinical correlation"
                  onChange={(event) => setQuestion(event.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={asking || !question.trim() || !tutorSystemId}
                className="w-full rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-50 sm:w-auto"
              >
                {asking ? "Working…" : "Ask the tutor"}
              </button>
            </form>
            {reply?.notice && <p className="mt-3 break-words text-sm leading-6 text-[var(--sp-ink-soft)]">{reply.notice}</p>}
            {reply?.answer && <p className="mt-3 break-words text-sm leading-6 text-[var(--sp-ink)]">{reply.answer}</p>}
            {reply?.disclaimer && (
              <p className="mt-3 break-words text-sm leading-6 text-[var(--sp-ink-soft)]">{reply.disclaimer}</p>
            )}
          </div>
        )}
        {error && <p className="mt-3 break-words text-sm text-red-700">{error}</p>}
      </section>
    </div>
  );
};

export default AnatomyExplorer;
