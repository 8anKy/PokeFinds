import { Inter } from "next/font/google";

/** EN instans: rot-layouten och app/global-not-found.tsx ligger utanför varandra men ska dela samma fontfil. */
export const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});
