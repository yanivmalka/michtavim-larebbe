// ---------- emoji in the text the user writes: a panel above the letter box, like a messaging app ----------
import { $, el } from './dom.js';

const GROUPS = [
  { icon: '🕒', label: 'אחרונים', list: [] }, // filled from this device's use
  { icon: '🙂', label: 'פרצופים', list: '😊 🙂 😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😇 🥹 😍 🤩 😘 😌 😉 🤗 🤔 🤭 🫡 🙃 😐 😶 😮 😯 😲 🥺 😢 😭 😔 😞 😟 😕 🙁 😣 😖 😫 😩 😤 😴 🤒 🤕 😷 🥳 😎 🤓'.split(' ') },
  { icon: '🙏', label: 'ידיים', list: '🙏 👍 👎 👏 🙌 🤝 👐 🤲 ✋ 👋 🤞 ✌️ 👌 🤙 💪 ☝️ 👆 👇 👈 👉 ✍️ 🫶'.split(' ') },
  { icon: '❤️', label: 'לבבות', list: '❤️ 🧡 💛 💚 💙 💜 🤍 🤎 🖤 💖 💗 💓 💞 💕 💝 💘 ❣️ 💔 ❤️‍🩹 ✨ ⭐ 🌟 💫 🔥 💯'.split(' ') },
  { icon: '🕯️', label: 'יהדות', list: '🕯️ 🕎 ✡️ 📜 📖 📚 🍷 🍞 🍯 🍎 🌿 🍋 🌙 🌕 ☀️ 🌅 🏛️ 👑 🎺 🔯 🪔'.split(' ') },
  { icon: '🎉', label: 'שמחה', list: '🎉 🎊 🎈 🎁 🎂 🍰 🥂 🎶 🎵 💐 🌹 🌷 🌸 🌻 🌺 🏆 🥇 🎯 ✅ ☑️ 🆗'.split(' ') },
  { icon: '🏠', label: 'חיים', list: '🏠 🏡 👶 🧒 👦 👧 🧑 👨 👩 👴 👵 👪 💼 📚 🎓 🏥 💊 🚗 ✈️ 💰 💵 📝 ✉️ 📩 📞 💻 ⏳ ⏰ 🌍 🌳 🌊 ⛰️ ☔ 🌈'.split(' ') },
];
const RECENT_KEY = 'mlr-emoji-recent';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const remember = (e) => {
  const list = [e, ...recent().filter((x) => x !== e)].slice(0, 24);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
};

/**
 * Wires the emoji button of the letter box: a tap opens the panel (the keyboard goes away, as in WhatsApp), another tap
 * – or a tap in the text – brings the keyboard back. A chosen emoji goes in where the cursor was.
 */
export function setupEmoji({ input, button, onInput }) {
  const panel = $('emoji-panel');
  let caret = [input.value.length, input.value.length];
  let group = recent().length ? 0 : 1;
  const keepCaret = () => { caret = [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length]; };
  for (const ev of ['keyup', 'click', 'select', 'input', 'blur']) input.addEventListener(ev, keepCaret);

  const tabs = el('div', { className: 'emoji-tabs', role: 'tablist' });
  const grid = el('div', { className: 'emoji-grid' });
  panel.append(tabs, grid);
  const paint = () => {
    GROUPS[0].list = recent();
    tabs.textContent = '';
    GROUPS.forEach((g, i) => {
      if (i === 0 && !g.list.length) return;
      const t = el('button', { type: 'button', className: `emoji-tab${i === group ? ' on' : ''}`, textContent: g.icon, title: g.label });
      t.setAttribute('aria-label', g.label);
      t.addEventListener('click', () => { group = i; paint(); grid.scrollTop = 0; });
      tabs.append(t);
    });
    grid.textContent = '';
    for (const e of GROUPS[group].list) {
      const b = el('button', { type: 'button', className: 'emoji', textContent: e });
      b.addEventListener('click', () => insert(e));
      grid.append(b);
    }
  };
  function insert(e) {
    const [s, t] = caret;
    const v = input.value;
    if (v.length + e.length > (input.maxLength > 0 ? input.maxLength : Infinity)) return;
    input.value = v.slice(0, s) + e + v.slice(t);
    caret = [s + e.length, s + e.length];
    try { input.setSelectionRange(caret[0], caret[1]); } catch { /* not focused */ }
    remember(e);
    onInput();
  }
  const open = () => {
    keepCaret();
    paint();
    panel.hidden = false;
    button.classList.add('on');
    button.setAttribute('aria-label', 'מקלדת');
    input.blur(); // the panel takes the keyboard's place
  };
  const close = (focus) => {
    if (panel.hidden) return false;
    panel.hidden = true;
    button.classList.remove('on');
    button.setAttribute('aria-label', 'אימוג׳י');
    if (focus) { input.focus(); try { input.setSelectionRange(caret[0], caret[1]); } catch { /* ignore */ } }
    return true;
  };
  button.addEventListener('pointerdown', (e) => e.preventDefault()); // keeps the cursor where it was
  button.addEventListener('click', () => { if (panel.hidden) open(); else close(true); });
  input.addEventListener('focus', () => close(false));
  return { close: () => close(false) };
}
