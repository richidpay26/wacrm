"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import s from "./home.module.css";

type Line = { from: "customer" | "business"; text: string; chip?: string };
type Kind = { id: string; label: string; heading: string; name: string; thread: Line[]; gets: string[] };

// Example conversations, one per kind of business. Illustrative only.
const KINDS: Kind[] = [
  {
    id: "restaurant",
    label: "Restaurant",
    heading: "What a restaurant gets",
    name: "Mama Esi's Kitchen",
    thread: [
      { from: "customer", text: "Are you open? I want waakye for two." },
      { from: "business", text: "We are open until 9pm. Waakye special is GH₵55. Choose your protein: egg, fish or chicken.", chip: "Choose protein" },
      { from: "customer", text: "Chicken, both. Pickup please." },
      { from: "business", text: "2 Waakye special with chicken, GH₵110. Ready for pickup in about 25 minutes.", chip: "Pay now" },
    ],
    gets: [
      "Your menu with prices, options and choices like protein or size",
      "Delivery or pickup, with delivery fees you set",
      "Each order on a kitchen board, paid or pay on delivery",
      "Sold out dishes hide themselves when the count hits zero",
    ],
  },
  {
    id: "shop",
    label: "Shop",
    heading: "What a shop gets",
    name: "Kofi Sneakers",
    thread: [
      { from: "customer", text: "Do you have the black runners in size 42?" },
      { from: "business", text: "Black runners, size 42: GH₵480. 3 left in stock.", chip: "Add to basket" },
      { from: "customer", text: "Add one. Deliver to Tema Community 25." },
      { from: "business", text: "Basket total GH₵480 plus GH₵30 delivery. Pay by card or mobile money.", chip: "Pay now" },
    ],
    gets: [
      "A product list customers browse without leaving the chat",
      "Stock counts that drop with every order",
      "Payment links by card or mobile money through Paystack",
      "Riders and delivery status in one place",
    ],
  },
  {
    id: "pharmacy",
    label: "Pharmacy",
    heading: "What a pharmacy gets",
    name: "Grace Pharmacy",
    thread: [
      { from: "customer", text: "I need baby lotion and vitamin C." },
      { from: "business", text: "Baby lotion 400ml GH₵38. Vitamin C 1000mg, 30 tablets, GH₵45.", chip: "Add both" },
      { from: "customer", text: "And something for a bad cough?" },
      { from: "business", text: "A pharmacist will reply to you here about medicines. Your basket of GH₵83 is saved.", chip: "Pay for basket" },
    ],
    gets: [
      "Everyday products sold in the chat",
      "Medicines are never sold by the bot: a pharmacist answers",
      "Your team picks the conversation up in the shared inbox",
      "Orders with payment status, ready for pickup or delivery",
    ],
  },
  {
    id: "appointments",
    label: "Appointments",
    heading: "What a salon or clinic gets",
    name: "Studio Ama Hair",
    thread: [
      { from: "customer", text: "Can I book braids for Saturday?" },
      { from: "business", text: "Knotless braids, 4 hours, GH₵350. Saturday with Ama: 9:00, 11:30 or 14:00.", chip: "Pick a time" },
      { from: "customer", text: "9:00 please." },
      { from: "business", text: "Pay a GH₵100 deposit to hold Saturday 9:00. We will remind you on Friday.", chip: "Pay deposit" },
    ],
    gets: [
      "Services, opening hours, staff and rooms",
      "Only free times are offered, so nothing is double booked",
      "Deposits to confirm a booking, released if unpaid",
      "Reminders before each appointment",
    ],
  },
];

export function BusinessTabs() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();
  const kind = KINDS[active];

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + KINDS.length) % KINDS.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label="Kind of business" onKeyDown={onKey} className={`${s.tabs} -mx-5 flex gap-2 overflow-x-auto px-5 py-1 sm:mx-0 sm:px-0`}>
        {KINDS.map((k, i) => (
          <button
            key={k.id}
            ref={(el) => { tabs.current[i] = el; }}
            role="tab"
            id={`${base}-tab-${k.id}`}
            aria-selected={i === active}
            aria-controls={`${base}-panel`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            className={`${s.tab} shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold text-foreground ring-1 ring-border transition-colors hover:ring-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
          >
            {k.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-tab-${kind.id}`}
        className="mt-8 grid gap-10 lg:grid-cols-12 lg:gap-14"
      >
        <div className="lg:col-span-6">
          <div data-kinds-phone className={`${s.phone} mx-auto max-w-[22rem] overflow-hidden lg:mx-0`} key={kind.id}>
            <div className={`${s.chatHead} px-4 py-3 text-[0.8125rem] font-semibold`}>{kind.name}</div>
            <div className="flex min-h-[19rem] flex-col gap-2 p-3">
              {kind.thread.map((line, i) => (
                <div
                  key={i}
                  className={`${line.from === "customer" ? s.out : s.in} ${s.arrive}`}
                  style={{ animationDelay: `${i * 90}ms` }}
                >
                  {line.text}
                  {line.chip && <span className={s.chip}>{line.chip}</span>}
                </div>
              ))}
            </div>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground lg:text-left">Example conversation.</p>
        </div>
        <div className="lg:col-span-6 lg:pt-4">
          <h3 className="text-2xl font-bold tracking-tight">{kind.heading}</h3>
          <ul data-kinds-list className="mt-5">
            {kind.gets.map((g) => (
              <li key={g} className={`${s.rule} py-3.5 text-[0.9375rem] leading-relaxed`}>{g}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
