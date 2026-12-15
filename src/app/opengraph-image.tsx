import { ImageResponse } from "next/og";
import { ogFonts } from "./_og/fonts";

// Link preview for WhatsApp, Facebook, X and LinkedIn shares.
export const alt = "True West CRM: take orders and bookings inside WhatsApp";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const PETROL = "#0b5361";
const INK = "#e8f4f5";
const MUTED = "#b9dde2";
const MARIGOLD = "#f5b83d";

function Bubble({ out, children }: { out?: boolean; children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignSelf: out ? "flex-end" : "flex-start",
        maxWidth: 300,
        padding: "14px 18px",
        borderRadius: 18,
        background: out ? "#d4f0f2" : "#ffffff",
        color: "#0f2328",
        fontSize: 22,
        fontWeight: 500,
        lineHeight: 1.3,
      }}
    >
      {children}
    </div>
  );
}

export default async function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: PETROL, fontFamily: "Hanken", padding: "64px 72px" }}>
        <div style={{ display: "flex", flexDirection: "column", width: 640 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, color: INK, fontSize: 28, fontWeight: 700 }}>
            <div style={{ display: "flex", width: 44, height: 44, borderRadius: 11, background: INK, color: PETROL, alignItems: "center", justifyContent: "center", fontSize: 26 }}>T</div>
            True West CRM
          </div>
          <div style={{ display: "flex", marginTop: 56, color: INK, fontSize: 74, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2 }}>
            Take orders and bookings inside WhatsApp.
          </div>
          <div style={{ display: "flex", marginTop: 28, color: MUTED, fontSize: 28, fontWeight: 500, lineHeight: 1.35 }}>
            Menu, basket, payment and bookings in the chat. One inbox for your team.
          </div>
          <div style={{ display: "flex", marginTop: "auto" }}>
            <div style={{ display: "flex", background: MARIGOLD, color: "#073a44", fontSize: 26, fontWeight: 700, padding: "14px 30px", borderRadius: 999 }}>
              Free for 14 days
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flex: 1, justifyContent: "flex-end", alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, width: 380, padding: 22, borderRadius: 32, background: "#e4ebe9", border: "10px solid #083f4a" }}>
            <Bubble out>Hi, can I order lunch?</Bubble>
            <Bubble>
              <div style={{ display: "flex", fontWeight: 700 }}>Today&apos;s menu</div>
              <div style={{ display: "flex" }}>Jollof with chicken</div>
              <div style={{ display: "flex" }}>Waakye special</div>
            </Bubble>
            <Bubble out>Jollof with chicken, 2</Bubble>
            <div style={{ display: "flex", flexDirection: "column", borderRadius: 16, overflow: "hidden", background: "#ffffff" }}>
              <div style={{ display: "flex", background: "#def3e8", color: "#0d5c3a", fontSize: 18, fontWeight: 700, padding: "8px 16px" }}>Paid by mobile money</div>
              <div style={{ display: "flex", color: "#0f2328", fontSize: 24, fontWeight: 700, padding: "12px 16px" }}>Order A-1042</div>
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
