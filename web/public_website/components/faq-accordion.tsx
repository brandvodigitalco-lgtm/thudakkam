"use client";

import { useId, useState } from "react";

import { ChevronDown } from "./icons";

/* FAQ accordion: real buttons with aria-expanded/aria-controls, keyboard operable, and the answer
 * height animates (CSS grid rows, see app/site.css). Closed answers stay in the page for search
 * engines but are inert, so they are skipped by keyboard and screen readers. */
export function FaqAccordion({ items }: { items: { q: string; a: string }[] }) {
  const [open, setOpen] = useState<number | null>(0);
  const base = useId();
  return (
    <div className="divide-y divide-maroon-900/10 border-y border-maroon-900/10">
      {items.map((item, i) => {
        const isOpen = open === i;
        const btn = `${base}-q${i}`;
        const panel = `${base}-a${i}`;
        return (
          <div key={item.q}>
            <h3 className="m-0">
              <button
                id={btn}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panel}
                onClick={() => setOpen(isOpen ? null : i)}
                className="group flex w-full items-center justify-between gap-6 py-5 text-left text-[1.0625rem] font-bold text-maroon-900 sm:py-6 sm:text-lg [&:lang(ml)]:font-semibold"
              >
                <span>{item.q}</span>
                <span
                  aria-hidden
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-[transform,background-color,border-color] duration-300 ${
                    isOpen ? "rotate-180 border-maroon-900 bg-maroon-900 text-white" : "border-maroon-900/20 text-maroon-900 group-hover:border-maroon-900/50"
                  }`}
                >
                  <ChevronDown className="h-4 w-4" />
                </span>
              </button>
            </h3>
            <div id={panel} role="region" aria-labelledby={btn} className="th-acc-panel" data-open={isOpen} inert={!isOpen}>
              <div>
                <p className="max-w-prose pb-6 pr-12 text-[1.0625rem] leading-relaxed text-fg/80">{item.a}</p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
