import { ImageResponse } from "next/og";
import { ogFonts } from "./_og/fonts";

// Favicon: the "T" mark from the site header, petrol on light.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default async function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0b5361", borderRadius: 7, color: "#e8f4f5", fontFamily: "Hanken", fontSize: 22, fontWeight: 700 }}>
        T
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
