import type { PwBrowser } from "./browser.ts";
import type { Captions } from "./captions.ts";

export const FILM_SIZE = { width: 1920, height: 1080 } as const;

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const BASE_CSS = `html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:transparent;font-family:"DejaVu Sans","Liberation Sans",Arial,sans-serif;color:#fff}
.band{position:absolute;left:0;width:960px;box-sizing:border-box;padding:18px 36px;background:rgba(0,0,0,.62);text-align:center}
.r{left:960px}.top{top:0}.bot{bottom:0}
.label{font-size:68px;font-weight:700}.fact{font-size:38px;line-height:1.25}
.head{position:absolute;left:0;right:0;bottom:150px;text-align:center}
.head span{display:inline-block;font-size:36px;padding:8px 28px;background:rgba(0,0,0,.62);border-radius:8px}
.mid{position:absolute;left:958px;top:0;width:4px;height:1080px;background:#fff}`;

/** The captions laid over the side-by-side picture for the whole clip. */
export function overlayHtml(c: Captions): string {
  return `<!doctype html><html><head><style>${BASE_CSS}</style></head><body>
<div class="mid"></div>
<div class="band top"><div class="label">${esc(c.left.label)}</div></div>
<div class="band top r"><div class="label">${esc(c.right.label)}</div></div>
<div class="head"><span>${esc(c.heading)}</span></div>
<div class="band bot"><div class="fact">${esc(c.left.fact)}</div></div>
<div class="band bot r"><div class="fact">${esc(c.right.fact)}</div></div>
</body></html>`;
}

/** Shown only while the moment of the bug plays slowly. */
export function slowHtml(c: Captions): string {
  return `<!doctype html><html><head><style>${BASE_CSS}
.slow{position:absolute;left:0;right:0;top:150px;text-align:center}
.slow span{display:inline-block;font-size:44px;font-weight:700;color:#ffd84a;padding:8px 28px;background:rgba(0,0,0,.7);border-radius:8px}</style></head>
<body><div class="slow"><span>${esc(c.slow)}</span></div></body></html>`;
}

/** The short card before each clip. */
export function titleHtml(c: Captions): string {
  const [first, ...rest] = c.title;
  return `<!doctype html><html><head><style>${BASE_CSS}
body{background:#05070d;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
h1{font-size:120px;margin:0 0 40px}p{font-size:54px;margin:14px 80px}
.fix{font-size:40px;margin:0 60px;color:#cfd8e6;white-space:nowrap}.fix.first{margin-top:44px}</style></head>
<body><h1>${esc(first ?? "")}</h1>${rest.map((l) => `<p>${esc(l)}</p>`).join("")}${c.fix.map((l, k) => `<p class="fix${k === 0 ? " first" : ""}">${esc(l)}</p>`).join("")}</body></html>`;
}

/** Draw one card as a PNG; overlays keep a see-through background. */
export async function renderCard(browser: PwBrowser, html: string, file: string, seeThrough: boolean): Promise<void> {
  const page = await browser.newPage({ viewport: { ...FILM_SIZE }, deviceScaleFactor: 1 });
  try {
    await page.setContent(html);
    await page.screenshot({ path: file, type: "png", omitBackground: seeThrough });
  } finally {
    await page.close();
  }
}
