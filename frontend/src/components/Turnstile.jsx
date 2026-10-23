import { useEffect, useRef } from 'react';
import { TURNSTILE_SITE_KEY, setCaptchaToken, setCaptchaReset } from '../store';

/* Cloudflare Turnstile ("Saya bukan robot") on the booking form. Renders only
   when VITE_TURNSTILE_SITE_KEY is set; the backend checks the token with
   TURNSTILE_SECRET_KEY. The script loads on first use, not on every page. */
let scriptPromise = null;
function loadScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => ok(window.turnstile);
      s.onerror = () => { scriptPromise = null; fail(new Error('Captcha script failed to load')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export default function Turnstile() {
  const box = useRef(null);
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return undefined;
    let id = null;
    let gone = false;
    loadScript().then((ts) => {
      if (gone || !box.current) return;
      id = ts.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: 'dark',
        language: 'id',
        callback: (token) => setCaptchaToken(token),
        'expired-callback': () => setCaptchaToken(''),
        'error-callback': () => setCaptchaToken('')
      });
      setCaptchaReset(() => { try { ts.reset(id); } catch (e) { /* widget gone */ } });
    }).catch(() => { /* the booking button explains what is missing */ });
    return () => {
      gone = true;
      setCaptchaReset(null);
      if (id !== null && window.turnstile) { try { window.turnstile.remove(id); } catch (e) { /* already removed */ } }
    };
  }, []);
  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} style={{ marginTop: "12px", minHeight: "65px", display: "flex", justifyContent: "center" }} />;
}
