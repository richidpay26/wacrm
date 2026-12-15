import type { CSSProperties } from "react";
import s from "./home.module.css";

// The hero demonstration: one order, seen from the customer's chat and
// from the business's order board. Example data, labelled as such.

const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

// Two blue ticks: the message was read.
function Read() {
  return (
    <svg className={s.tick} width="16" height="11" viewBox="0 0 16 11" fill="none" aria-label="Read" role="img">
      <path d="M1 6l3 3 6-7.5M6.5 8.5L7.5 9.5l6.5-8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HeroOrder() {
  return (
    <figure className="relative mx-auto w-full max-w-[34rem]" aria-label="Example: a customer orders and pays inside WhatsApp, and the order lands on the board">
      <div className="flex flex-col sm:flex-row sm:items-end">
        {/* Customer side */}
        <div className={`${s.phone} relative z-10 w-[17.5rem] shrink-0 self-start overflow-hidden sm:self-auto`}>
          <div className={`${s.chatHead} flex items-center gap-2.5 px-4 pb-2.5 pt-4`}>
            <span className="flex size-8 items-center justify-center rounded-full bg-[#0b5361] text-xs font-bold text-white">ME</span>
            <span className="leading-tight">
              <span className="block text-[0.8125rem] font-semibold">Mama Esi&apos;s Kitchen</span>
              <span className="block text-[0.6875rem] text-[#5b6f73]">Business account</span>
            </span>
          </div>
          <div className="flex flex-col gap-2 px-3 pb-11 pt-3 sm:pb-4">
            <p className={`${s.out} ${s.arrive}`} style={delay(200)}>
              Hi, can I order lunch?<span className={s.time}>12:04<Read /></span>
            </p>
            <div className={`${s.in} ${s.arrive}`} style={delay(900)}>
              <p className="font-semibold">Today&apos;s menu</p>
              <div className="mt-1">
                <p className={s.listRow}><span>Jollof with chicken</span><span>GH₵65</span></p>
                <p className={s.listRow}><span>Waakye special</span><span>GH₵55</span></p>
                <p className={s.listRow}><span>Banku and tilapia</span><span>GH₵90</span></p>
              </div>
              <span className={s.time}>12:04</span>
            </div>
            <p className={`${s.out} ${s.arrive}`} style={delay(1700)}>
              Jollof with chicken, 2<span className={s.time}>12:05<Read /></span>
            </p>
            <div className={`${s.in} ${s.arrive}`} style={delay(2400)}>
              <p>Your basket: 2 Jollof with chicken, GH₵130. Delivery to East Legon, GH₵15.</p>
              <p className="mt-1 font-semibold">Total GH₵145</p>
              <span className={s.chip}>Pay now</span>
              <span className={s.time}>12:05</span>
            </div>
            <div className={`${s.in} ${s.arrive}`} style={delay(3400)}>
              <p>Payment received. Order A-1042 is with the kitchen. We will message you when the rider leaves.</p>
              <span className={s.time}>12:06</span>
            </div>
          </div>
        </div>

        {/* Business side: overlaps the phone's lower edge so both sides read together */}
        <div className={`${s.board} relative z-20 -mt-10 w-[13.5rem] self-end p-3 sm:z-0 sm:-ml-6 sm:mb-10 sm:mt-0 sm:w-[15rem] sm:self-auto sm:pl-9`}>
          <p className="px-1 pb-2 text-xs font-semibold text-[#e8f4f5]">New orders</p>
          <div className={`${s.ticket} ${s.land}`} style={delay(3900)}>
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
      <figcaption className={`${s.muted} mt-5 text-center text-xs sm:text-left`}>
        Example order. Names and prices are for illustration.
      </figcaption>
    </figure>
  );
}
