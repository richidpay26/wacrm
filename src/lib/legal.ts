// Who runs True West CRM, for the public legal pages.
export const LEGAL = {
  product: "True West CRM",
  operator: "True West Studioz",
  // The legal name Meta verified for the business portfolio; the
  // responsible party named in the Meta App Review data-handling answers.
  legalName: "Richmond Kpodo",
  place: "Accra, Ghana",
  email: "info@twstudioz.com",
  law: "Ghana",
  // Shown on /contact. Null renders as a visible "to be supplied" blank
  // rather than a made-up value.
  phone: "+233 24 650 8473" as string | null,
  // GhanaPostGPS digital address.
  address: "CX-003-0275 (GhanaPostGPS digital address)" as string | null,
  updated: "15 December 2026",
} as const;
