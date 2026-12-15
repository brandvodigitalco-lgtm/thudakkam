"use client";

import { useEffect } from "react";

/* Fades sections in as they scroll into view (CSS in app/site.css). Elements already on screen are
 * shown straight away, so nothing above the fold flickers, and without JavaScript or with reduced
 * motion everything is simply visible. */
export function RevealOnScroll() {
  useEffect(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    const inView = (el: HTMLElement) => el.getBoundingClientRect().top < window.innerHeight * 0.95;
    items.filter(inView).forEach((el) => el.classList.add("is-visible"));
    document.documentElement.classList.add("th-js");
    if (!("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("is-visible"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-visible");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    items.filter((el) => !el.classList.contains("is-visible")).forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return null;
}
