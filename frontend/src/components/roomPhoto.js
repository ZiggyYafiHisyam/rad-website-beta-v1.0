/* A TV / room's picture: the owner's uploaded photo, else the built-in one */
import { IMG } from '../assets/images';

const BUILT_IN = { 'billing-private': 'private-room.jpg', 'billing-vip': 'vip-room.jpg', 'billing-lounge': 'lounge-room.jpg' };
export function defaultRoomPhoto(r) {
  return IMG[BUILT_IN[r && r.id] || (r && r.type === 'room' ? 'lounge-room.jpg' : 'tv.png')];
}
export function roomPhotoSrc(r) {
  return (r && r.photo) || defaultRoomPhoto(r);
}
