# Automatic daily backups to Google Drive

A small Google Apps Script runs in your own Google account once a day. It downloads a full backup
from the site and saves it into a Drive folder, keeping the last 30 days. Setup takes about 10 minutes and you only do it once.

## 1. Make a backup key (Vercel)

1. Make a long random password, **at least 24 characters**, letters and numbers only. A password manager's generator works well.
2. In Vercel, open your project → **Settings → Environment Variables** and add `BACKUP_KEY` with that value (Production).
3. **Redeploy** (Deployments → ⋯ → Redeploy). Until `BACKUP_KEY` is set, automatic backups are switched off.

## 2. Make the Drive folder

1. In Google Drive, create a folder, e.g. `RAD backups`.
2. Open it and copy the ID from the address bar, which is the part after `/folders/`:
   `https://drive.google.com/drive/folders/`**`1AbCdEfGhIjK...`**

## 3. Add the script

1. Go to [script.google.com](https://script.google.com) → **New project**, and name it `RAD backup`.
2. Delete what's in the editor, then paste the whole of [`google-drive-backup.gs`](google-drive-backup.gs).
3. Fill in the three settings at the top:
   - `BACKUP_URL`: your site address + `/api/backup`, e.g. `https://rad-playstation.vercel.app/api/backup`
   - `BACKUP_KEY`: the same key you put in Vercel
   - `FOLDER_ID`: the folder ID from step 2
4. Click **Save** (the disk icon).
5. In the function menu next to **Run**, pick `installDailyBackup` and click **Run**.
   Google asks for permission. Choose your account, then **Advanced → Go to RAD backup (unsafe) → Allow**.
   The "unsafe" warning only means Google hasn't reviewed your own private script. It only gets access to your Drive and to fetching the backup.
6. Check the Drive folder: a `rad-backup-….json` file should appear within a few seconds.

From then on, a new backup arrives every day at about 03:00 (Jakarta time). Backups older than 30 days go to the Drive bin.
If a backup fails, Google emails you a failure notice.

## Good to know

- **What's in a backup:** every booking, receipt, refund, shift closing, member, stock count, price, setting, the QRIS image and profile pictures.
  **Not included:** passwords and the sign-in key, so a leaked file can't be used to sign in. It does contain customers' names and WhatsApp numbers, so keep the folder private.
- **Manual backup at any time:** Owner → Settings → **Download backup**.
- **If the key leaks:** change `BACKUP_KEY` in Vercel and redeploy, then put the new key in the script.
- **Restoring:** a backup file can be loaded back into a fresh Neon database. Ask for help with this when you need it; there's no restore button yet, on purpose.
