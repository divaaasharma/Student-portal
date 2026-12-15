import React from "react";

type OrganRef =
  | { label: string; structureId: string }
  | { label: string; systemId: string; structureId: string };

interface RegionCell {
  name: string;
  organs: OrganRef[];
  note?: string;
}

const NINE: RegionCell[] = [
  {
    name: "Right hypochondrium",
    organs: [
      { label: "Liver", systemId: "renal_hepatobiliary", structureId: "liver" },
      { label: "Gallbladder", systemId: "renal_hepatobiliary", structureId: "gallbladder" },
      { label: "Hepatic flexure", structureId: "ascending_colon" },
    ],
  },
  {
    name: "Epigastric",
    organs: [
      { label: "Abdominal oesophagus", structureId: "abdominal_oesophagus" },
      { label: "Stomach", structureId: "stomach" },
      { label: "Pylorus", structureId: "pylorus" },
      { label: "Duodenum", structureId: "duodenum" },
      { label: "Pancreas", structureId: "pancreas" },
      { label: "Lesser omentum", structureId: "lesser_omentum" },
    ],
  },
  {
    name: "Left hypochondrium",
    organs: [
      { label: "Stomach fundus", structureId: "stomach" },
      { label: "Pancreatic tail", structureId: "pancreas" },
      { label: "Splenic flexure", structureId: "transverse_colon" },
    ],
    note: "The spleen also lies here. It is not part of this system.",
  },
  {
    name: "Right lumbar",
    organs: [{ label: "Ascending colon", structureId: "ascending_colon" }],
  },
  {
    name: "Umbilical",
    organs: [
      { label: "Jejunum", structureId: "jejunum" },
      { label: "Ileum", structureId: "ileum" },
      { label: "Transverse colon", structureId: "transverse_colon" },
      { label: "Mesentery", structureId: "mesentery" },
      { label: "Greater omentum", structureId: "greater_omentum" },
    ],
  },
  {
    name: "Left lumbar",
    organs: [{ label: "Descending colon", structureId: "descending_colon" }],
  },
  {
    name: "Right iliac",
    organs: [
      { label: "Caecum", structureId: "caecum" },
      { label: "Appendix base", structureId: "appendix" },
      { label: "Ileocaecal valve", structureId: "ileocaecal_valve" },
      { label: "Terminal ileum", structureId: "ileum" },
    ],
    note: "The appendix tip is variable, commonly retrocaecal.",
  },
  {
    name: "Hypogastric",
    organs: [],
    note: "No gut organ has this as its main region. Ileal coils and the greater omentum may lie here.",
  },
  {
    name: "Left iliac",
    organs: [{ label: "Sigmoid colon", structureId: "sigmoid_colon" }],
  },
];

const QUADRANTS: RegionCell[] = [
  {
    name: "Right upper quadrant",
    organs: [
      { label: "Liver", systemId: "renal_hepatobiliary", structureId: "liver" },
      { label: "Gallbladder", systemId: "renal_hepatobiliary", structureId: "gallbladder" },
      { label: "Pylorus", structureId: "pylorus" },
      { label: "Duodenum", structureId: "duodenum" },
      { label: "Head of pancreas", structureId: "pancreas" },
      { label: "Hepatic flexure", structureId: "ascending_colon" },
    ],
  },
  {
    name: "Left upper quadrant",
    organs: [
      { label: "Stomach", structureId: "stomach" },
      { label: "Abdominal oesophagus", structureId: "abdominal_oesophagus" },
      { label: "Body and tail of pancreas", structureId: "pancreas" },
      { label: "Splenic flexure", structureId: "transverse_colon" },
      { label: "Jejunum", structureId: "jejunum" },
    ],
  },
  {
    name: "Right lower quadrant",
    organs: [
      { label: "Caecum", structureId: "caecum" },
      { label: "Appendix", structureId: "appendix" },
      { label: "Ileocaecal valve", structureId: "ileocaecal_valve" },
      { label: "Terminal ileum", structureId: "ileum" },
    ],
  },
  {
    name: "Left lower quadrant",
    organs: [
      { label: "Sigmoid colon", structureId: "sigmoid_colon" },
      { label: "Descending colon", structureId: "descending_colon" },
    ],
  },
];

interface AbdominalRegionsProps {
  onPick: (structureId: string) => void;
  onOpenRelated: (systemId: string, structureId: string) => void;
}

function OrganButton({
  organ,
  onPick,
  onOpenRelated,
}: {
  organ: OrganRef;
  onPick: (structureId: string) => void;
  onOpenRelated: (systemId: string, structureId: string) => void;
}) {
  const related = "systemId" in organ;
  return (
    <button
      type="button"
      className="block w-full rounded-md bg-white/90 px-1.5 py-1 text-left text-[11px] font-semibold leading-4 text-[#0B1E3F] sm:text-xs"
      onClick={() => (related ? onOpenRelated(organ.systemId, organ.structureId) : onPick(organ.structureId))}
    >
      {organ.label}
      {related ? <span className="mt-0.5 block text-[10px] font-medium text-[#0B1E3F]/70">Renal / Liver</span> : null}
    </button>
  );
}

function Cell({
  cell,
  onPick,
  onOpenRelated,
}: {
  cell: RegionCell;
  onPick: (structureId: string) => void;
  onOpenRelated: (systemId: string, structureId: string) => void;
}) {
  return (
    <div className="flex min-h-28 min-w-0 flex-col gap-1 rounded-xl border border-[#0B1E3F]/15 bg-[#f4efe8] p-1.5 sm:min-h-32 sm:p-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#0B1E3F]/70 sm:text-[11px]">{cell.name}</p>
      {cell.organs.map((organ) => (
        <OrganButton key={`${cell.name}-${organ.label}`} organ={organ} onPick={onPick} onOpenRelated={onOpenRelated} />
      ))}
      {cell.note ? <p className="text-[10px] leading-4 text-[#0B1E3F]/80 sm:text-[11px]">{cell.note}</p> : null}
    </div>
  );
}

const AbdominalRegions: React.FC<AbdominalRegionsProps> = ({ onPick, onOpenRelated }) => {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 text-[#0B1E3F]">
      <div>
        <h2 className="text-base font-semibold sm:text-lg">Abdominal regions and quadrants</h2>
        <p className="mt-1 text-xs leading-5 text-[#0B1E3F]/80 sm:text-sm">
          Each label is the main region that organ occupies. Mouth, pharynx, thoracic oesophagus, and salivary glands are in the head, neck, and thorax. Rectum and anal canal are in the pelvis. The peritoneum lines the cavity rather than one region.
        </p>
      </div>
      <section aria-label="Nine abdominal regions">
        <h3 className="mb-2 text-sm font-semibold">Nine regions</h3>
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {NINE.map((cell) => (
            <Cell key={cell.name} cell={cell} onPick={onPick} onOpenRelated={onOpenRelated} />
          ))}
        </div>
      </section>
      <section aria-label="Four abdominal quadrants">
        <h3 className="mb-2 text-sm font-semibold">Four quadrants</h3>
        <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
          {QUADRANTS.map((cell) => (
            <Cell key={cell.name} cell={cell} onPick={onPick} onOpenRelated={onOpenRelated} />
          ))}
        </div>
      </section>
    </div>
  );
};

export default AbdominalRegions;
