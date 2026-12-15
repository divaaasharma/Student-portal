import React from "react";
import { card } from "../ui/tokens";

interface StudentSectionProps {
  title: string;
  description: string;
}

const StudentSection: React.FC<StudentSectionProps> = ({ title, description }) => (
  <section className={`${card} p-6`}>
    <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">
      DKAI Student
    </p>
    <h1 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">{title}</h1>
    <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--sp-ink-soft)]">{description}</p>
  </section>
);

export default StudentSection;
