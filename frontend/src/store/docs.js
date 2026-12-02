import { S, notify } from './state';

/* ================= DOC MODAL =================
   The prototype handed docOpen() a ready-made HTML string. Here it gets a small
   description ({ kind, ... }) that components/DocBody.jsx turns into the same
   markup. */
/* opts.endsShift: the operator's shift summary — its only button ends the
   shift and signs out (the drawer was just closed, so the server allows it) */
export function docOpen(title, body, note, opts) {
  S.ui.doc = { title:title, body:body, note:note || '', endsShift: !!(opts && opts.endsShift) };
  notify();
}

export function docClose() {
  S.ui.doc = null;
  notify();
}
