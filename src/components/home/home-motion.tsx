"use client";

import { useRef, type ReactNode } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

// Page motion for the home page. Each section moves in its own way rather
// than sharing one entrance:
//   hero intro   headline, text and button arrive on load
//   kinds        tab pills slide in, the example phone rises
//   steps        a line draws from 1 to 3 with the scroll; numbers pop as it arrives
//   pricing      the price counts up, the ticks arrive one by one
//   close        the headline rises
// Nothing moves with reduced motion on.

function countUp(el: HTMLElement) {
  const final = el.dataset.price ?? el.textContent ?? "";
  const m = final.match(/^(\D*)([\d,]+(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const [, pre, num, post] = m;
  const target = Number(num.replace(/,/g, ""));
  const decimals = num.includes(".") ? num.split(".")[1].length : 0;
  const state = { v: 0 };
  return gsap.to(state, {
    v: target,
    duration: 1.4,
    ease: "power2.out",
    paused: true,
    onUpdate: () => {
      el.textContent = `${pre}${state.v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${post}`;
    },
    onComplete: () => {
      el.textContent = final;
    },
  });
}

export function HomeMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const q = gsap.utils.selector(root);
        const once = (trigger: Element | null, start = "top 78%") => ({ trigger, start, toggleActions: "play none none none" });

        // Hero intro (on load; CSS keeps these hidden until now).
        const intro = q("[data-intro]");
        gsap.set(intro, { animation: "none" });
        gsap.fromTo(
          intro,
          { autoAlpha: 0, y: 28, filter: "blur(6px)" },
          { autoAlpha: 1, y: 0, filter: "blur(0px)", duration: 0.9, ease: "power4.out", stagger: 0.12, delay: 0.1 },
        );

        // Kinds: pills slide in, then the phone rises.
        const kinds = q("[data-kinds]")[0];
        if (kinds) {
          gsap
            .timeline({ scrollTrigger: once(kinds, "top 70%") })
            .from(q("[data-kinds] [role=tab]"), { autoAlpha: 0, x: -18, duration: 0.5, ease: "power3.out", stagger: 0.07 })
            .from(q("[data-kinds-phone]"), { autoAlpha: 0, y: 48, rotate: -1.5, duration: 0.9, ease: "power4.out" }, "-=0.2")
            .from(q("[data-kinds-list] li"), { autoAlpha: 0, x: 24, duration: 0.5, ease: "power3.out", stagger: 0.08 }, "-=0.6");
        }

        // Steps: the line draws with the scroll and each number pops as it arrives.
        const steps = q("[data-steps]")[0];
        if (steps) {
          const dots = q("[data-step-dot]");
          const line = q("[data-steps-line]")[0];
          const wide = window.matchMedia("(min-width: 768px)").matches && line;
          gsap.set(dots, { scale: 0.4, autoAlpha: 0 });
          if (wide) {
            const tl = gsap.timeline({ scrollTrigger: { trigger: steps, start: "top 75%", end: "top 30%", scrub: 0.5 } });
            tl.fromTo(line, { scaleX: 0 }, { scaleX: 1, ease: "none", duration: 2 }, 0);
            dots.forEach((dot, i) => tl.to(dot, { scale: 1, autoAlpha: 1, duration: 0.25, ease: "back.out(2.5)" }, i * 0.95));
          } else {
            dots.forEach((dot) =>
              gsap.to(dot, { scale: 1, autoAlpha: 1, duration: 0.5, ease: "back.out(2.5)", scrollTrigger: once(dot, "top 85%") }),
            );
          }
        }

        // Pricing: count the price up, then the ticks.
        const pricing = q("[data-pricing]")[0];
        if (pricing) {
          const priceEl = q("[data-price]")[0] as HTMLElement | undefined;
          const counter = priceEl ? countUp(priceEl) : null;
          if (priceEl && counter) priceEl.textContent = priceEl.textContent?.replace(/[\d,.]+/, "0") ?? "";
          gsap
            .timeline({ scrollTrigger: once(pricing, "top 65%") })
            .add(() => void counter?.play())
            .from(q("[data-ticks] li"), { autoAlpha: 0, y: 12, duration: 0.45, ease: "power3.out", stagger: 0.1 }, 0.2);
        }

        // Close: the headline rises.
        const close = q("[data-close]")[0];
        if (close) {
          gsap.from(q("[data-close] > *"), {
            autoAlpha: 0,
            y: 36,
            duration: 0.9,
            ease: "power4.out",
            stagger: 0.12,
            scrollTrigger: once(close, "top 80%"),
          });
        }
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return <div ref={root}>{children}</div>;
}
