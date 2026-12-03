// Spindle's emails: dark, with the record logo and the accent pink, built from
// tables and inline styles so they look right in Gmail, Outlook and Apple Mail.
const SITE = 'https://spindle.someshthakur.tech/'
const LOGO = 'https://spindle.someshthakur.tech/brand/spindle-icon-120.png'
export const FROM = 'Spindle <spindle@someshthakur.tech>'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const firstName = (name: string) => name.trim().split(/\s+/)[0] || ''

function frame(preheader: string, body: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>Spindle</title></head>
<body style="margin:0;padding:0;background:#07060b;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#07060b;background-image:radial-gradient(circle at 0% 0%,rgba(255,59,92,.28),rgba(7,6,11,0) 45%),radial-gradient(circle at 100% 100%,rgba(122,92,255,.30),rgba(7,6,11,0) 50%);">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#f4f4f5;">
<tr><td style="padding:0 4px 28px;">
  <table role="presentation" cellspacing="0" cellpadding="0"><tr>
    <td><img src="${LOGO}" width="40" height="40" alt="" style="display:block;border-radius:10px;"></td>
    <td style="padding-left:12px;font-size:26px;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">spindle</td>
  </tr></table>
</td></tr>
<tr><td style="background:#121019;border:1px solid #26222f;border-radius:20px;padding:32px 28px;">${body}</td></tr>
<tr><td style="padding:22px 6px 0;font-size:12px;line-height:1.6;color:#7c7887;">
  Spindle is a private music player made by Somesh Thakur. You're getting this because this address was used to become a Spindle tester at <a href="${SITE}" style="color:#9c97a8;">spindle.someshthakur.tech</a>.
</td></tr>
</table></td></tr></table></body></html>`
}

const button = (href: string, text: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0 8px;"><tr><td style="border-radius:999px;background:#ff3b5c;">
  <a href="${href}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${text}</a></td></tr></table>`
const h1 = (t: string) => `<h1 style="margin:0 0 12px;font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">${t}</h1>`
const p = (t: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:#c9c6d2;">${t}</p>`
const label = (t: string) => `<p style="margin:26px 0 10px;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#ff5672;">${t}</p>`
const b = (t: string) => `<b style="color:#ffffff;">${t}</b>`

export function welcomeEmail(name: string, login: string, password: string) {
  const first = esc(firstName(name) || 'there')
  const body = `
  ${label('Welcome, tester')}
  ${h1(`You're in, ${first}.`)}
  ${p('Thanks for testing Spindle. It plays full songs with synced lyrics and karaoke, follows your favourite artists and makes you mixes, on your phone, PC or tablet.')}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:22px 0 4px;background:#1b1824;border:1px solid #2e2a39;border-radius:14px;">
    <tr><td style="padding:18px 20px;">
      <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#9c97a8;">Your tester ID</div>
      <div style="margin-top:4px;font-family:Consolas,Menlo,monospace;font-size:22px;font-weight:700;color:#ffffff;">${esc(login)}</div>
      <div style="margin-top:14px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#9c97a8;">Password</div>
      <div style="margin-top:4px;font-family:Consolas,Menlo,monospace;font-size:22px;font-weight:700;color:#ffffff;">${esc(password)}</div>
    </td></tr>
  </table>
  ${button(SITE, 'Open Spindle')}
  ${p(`Sign in with your ID and password. Keep this email private: anyone with them can use your account.`)}
  ${label('Listening without ads')}
  ${p(`For now Spindle plays music through YouTube. If you have ${b('YouTube Premium')}, sign in to youtube.com in the same browser you use Spindle in, and songs play without ads. That works in Chrome and Edge on a PC or Android phone; iPhone doesn't allow it. Without Premium you may hear the odd ad. A player of our own is on the way.`)}
  ${label('Good to know')}
  ${p(`&#8226; Signed in on your phone? On a PC or tablet, choose ${b('Sign in with QR')} and scan the code with your phone, like WhatsApp Web.`)}
  ${p('&#8226; Add Spindle to your home screen to use it like an app.')}
  ${p(`&#8226; Tester IDs that go unused for ${b('14 days')} are removed, and you'll get an email when that happens. Opening Spindle now and then keeps yours.`)}
  ${p(`&#8226; Found a bug or have an idea? Use ${b('Feedback')} in the app. It comes straight to me.`)}
  ${p('Happy listening,<br>Somesh')}`
  return {
    subject: `Welcome to Spindle${firstName(name) ? `, ${firstName(name)}` : ''}: your tester ID is inside`,
    html: frame(`Your tester ID is ${login}. Sign in at spindle.someshthakur.tech`, body),
    text:
      `You're in, ${firstName(name) || 'there'}!\n\nYour Spindle tester ID: ${login}\nPassword: ${password}\n\n` +
      `Open ${SITE} and sign in with your ID and password. Keep this email private.\n\n` +
      `Listening without ads: if you have YouTube Premium, sign in to youtube.com in the same browser you use Spindle in (Chrome or Edge on a PC or Android phone; iPhone doesn't allow it).\n` +
      `Tester IDs unused for 14 days are removed, and you'll get an email when that happens.\n\nHappy listening,\nSomesh`,
  }
}

export function deactivatedEmail(name: string, login: string) {
  const first = esc(firstName(name) || 'there')
  const body = `
  ${label('Tester ID removed')}
  ${h1(`We miss you, ${first}.`)}
  ${p(`Your Spindle tester ID <b style="color:#ffffff;font-family:Consolas,Menlo,monospace;">${esc(login)}</b> wasn't used for 14 days, so it has been removed, along with its playlists, likes and listening history.`)}
  ${p('Want back in? You can become a tester again any time and get a new ID straight away.')}
  ${button(SITE, 'Become a tester again')}
  ${p('Thanks for trying Spindle,<br>Somesh')}`
  return {
    subject: 'Your Spindle tester ID has been removed',
    html: frame(`Your tester ID ${login} wasn't used for 14 days, so it has been removed.`, body),
    text:
      `Hi ${firstName(name) || 'there'},\n\nYour Spindle tester ID ${login} wasn't used for 14 days, so it has been removed, ` +
      `along with its playlists, likes and listening history.\n\nYou can become a tester again any time at ${SITE}\n\nThanks for trying Spindle,\nSomesh`,
  }
}

export const emailReady = () => !!Deno.env.get('RESEND_API_KEY')

/** Sends through Resend. Throws if it couldn't be sent. */
export async function send(to: string, mail: { subject: string; html: string; text: string }) {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) throw new Error('email not set up')
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
  })
  if (!r.ok) throw new Error(`email failed: ${r.status} ${await r.text()}`)
}
