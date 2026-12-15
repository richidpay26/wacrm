import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { BusinessTabs } from "./business-tabs";
import { HeroOrder } from "./hero-order";
import { HomeMotion } from "./home-motion";
import s from "./home.module.css";

export type HomePrice = { amount: string; trialDays: number } | null;

const INCLUDED = [
  "WhatsApp ordering or booking for your business",
  "Payment links through Paystack or Ziina, or pay on delivery",
  "Shared inbox for your whole team",
  "Broadcasts, automations and AI replies",
  "Stock counts, deposits and reminders",
];

const FAQ = [
  {
    q: "Do my customers need to download anything?",
    a: "No. They message your WhatsApp number as they do today. The menu, the basket, the booking and the payment link all happen inside the chat.",
  },
  {
    q: "What do I need to connect WhatsApp?",
    a: "A WhatsApp Business number and a Facebook account to approve the connection with Meta. The setup page walks you through it.",
  },
  {
    q: "How do customers pay?",
    a: "With a payment link through Paystack (card or mobile money) or Ziina (card), or on delivery. You choose what to offer.",
  },
  {
    q: "What happens when the free trial ends?",
    a: "Add a card to keep your bots running. If you do not, they pause a few days after the trial ends. Your inbox, customers and orders stay, and everything starts again when you pay.",
  },
  {
    q: "Can I stop paying at any time?",
    a: "Yes. Turn off automatic renewal in Settings and your plan runs to the end of the month you paid for.",
  },
];

export function HomePage({ price }: { price: HomePrice }) {
  const trialDays = price?.trialDays ?? 14;
  return (
    <HomeMotion>
    <div className={`${s.page} min-h-screen bg-background text-foreground`}>
      {/* Hero band */}
      <div className={`${s.band} ${s.heroBand}`}>
        <header className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <Link href="/" className="flex items-center gap-2.5 font-semibold text-[#e8f4f5]">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#e8f4f5] text-sm font-bold text-[#0b5361]">T</span>
            True West CRM
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1 text-sm font-medium sm:gap-2">
            <a href="#how-it-works" className={`${s.muted} hidden rounded-md px-3 py-2 hover:text-white md:inline`}>How it works</a>
            <a href="#pricing" className={`${s.muted} rounded-md px-2.5 py-2 hover:text-white sm:px-3`}>Pricing</a>
            <Link href="/login" className={`${s.ghost} rounded-full px-4 py-2`}>Sign in</Link>
          </nav>
        </header>

        <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-10 lg:grid-cols-12 lg:gap-8 lg:pb-16 lg:pt-12">
          <div className="lg:col-span-5">
            <h1 data-intro className={`${s.display} ${s.heroHidden} text-[2.75rem] sm:text-6xl lg:text-[4.25rem]`}>
              Take orders and bookings inside WhatsApp.
            </h1>
            <p data-intro className={`${s.muted} ${s.heroHidden} mt-6 max-w-md text-lg leading-relaxed`}>
              Your customers see your menu, fill a basket, book a time and pay without leaving the chat. Your team works every order from one inbox.
            </p>
            <div data-intro className={`${s.heroHidden} mt-9 flex flex-wrap items-center gap-x-5 gap-y-3`}>
              <Link href="/signup" className={`${s.cta} rounded-full px-6 py-3.5 text-base font-bold`}>
                Start free trial
              </Link>
              <span className={`${s.muted} text-sm`}>
                {price ? `${trialDays} days free, then ${price.amount} a month. No card needed.` : `${trialDays} days free. No card needed.`}
              </span>
            </div>
          </div>
          <div className="lg:col-span-7">
            <HeroOrder />
          </div>
        </section>
      </div>

      {/* Business kinds */}
      <section data-kinds aria-labelledby="kinds" className="mx-auto max-w-6xl px-5 py-24 lg:py-28">
        <h2 id="kinds" className={`${s.display} max-w-2xl text-4xl sm:text-5xl`}>Set up for the way you sell.</h2>
        <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">
          Pick your kind of business when you sign up. The bot speaks your language: dishes and protein for a kitchen, sizes and stock for a shop, times and deposits for a salon.
        </p>
        <div className="mt-10">
          <BusinessTabs />
        </div>
      </section>

      {/* Steps: a real sequence */}
      <section id="how-it-works" aria-labelledby="steps" className="scroll-mt-6 border-t border-border bg-card">
        <div className="mx-auto max-w-6xl px-5 py-24 lg:py-28">
        <h2 id="steps" className={`${s.display} text-4xl sm:text-5xl`}>Three steps to your first order.</h2>
        <ol data-steps className="relative mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
          <span
            data-steps-line
            aria-hidden="true"
            className={`${s.stepsLine} pointer-events-none absolute left-6 top-[2.75rem] hidden h-[3px] origin-left rounded-full md:block`}
          />
          {[
            { t: "Sign up", b: "Tell us your business name and what you sell. Your free trial starts straight away." },
            { t: "Connect WhatsApp", b: "Link your WhatsApp Business number from the settings page." },
            { t: "Add what you sell", b: "Enter your menu, products or services, then tell customers to message you." },
          ].map((step, i) => (
            <li key={step.t} className={`${s.rule} pt-5`}>
              <span data-step-dot className={`${s.stepDot} relative z-10 flex size-12 items-center justify-center rounded-full text-2xl font-extrabold tabular-nums`} aria-hidden="true">{i + 1}</span>
              <h3 className="mt-3 text-xl font-bold">{step.t}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{step.b}</p>
            </li>
          ))}
        </ol>
        </div>
      </section>

      {/* Pricing band */}
      <section data-pricing id="pricing" aria-labelledby="price" className={`${s.bandDeep} scroll-mt-0`}>
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 lg:grid-cols-12 lg:py-28">
          <div className="lg:col-span-6">
            <h2 id="price" className={`${s.display} text-4xl sm:text-5xl`}>One plan. Everything in it.</h2>
            {price ? (
              <p className="mt-8 flex items-baseline gap-3">
                <span data-price={price.amount} className={`${s.display} ${s.accent} text-7xl tabular-nums sm:text-8xl`}>{price.amount}</span>
                <span className={`${s.muted} text-lg`}>a month</span>
              </p>
            ) : (
              <p className="mt-8 text-2xl font-bold">Free to start.</p>
            )}
            <p className={`${s.muted} mt-4 max-w-md text-lg leading-relaxed`}>
              {price
                ? `Free for ${trialDays} days, no card needed. Then pay monthly by card through Paystack.`
                : `Free for ${trialDays} days, no card needed. You will see the monthly price in your account before the trial ends.`}
            </p>
            <div className="mt-9">
              <Link href="/signup" className={`${s.cta} inline-block rounded-full px-6 py-3.5 text-base font-bold`}>
                Start free trial
              </Link>
            </div>
          </div>
          <ul data-ticks className="lg:col-span-5 lg:col-start-8 lg:pt-3">
            {INCLUDED.map((item) => (
              <li key={item} className="flex gap-3 border-t border-[rgb(232_244_245/0.16)] py-4 leading-relaxed">
                <Check className={`${s.accent} mt-0.5 size-5 shrink-0`} aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* FAQ */}
      <section aria-labelledby="faq" className="mx-auto max-w-3xl px-5 py-24 lg:py-28">
        <h2 id="faq" className={`${s.display} text-4xl sm:text-5xl`}>Questions owners ask.</h2>
        <div className="mt-10">
          {FAQ.map((f) => (
            <details key={f.q} className={`${s.faq} ${s.rule} py-5`}>
              <summary className="flex items-start justify-between gap-6 text-lg font-bold">
                {f.q}
                <Plus className={`${s.plus} mt-1 size-5 shrink-0 text-primary`} aria-hidden="true" />
              </summary>
              <p className="mt-3 max-w-[62ch] leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Close */}
      <section className={s.band}>
        <div data-close className="mx-auto flex max-w-6xl flex-col items-start gap-8 px-5 py-20 md:flex-row md:items-center md:justify-between">
          <h2 className={`${s.display} max-w-xl text-4xl sm:text-5xl`}>Your next order could come in on WhatsApp.</h2>
          <Link href="/signup" className={`${s.cta} shrink-0 rounded-full px-6 py-3.5 text-base font-bold`}>
            Start free trial
          </Link>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-8 text-sm text-muted-foreground">
          <span>&copy; {new Date().getFullYear()} True West CRM</span>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/terms" className="hover:text-foreground">Terms</Link>
          <Link href="/refunds" className="hover:text-foreground">Refunds</Link>
          <Link href="/contact" className="hover:text-foreground">Contact</Link>
          <Link href="/login" className="hover:text-foreground">Sign in</Link>
          <span className="sm:ml-auto">
            Developed by{" "}
            <a href="https://twstudioz.com" className="text-foreground underline underline-offset-2">True West Studioz</a>
          </span>
        </div>
      </footer>
    </div>
    </HomeMotion>
  );
}
