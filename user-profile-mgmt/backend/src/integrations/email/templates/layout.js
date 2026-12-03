export function renderOtpEmailLayout({ title, intro, code, expiryMinutes }) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="background:#1d4ed8;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold;">
              SIFGuru
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${title}</h1>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#334155;">${intro}</p>
              <div style="margin:20px 0;padding:16px;background:#f1f5f9;border-radius:8px;text-align:center;">
                <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#64748b;margin-bottom:6px;">
                  Your verification code
                </div>
                <div style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#0f172a;font-family:monospace;">
                  ${code}
                </div>
              </div>
              <p style="margin:0 0 10px;font-size:13px;color:#334155;">
                This code is valid for <strong>${expiryMinutes} minutes</strong>.
              </p>
              <p style="margin:0 0 10px;font-size:13px;color:#b91c1c;font-weight:bold;">
                Do not share this code with anyone. SIFGuru staff will never ask for your verification code.
              </p>
              <p style="margin:16px 0 0;font-size:12px;color:#64748b;line-height:1.4;">
                If you did not request this verification, please ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `${title}

${intro}

Your verification code is: ${code}

This code is valid for ${expiryMinutes} minutes.
Do not share this code with anyone.
If you did not request this verification, please ignore this email.`;

  return { html, text };
}
