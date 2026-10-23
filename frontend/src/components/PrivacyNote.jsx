import { useState } from 'react';
import { SHOP_WA_URL } from '../store';

/* Short privacy notice for the forms that collect a name + WhatsApp number
   (UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi). */
export default function PrivacyNote() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ fontSize: "10px", color: "var(--text-faint)", marginTop: "8px", lineHeight: "1.5" }}>
      {"Dengan booking, kamu setuju nama & nomor WhatsApp dipakai untuk mengurus booking ini. "}
      <span style={{ color: "var(--blue-bright)", cursor: "pointer", textDecoration: "underline" }} onClick={() => setOpen(!open)}>{open ? 'Tutup' : 'Kebijakan privasi'}</span>
      {open ? (
        <div style={{ marginTop: "6px", padding: "9px 11px", border: "1px solid var(--border)", borderRadius: "8px", background: "var(--surface)" }}>
          <div style={{ marginBottom: "4px" }}><b style={{ color: "var(--text-dim)" }}>Data apa?</b> Nama, nomor WhatsApp, catatan booking, dan riwayat main / poin kalau kamu member.</div>
          <div style={{ marginBottom: "4px" }}><b style={{ color: "var(--text-dim)" }}>Untuk apa?</b> Mengurus booking, konfirmasi lewat WhatsApp, poin member, dan pembukuan toko. Tidak dijual dan tidak dibagikan ke pihak lain.</div>
          <div style={{ marginBottom: "4px" }}><b style={{ color: "var(--text-dim)" }}>Berapa lama?</b> Selama dibutuhkan untuk operasional dan pencatatan keuangan, lalu dihapus.</div>
          <div><b style={{ color: "var(--text-dim)" }}>Hak kamu:</b> minta lihat, ubah, atau hapus data kapan saja{SHOP_WA_URL ? <> lewat <a href={SHOP_WA_URL} target="_blank" rel="noopener noreferrer" style={{ color: "var(--blue-bright)" }}>WhatsApp RAD Playstation</a></> : ' lewat operator di counter'}. Sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.</div>
        </div>
      ) : null}
    </div>
  );
}
