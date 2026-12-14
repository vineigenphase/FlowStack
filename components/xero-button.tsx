import fs from "node:fs";
import path from "node:path";

/**
 * "Sign in with Xero" and "Connect to Xero" buttons (SECURITY-BUILD §7.3, Xero certification "branding"). Xero asks
 * for its official button artwork, unchanged. The owner downloads it from Xero's developer site into
 * public/xero/ under these names (docs/security/xero-certification.md records the guideline version); until then the
 * plain text button below is shown. Never recolour or redraw the artwork here.
 */
export const XERO_BUTTON_ASSETS = {
  signin: { file: "/xero/sign-in-with-xero.svg", label: "Sign in with Xero" },
  connect: { file: "/xero/connect-to-xero.svg", label: "Connect to Xero" },
} as const;

const present = new Map<string, boolean>();
export function hasXeroAsset(file: string): boolean {
  if (!present.has(file)) present.set(file, fs.existsSync(path.join(process.cwd(), "public", file)));
  return present.get(file)!;
}

type Props = { kind: keyof typeof XERO_BUTTON_ASSETS; href?: string; dev?: boolean; submit?: boolean };

export function XeroButton({ kind, href, dev = false, submit = false }: Props) {
  const a = XERO_BUTTON_ASSETS[kind];
  const label = dev ? "Sign in (local sample data)" : a.label;
  const official = !dev && hasXeroAsset(a.file);
  // eslint-disable-next-line @next/next/no-img-element -- Xero's artwork must be shown as supplied, not re-encoded.
  const inner = official ? <img src={a.file} alt={a.label} height={43} /> : label;
  const cls = official ? "xero-btn" : "btn";
  return submit ? (
    <button type="submit" className={cls}>
      {inner}
    </button>
  ) : (
    <a className={cls} href={href}>
      {inner}
    </a>
  );
}
