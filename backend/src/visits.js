/* Page-visit log: one line per page a person opens, written to the server's
   output, so it shows up in Vercel → Project → Logs (search "VISIT").
   Example:
     VISIT /admin/closing · Qori (operator) · Android phone · Chrome · device 7k3q9x
   Staff are logged by name; customers as "guest". No IP address is logged. */

/* "Mozilla/5.0 (Linux; Android 10; …) … Chrome/120…" -> { device, browser } */
export function describeAgent(ua) {
  ua = String(ua || '');
  let device = 'Unknown device';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) device = 'iPad';
  else if (/iPhone/.test(ua)) device = 'iPhone';
  else if (/Android/.test(ua)) device = /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  else if (/Windows/.test(ua)) device = 'Windows PC';
  else if (/Macintosh|Mac OS X/.test(ua)) device = 'Mac';
  else if (/CrOS/.test(ua)) device = 'Chromebook';
  else if (/Linux/.test(ua)) device = 'Linux PC';
  let browser = 'Other browser';
  if (/EdgA?\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
  else if (/HeyTapBrowser|OppoBrowser/.test(ua)) browser = 'OPPO Browser';
  else if (/MiuiBrowser/.test(ua)) browser = 'Mi Browser';
  else if (/UCBrowser/.test(ua)) browser = 'UC Browser';
  else if (/FBAN|FBAV|Instagram/.test(ua)) browser = 'Facebook/Instagram app';
  else if (/CriOS|Chrome\//.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  return { device, browser };
}

const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

/* POST /api/visit { page, device } — answers 204, logs one line */
export function logVisit(req, res) {
  const body = req.body || {};
  const page = clean(body.page, 120);
  if (page.charAt(0) !== '/') return res.status(400).json({ error: 'Bad page' });
  const deviceId = clean(body.device, 12).replace(/[^a-z0-9]/gi, '') || 'unknown';
  const { device, browser } = describeAgent(req.headers['user-agent']);
  const who = req.user ? req.user.name + ' (' + req.user.role + ')' : 'guest';
  console.log('VISIT ' + page + ' · ' + who + ' · ' + device + ' · ' + browser + ' · device ' + deviceId);
  res.status(204).end();
}
