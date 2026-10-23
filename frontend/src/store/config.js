/* Shop details the build bakes in (Vercel → Project → Settings → Environment Variables).
   All optional; anything left empty falls back to a safe default. */
const env = import.meta.env;

/* WhatsApp number in international format, digits only: 6281234567890 */
export const SHOP_WA = String(env.VITE_SHOP_WHATSAPP || '').replace(/[^0-9]/g, '');
export const SHOP_WA_URL = SHOP_WA ? 'https://wa.me/' + SHOP_WA : '';

/* The shop's static QRIS image. Default: frontend/public/qris.png (drop the file in). */
export const QRIS_IMAGE_URL = env.VITE_QRIS_IMAGE_URL || '/qris.png';
/* Name printed under the QR, as the QRIS merchant shows it */
export const QRIS_MERCHANT = env.VITE_QRIS_MERCHANT || 'RAD Playstation';

/* Shown on the customer home under the opening hours, e.g. "Jl. Merdeka 21, Padang" */
export const SHOP_ADDRESS = env.VITE_SHOP_ADDRESS || '';
/* "What's new" chips on the customer home, separated by | — empty hides the section */
export const SHOP_NEWS = String(env.VITE_SHOP_NEWS || '').split('|').map((s) => s.trim()).filter(Boolean);
