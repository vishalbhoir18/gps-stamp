// The voluntary support card on the save screen, and the window with the ways to pay.
import { SUPPORT } from './config.js';
import { qrImage } from './qr.js';

const $ = id => document.getElementById(id);
let resting = false;                                             // set once the visitor closes the card or opens the options; lasts until the app is reopened

/**
 * What the QR code holds. No amount is set, so the giver chooses it.
 * It is not offered as a tappable link: UPI apps often refuse such links to personal IDs "for security reasons", while scanning works.
 */
export const upiLink = ({ upiId, upiName }) => `upi://pay?pa=${encodeURIComponent(upiId).replace('%40', '@')}&pn=${encodeURIComponent(upiName)}&cu=INR`;

export function showSupportCard(on) { $('support').hidden = !on || resting; }

export function setUpSupport(toast) {
  const rest = () => { resting = true; $('support').hidden = true; };
  const open = () => { if (!$('pay').open) $('pay').showModal(); };
  $('supportOpen').onclick = open;
  $('footSupport').onclick = open;
  $('supportClose').onclick = rest;
  $('closePay').onclick = () => $('pay').close();
  $('pay').onclick = e => { if (e.target === $('pay')) $('pay').close(); };
  $('coffee').href = SUPPORT.coffee;
  $('coffee').addEventListener('click', rest);

  const id = SUPPORT.upiId.trim();
  $('upi').hidden = !id;
  if (!id) return;
  const link = upiLink({ ...SUPPORT, upiId: id });
  $('upiId').textContent = id; $('upiName').textContent = SUPPORT.upiName;
  try { $('upiQr').src = $('upiSave').href = qrImage(link); } catch (e) { console.warn('QR code:', e.message); $('upiQr').hidden = $('upiSave').hidden = true; }
  $('upiSave').addEventListener('click', () => { toast('QR code saved to your downloads.'); rest(); });
  $('upiCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(id); toast('UPI ID copied.'); rest(); }
    catch { getSelection().selectAllChildren($('upiId')); toast('Press and hold the UPI ID to copy it.'); }
  };
}
