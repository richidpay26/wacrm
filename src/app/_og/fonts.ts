import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Hanken Grotesk (SIL Open Font License), static latin cuts for next/og.
// Read at build time: these image routes have no request data, so Next
// prerenders them and the font files are never needed on the server.
export async function ogFonts() {
  const dir = join(process.cwd(), "src/app/_og");
  const [bold, medium] = await Promise.all([
    readFile(join(dir, "hanken-700.ttf")),
    readFile(join(dir, "hanken-500.ttf")),
  ]);
  return [
    { name: "Hanken", data: bold, weight: 700 as const, style: "normal" as const },
    { name: "Hanken", data: medium, weight: 500 as const, style: "normal" as const },
  ];
}
