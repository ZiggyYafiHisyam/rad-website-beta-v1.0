/**
 * RAD Playstation — automatic daily backup to Google Drive.
 * Paste this whole file into a new Google Apps Script project (script.google.com),
 * fill in the three settings below, then run installDailyBackup once.
 * Setup guide: docs/google-drive-backup.md
 */
const BACKUP_URL = 'https://YOUR-SITE.vercel.app/api/backup'; // your site + /api/backup
const BACKUP_KEY = 'PASTE-THE-SAME-BACKUP_KEY-AS-IN-VERCEL';  // keep this secret
const FOLDER_ID  = 'PASTE-THE-DRIVE-FOLDER-ID';                // from the folder's URL
const KEEP_DAYS  = 30;                                          // older backups go to the bin

/** Downloads one backup into the folder and clears out old ones. */
function backupRad() {
  const res = UrlFetchApp.fetch(BACKUP_URL, {
    headers: { 'X-Backup-Key': BACKUP_KEY },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code !== 200) {
    throw new Error('Backup failed: HTTP ' + code + ' — ' + res.getContentText().slice(0, 200));
  }
  const body = res.getContentText();
  JSON.parse(body); // refuse to save anything that is not a complete backup
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const name = 'rad-backup-' + Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd-HHmm') + '.json';
  folder.createFile(name, body, 'application/json');

  const cutoff = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (f.getName().indexOf('rad-backup-') === 0 && f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
  }
  Logger.log('Saved ' + name + ' (' + Math.round(body.length / 1024) + ' KB)');
}

/** Run once: makes a backup now, then every day at about 03:00 Jakarta time. */
function installDailyBackup() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'backupRad'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('backupRad').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Jakarta').create();
  backupRad();
}
