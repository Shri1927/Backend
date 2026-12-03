export function securityNotificationTemplate({ eventTitle, message }) {
  const subject = `SIFGuru Security Alert — ${eventTitle}`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>${subject}</title></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <tr>
      <td style="background:#1d4ed8;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold;">SIFGuru</td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <h1 style="margin:0 0 12px;font-size:18px;">${eventTitle}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#334155;">${message}</p>
        <p style="margin:0;font-size:12px;color:#64748b;">
          If you did not authorize this change, please reset your password immediately or contact SIFGuru support.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `${eventTitle}\n\n${message}\n\nIf you did not authorize this change, please reset your password immediately or contact SIFGuru support.`;

  return { subject, html, text };
}
