/**
 * The one email frame: white page, 560px Calibri column, content first with
 * the FanRanked logo at the BOTTOM, optional plain-text
 * header line at the top, optional hidden preheader (the inbox preview
 * line), optional compliance footer with the unsubscribe link. Every
 * marketing / transactional template that shares this frame builds only its
 * body lines and hands them to `layout()`.
 *
 * Calibri renders natively on Windows (Outlook, Gmail on Windows); Apple
 * devices have no Calibri and fall back to Helvetica via the stack. The
 * white background and Calibri stack replaced the original grey/Georgia
 * frame in Aug 2026.
 */
import { escapeHtml } from "@shared/escapeHtml";
import { wordmark } from "./brand";

export const EMAIL_FONT_STACK = "Calibri,'Segoe UI',Helvetica,Arial,sans-serif";

export interface EmailLayoutInput {
  /** Body lines. Multi-line strings should indent continuation lines by two
   *  spaces to match the surrounding markup (purely cosmetic in the source). */
  bodyHtml: string;
  /** Small grey label after the bottom wordmark ("weekly"). */
  tag?: string;
  /** Plain-text header line at the very top, e.g. "FanRanked Dynasty
   *  Commentary from August 26, 2026 (Updated Dynasty Top 701)". */
  subtitle?: string;
  /** Inbox preview line. Rendered invisibly before the content so clients
   *  show it instead of leaking the greeting; padded so the body text does
   *  not get appended after it in the preview. */
  preheader?: string;
  /** Compliance footer: why they got this, plus the unsubscribe link. `unsubscribeLabel` names it ("Unsubscribe from
   *  League Notifications" for a category email, shared/emailCategories.ts); plain "Unsubscribe" otherwise. */
  footer?: { text: string; unsubscribeUrl: string; unsubscribeLabel?: string };
}

export function layout(input: EmailLayoutInput): string {
  const tag = input.tag
    ? ` <span style="font-family:Arial,sans-serif;font-size:12px;color:#6b7683;">${input.tag}</span>`
    : "";
  const header = input.subtitle
    ? `<p style="margin:0 0 16px;font-size:15px;color:#6b7683;">${escapeHtml(input.subtitle)}</p>\n  `
    : "";
  const preheader = input.preheader
    ? `\n<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(input.preheader)}${"&nbsp;&zwnj;".repeat(40)}</div>`
    : "";
  const branding = `<p style="margin:28px 0 0;">${wordmark()}${tag}</p>`;
  const footer = input.footer
    ? `\n  <hr style="border:none;border-top:1px solid #e6e9ec;margin:14px 0 14px;">` +
      `\n  <p style="font-size:12px;color:#6b7683;">${input.footer.text}` +
      `\n  <a href="${input.footer.unsubscribeUrl}" style="color:#6b7683;">${escapeHtml(input.footer.unsubscribeLabel ?? "Unsubscribe")}</a></p>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#ffffff;">${preheader}
<div style="max-width:560px;margin:0 auto;padding:28px 24px;font-family:${EMAIL_FONT_STACK};font-size:17px;line-height:1.55;color:#1a2433;">
  ${header}${input.bodyHtml}
  ${branding}${footer}
</div>
</body></html>`;
}
