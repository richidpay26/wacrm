"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import s from "./home.module.css";

gsap.registerPlugin(useGSAP);

// The hero demonstration: one order, seen from the customer's chat and
// from the business's order board. Example data, labelled as such.
//
// With motion allowed the order plays once on load, typing dots and all;
// the stage rail follows it and replays the order from any step. With
// reduced motion everything shows at once and the rail is hidden.

const STAGES = [
  { label: "Customer asks", label_id: "ask" },
  { label: "Picks from the menu", label_id: "menu" },
  { label: "Pays in the chat", label_id: "pay" },
  { label: "Order on the board", label_id: "board" },
];

// Two blue ticks: the message was read.
function Read() {
  return (
    <svg className={s.tick} width="16" height="11" viewBox="0 0 16 11" fill="none" aria-label="Read" role="img">
      <path d="M1 6l3 3 6-7.5M6.5 8.5L7.5 9.5l6.5-8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// "Typing" dots shown in a reply's place until the reply arrives.
function Typing() {
  return (
    <span data-typing className={`${s.typing} ${s.in} ${s.heroHidden}`} aria-hidden="true">
      <i /><i /><i />
    </span>
  );
}

export function HeroOrder() {
  const root = useRef<HTMLElement>(null);
  const rail = useRef<HTMLOListElement>(null);
  const replay = useRef<((i: number) => void) | null>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const el = root.current;
        if (!el) return;
        const q = gsap.utils.selector(el);
        const hidden = q("[data-step], [data-typing], [data-ticket], [data-phone], [data-board]");
        const stages = gsap.utils.toArray<HTMLElement>("[data-stage]", rail.current);
        const setStage = (i: number) => stages.forEach((node, n) => node.toggleAttribute("data-active", n <= i));

        // Take over from the CSS fallback that would reveal them on its own.
        gsap.set(hidden, { animation: "none", autoAlpha: 0 });

        const FROM = { autoAlpha: 0, y: 14, scale: 0.97, filter: "blur(3px)" };
        const TO = { autoAlpha: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.55, ease: "power3.out" };
        const typing = q("[data-typing]");
        const steps = q("[data-step]");

        const tl = gsap.timeline({ delay: 0.5 });
        tl.fromTo(q("[data-phone]"), { autoAlpha: 0, y: 40, rotate: 2 }, { autoAlpha: 1, y: 0, rotate: 0, duration: 0.9, ease: "power4.out" })
          .fromTo(q("[data-board]"), { autoAlpha: 0, x: -24 }, { autoAlpha: 1, x: 0, duration: 0.6, ease: "power3.out" }, "-=0.4")
          .addLabel("ask")
          .call(() => setStage(0))
          .fromTo(steps[0], FROM, TO)
          // business: menu
          .to(typing[0], { autoAlpha: 1, duration: 0.2 }, "+=0.35")
          .to(typing[0], { autoAlpha: 0, duration: 0.15 }, "+=0.8")
          .addLabel("menu")
          .call(() => setStage(1))
          .fromTo(steps[1], FROM, TO, "<")
          // customer picks
          .fromTo(steps[2], FROM, TO, "+=0.7")
          // business: basket
          .to(typing[1], { autoAlpha: 1, duration: 0.2 }, "+=0.35")
          .to(typing[1], { autoAlpha: 0, duration: 0.15 }, "+=0.8")
          .addLabel("pay")
          .call(() => setStage(2))
          .fromTo(steps[3], FROM, TO, "<")
          // business: paid
          .to(typing[2], { autoAlpha: 1, duration: 0.2 }, "+=0.9")
          .to(typing[2], { autoAlpha: 0, duration: 0.15 }, "+=0.7")
          .fromTo(steps[4], FROM, TO, "<")
          .addLabel("board", "+=0.2")
          .call(() => setStage(3))
          .fromTo(
            q("[data-ticket]"),
            { autoAlpha: 0, x: -60, rotate: -4, filter: "blur(6px)" },
            { autoAlpha: 1, x: 0, rotate: 0, filter: "blur(0px)", duration: 0.9, ease: "back.out(1.5)" },
            "board",
          );

        replay.current = (i: number) => {
          const label = STAGES[i].label_id;
          // Rewind everything after the chosen step, then play on from it.
          tl.pause().seek(label, true);
          setStage(i);
          tl.play();
        };
        return () => {
          replay.current = null;
          stages.forEach((node) => node.removeAttribute("data-active"));
        };
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <figure
      ref={root}
      className="relative mx-auto w-full max-w-[34rem]"
      aria-label="Example: a customer orders and pays inside WhatsApp, and the order lands on the board"
    >
      <div className="flex flex-col sm:flex-row sm:items-end">
        {/* Customer side */}
        <div data-phone className={`${s.phone} ${s.heroHidden} relative z-10 w-[17.5rem] shrink-0 self-start overflow-hidden sm:self-auto`}>
          <div className={`${s.chatHead} flex items-center gap-2.5 px-4 pb-2.5 pt-4`}>
            <span className="flex size-8 items-center justify-center rounded-full bg-[#0b5361] text-xs font-bold text-white">ME</span>
            <span className="leading-tight">
              <span className="block text-[0.8125rem] font-semibold">Mama Esi&apos;s Kitchen</span>
              <span className="block text-[0.6875rem] text-[#5b6f73]">Business account</span>
            </span>
          </div>
          <div className="flex flex-col gap-2 px-3 pb-11 pt-3 sm:pb-4">
            <p data-step className={`${s.out} ${s.heroHidden}`}>
              Hi, can I order lunch?<span className={s.time}>12:04<Read /></span>
            </p>
            <div className={s.slot}>
            <Typing />
            <div data-step className={`${s.in} ${s.heroHidden}`}>
              <p className="font-semibold">Today&apos;s menu</p>
              <div className="mt-1">
                <p className={s.listRow}><span>Jollof with chicken</span><span>GH₵65</span></p>
                <p className={s.listRow}><span>Waakye special</span><span>GH₵55</span></p>
                <p className={s.listRow}><span>Banku and tilapia</span><span>GH₵90</span></p>
              </div>
              <span className={s.time}>12:04</span>
            </div>
            </div>
            <p data-step className={`${s.out} ${s.heroHidden}`}>
              Jollof with chicken, 2<span className={s.time}>12:05<Read /></span>
            </p>
            <div className={s.slot}>
            <Typing />
            <div data-step className={`${s.in} ${s.heroHidden}`}>
              <p>Your basket: 2 Jollof with chicken, GH₵130. Delivery to East Legon, GH₵15.</p>
              <p className="mt-1 font-semibold">Total GH₵145</p>
              <span className={s.chip}>Pay now</span>
              <span className={s.time}>12:05</span>
            </div>
            </div>
            <div className={s.slot}>
            <Typing />
            <div data-step className={`${s.in} ${s.heroHidden}`}>
              <p>Payment received. Order A-1042 is with the kitchen. We will message you when the rider leaves.</p>
              <span className={s.time}>12:06</span>
            </div>
            </div>
          </div>
        </div>

        {/* Business side: overlaps the phone's lower edge so both sides read together */}
        <div data-board className={`${s.board} ${s.heroHidden} relative z-20 -mt-10 w-[13.5rem] self-end p-3 sm:z-0 sm:-ml-6 sm:mb-10 sm:mt-0 sm:w-[15rem] sm:self-auto sm:pl-9`}>
          <p className="px-1 pb-2 text-xs font-semibold text-[#e8f4f5]">New orders</p>
          <div data-ticket className={`${s.ticket} ${s.heroHidden}`}>
            <p className={`${s.ticketHead} flex items-center justify-between px-3 py-1.5 text-[0.6875rem] font-semibold`}>
              <span>Paid by mobile money</span>
              <span>12:06</span>
            </p>
            <div className="p-3">
              <p className="text-sm font-bold">A-1042</p>
              <p className="mt-1.5 text-[0.8125rem]">2 Jollof with chicken</p>
              <p className="mt-0.5 text-xs text-[#5b6f73]">Delivery, East Legon</p>
              <p className="mt-2 border-t border-[#e7ecea] pt-2 text-sm font-semibold">GH₵145</p>
            </div>
          </div>
        </div>
      </div>

      {/* Stage rail: follows the order and replays it from any step */}
      <ol ref={rail} className={`${s.rail} mt-6 gap-1.5`} aria-label="Replay the example order from a step">
        {STAGES.map((stage, i) => (
          <li key={stage.label} className="flex-1">
            <button
              type="button"
              data-stage
              onClick={() => replay.current?.(i)}
              className={`${s.stage} w-full rounded-sm pt-2.5 text-left text-xs font-medium`}
            >
              {stage.label}
            </button>
          </li>
        ))}
      </ol>
      <figcaption className={`${s.muted} mt-4 text-center text-xs sm:text-left`}>
        Example order. Names and prices are for illustration.
      </figcaption>
    </figure>
  );
}
