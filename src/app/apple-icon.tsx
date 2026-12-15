import { ImageResponse } from "next/og";
import { ogFonts } from "./_og/fonts";

// Home-screen icon for iPhone and iPad. iOS rounds the corners itself.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0b5361", color: "#e8f4f5", fontFamily: "Hanken", fontSize: 116, fontWeight: 700 }}>
        T
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
