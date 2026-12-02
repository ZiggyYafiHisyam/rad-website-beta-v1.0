/* "My profile" for every staff account (operators and the owner): their own
   name (which is also the name they sign in with), picture and password. */
import { hashPassword, verifyPassword } from '../auth.js';
import { saveImage, getImage } from './files.js';
import { bad, conflict, notFound, str, int } from '../util.js';

export const avatarUrl = (u) => (u && u.avatar_v ? '/api/avatar/' + u.id + '?v=' + u.avatar_v : null);

async function userOrThrow(db, id) {
  const u = await db.get('SELECT id,role,name,pass_hash,avatar_v FROM users WHERE id=?', id);
  if (!u) throw notFound('Account not found');
  return u;
}

export function profileOut(u) {
  return { id: u.id, role: u.role, name: u.name, avatar: avatarUrl(u) };
}

/* Returns the updated account ({ id, role, name }) */
export async function renameMe(db, user, rawName) {
  const name = str(rawName, 'Name', { max: 40 }).replace(/\s+/g, ' ');
  if (name.length < 2) throw bad('The name needs at least 2 characters.');
  const u = await userOrThrow(db, user.id);
  const clash = await db.get('SELECT id FROM users WHERE role=? AND lower(name)=lower(?) AND id<>?', u.role, name, u.id);
  if (clash) throw conflict('Another ' + (u.role === 'owner' ? 'owner' : 'operator') + ' account already uses that name.');
  await db.run('UPDATE users SET name=? WHERE id=?', name, u.id);
  return { id: u.id, role: u.role, name };
}

export async function changeMyPassword(db, userId, current, next) {
  const u = await userOrThrow(db, userId);
  if (!verifyPassword(String(current || ''), u.pass_hash)) throw bad('Current password is wrong');
  if (String(next || '').length < 4) throw bad('New password needs at least 4 characters');
  await db.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(String(next)), u.id);
}

export async function saveAvatar(db, userId, body) {
  const u = await userOrThrow(db, userId);
  const v = await saveImage(db, 'avatar:' + u.id, body && body.image);
  await db.run('UPDATE users SET avatar_v=? WHERE id=?', v, u.id);
}

export async function removeAvatar(db, userId) {
  const u = await userOrThrow(db, userId);
  await db.run('DELETE FROM files WHERE name=?', 'avatar:' + u.id);
  await db.run('UPDATE users SET avatar_v=NULL WHERE id=?', u.id);
}

export function getAvatar(db, id) {
  return getImage(db, 'avatar:' + int(id, 'id'), 'No picture');
}
