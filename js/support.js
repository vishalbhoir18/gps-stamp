// The voluntary support card on the save screen, and the window with the ways to pay.
import { SUPPORT } from './config.js';
import { qrImage } from './qr.js';

const $ = id => document.getElementById(id);
let resting = false;                                             // set once the visitor closes the card or opens the options; lasts until the app is reopened

export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** The payment request, used for the QR code and the app links. No amount is set, so the giver chooses it. */
export const upiLink = ({ upiId, upiName }) => `upi://pay?pa=${encodeURIComponent(upiId).replace('%40', '@')}&pn=${encodeURIComponent(upiName)}&cu=INR`;

// Android answers a plain UPI link with a list of the UPI apps on the phone. iPhones have no such list and may
// open the wrong app, so there each app gets its own link. Computers get neither; they have the QR code.
const APPS = IOS ? [['Google Pay', 'tez://upi/pay'], ['PhonePe', 'phonepe://pay'], ['Paytm', 'paytmmp://upi/pay']]
  : /Android/.test(navigator.userAgent) ? [['Pay with a UPI app', 'upi://pay']] : [];

export function showSupportCard(on) { $('support').hidden = !on || resting; }

/** unsaved() tells whether a finished picture is waiting to be saved; save() saves it. */
export function setUpSupport({ toast, unsaved, save }) {
  const rest = () => { resting = true; $('support').hidden = true; };
  // Switching to another app can make a phone drop this page, so an unsaved picture is pointed out first.
  const open = () => { $('payUnsaved').hidden = !unsaved(); if (!$('pay').open) $('pay').showModal(); };
  $('paySave').onclick = async () => { await save(); $('payUnsaved').hidden = !unsaved(); };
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
  $('upiApps').hidden = !APPS.length;
  $('upi').classList.toggle('on-phone', !!APPS.length);
  if (APPS.length) $('upiHelp').textContent = 'If the app refuses the payment, copy the ID and pay to it, or scan the code from another phone.';
  for (const [name, start] of APPS) {
    const a = Object.assign(document.createElement('a'), { className: 'btn', textContent: name, href: link.replace('upi://pay', start) });
    a.onclick = () => {
      let left = false; const gone = () => { left = true; };
      addEventListener('blur', gone, { once: true }); document.addEventListener('visibilitychange', gone, { once: true });
      setTimeout(() => {
        removeEventListener('blur', gone); document.removeEventListener('visibilitychange', gone);
        if (!left) toast(`If ${APPS.length > 1 ? name : 'no UPI app'} ${APPS.length > 1 ? 'did not open' : 'opened'}, copy the ID instead.`, 6000);
      }, 2500);
      rest();
    };
    $('upiApps').append(a);
  }
  $('upiSave').addEventListener('click', () => { toast('QR code saved to your downloads.'); rest(); });
  $('upiCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(id); toast('UPI ID copied.'); rest(); }
    catch { getSelection().selectAllChildren($('upiId')); toast('Press and hold the UPI ID to copy it.'); }
  };
}
