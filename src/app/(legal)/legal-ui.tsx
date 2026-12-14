import { LEGAL } from "@/lib/legal";
import { LegalNav } from "./legal-nav";

export function LegalHeader({ title, lede }: { title: string; lede: string }) {
  return (
    <header>
      <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{title}</h1>
      <p className="mt-4 max-w-[60ch] text-lg text-muted-foreground">{lede}</p>
      <p className="mt-3 text-sm text-muted-foreground">Last updated {LEGAL.updated}</p>
      <LegalNav />
    </header>
  );
}

/** Prose styles for the document body. */
export const PROSE =
  "mt-10 max-w-[68ch] text-[16.5px] leading-relaxed text-muted-foreground " +
  "[&_h2]:mt-11 [&_h2]:mb-3 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground [&_h2:first-child]:mt-0 " +
  "[&_h3]:mt-7 [&_h3]:mb-1.5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-foreground " +
  "[&_p]:mt-3 [&_ul]:mt-3 [&_ul]:grid [&_ul]:gap-1.5 [&_ul]:pl-5 [&_ul]:list-disc [&_ol]:mt-3 [&_ol]:grid [&_ol]:gap-1.5 [&_ol]:pl-5 [&_ol]:list-decimal " +
  "[&_strong]:font-semibold [&_strong]:text-foreground " +
  "[&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2";

export function LegalTable({ head, rows }: { head: [string, string]; rows: [string, string][] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[520px] border-collapse text-[15px]">
        <thead>
          <tr className="bg-muted text-left text-sm text-muted-foreground">
            <th scope="col" className="px-4 py-3 font-medium">{head[0]}</th>
            <th scope="col" className="px-4 py-3 font-medium">{head[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([a, b]) => (
            <tr key={a} className="border-t border-border align-top">
              <td className="px-4 py-3 font-medium text-foreground">{a}</td>
              <td className="px-4 py-3">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
