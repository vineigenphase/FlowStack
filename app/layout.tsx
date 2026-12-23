import type { ReactNode } from "react";
import { headers } from "next/headers";
import { IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import "./tokens.css";
import "./globals.css";
import "./ui.css";

// App UI (brief 23 Dec 2026): Schibsted Grotesk for the UI, IBM Plex Mono for every figure.
const sans = Schibsted_Grotesk({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono", display: "swap" });

export const metadata = { title: "FlowStack", description: "Which apps your Xero ledger says you need." };

/**
 * Light by default; dark only when the user chose it in Settings (stored in this browser). Applied before first paint
 * so there's no flash. Carries the request's CSP nonce (proxy.ts). Reading it makes every page dynamic, which a
 * nonce-based CSP needs anyway (SECURITY-BUILD §2.1; a static page's inline scripts would have no nonce).
 */
const THEME_SCRIPT = `try{if(localStorage.getItem("fs-theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en-GB" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
