const defaults = {
  drum: { level: 100, pitch: 0, size: 3.2, decay: 430, damping: 69 },
  rim: { level: 100, pitch: 0, size: 1.83, decay: 320, damping: 36 },
  shaker: { level: 100, pitch: 0, size: 1.19, decay: 140, damping: 48 },
  bonk: { level: 100, pitch: 0, size: 2.48, decay: 570, damping: 55 },
};
export type Voice = keyof typeof defaults;
const labels = { drum: 'Drum', rim: 'Rim', shaker: 'Shaker', bonk: 'Bonk' };
const controls = {
  level: ['Level', 0, 150, 1, '%'],
  pitch: ['Pitch', -12, 12, 1, ' st'],
  size: ['Room', 0.6, 6, 0.01, ' m'],
  decay: ['Decay', 80, 1200, 10, ' ms'],
  damping: ['Damping', 0, 96, 1, '%'],
} as const;
const voices = Object.keys(defaults) as Voice[];
const keys = Object.keys(controls) as (keyof typeof controls)[];
const storageKey = 'bolt-mix-v1';
export const mix = structuredClone(defaults);
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
  for (const name of voices)
    for (const key of keys) {
      const value = saved?.[name]?.[key];
      const [, min, max] = controls[key];
      if (Number.isFinite(value) && value >= min && value <= max) mix[name][key] = value;
    }
} catch {
  /* Storage is optional in private browsing. */
}

export function mixer(
  preview: (name: Voice) => void,
  update: (name: Voice) => void,
  solo: (name?: Voice) => void,
) {
  const params = new URLSearchParams(location.search);
  if (!params.has('settings') && (!import.meta.env.DEV || (params.has('clean') && !params.has('sound'))))
    return;
  const panel = document.createElement('details');
  panel.id = 'mixer';
  panel.innerHTML = `
    <summary aria-label="Sound mixer" title="Sound mixer">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
      </svg>
    </summary>
    <section aria-label="Channel settings">
      <header>Room mixer <span>100% wet</span></header>
      <div class="channels">${voices.map((v) => `<button data-voice="${v}">${labels[v]}</button>`).join('')}</div>
      ${keys
        .map((k) => {
          const [title, min, max, step] = controls[k];
          return `<label>${title}<input type="range" name="${k}" min="${min}" max="${max}" step="${step}"><output></output></label>`;
        })
        .join('')}
      <div class="actions"><button id="preview">▶ Test</button><button id="solo">Solo</button><button id="reset">Reset</button></div>
      <div class="actions"><button id="copy-mix" aria-live="polite">Copy mix</button></div>
      <textarea hidden readonly aria-label="Mix settings" rows="3"></textarea>
    </section>`;
  document.body.append(panel);
  const tabs = panel.querySelectorAll<HTMLButtonElement>('[data-voice]');
  const isolate = panel.querySelector<HTMLButtonElement>('#solo')!;
  let selected: Voice = 'drum',
    isolated = false;
  function refresh() {
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.voice === selected));
    isolate.setAttribute('aria-pressed', String(isolated));
    solo(isolated ? selected : undefined);
    for (const key of keys) {
      const input = panel.querySelector<HTMLInputElement>(`[name="${key}"]`)!;
      input.value = String(mix[selected][key]);
      input.nextElementSibling!.textContent = input.value + controls[key][4];
    }
  }
  const copy = panel.querySelector<HTMLButtonElement>('#copy-mix')!;
  const field = panel.querySelector<HTMLTextAreaElement>('textarea')!;
  let timer: number | undefined;
  copy.onclick = async () => {
    const text = JSON.stringify(mix);
    clearTimeout(timer);
    let copied = false;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch { /* Local network previews may only allow selection. */ }
    if (!copied) {
      field.value = text;
      field.hidden = false;
      field.focus();
      field.select();
      field.setSelectionRange(0, text.length);
      try { copied = document.execCommand('copy'); } catch { /* Leave selected for manual copy. */ }
    }
    field.hidden = copied;
    copy.textContent = copied ? 'Copied' : 'Select and copy below';
    timer = window.setTimeout(() => { copy.textContent = 'Copy mix'; }, 2400);
  };
  const pending = new Map<Voice, number>();
  function save(rebuild: boolean) {
    field.hidden = true;
    copy.textContent = 'Copy mix';
    const voice = selected;
    if (rebuild) {
      clearTimeout(pending.get(voice));
      pending.set(
        voice,
        window.setTimeout(() => update(voice), 60),
      );
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(mix));
    } catch {}
    refresh();
  }
  for (const tab of tabs)
    tab.onclick = () => {
      selected = tab.dataset.voice as Voice;
      refresh();
    };
  panel.oninput = (e) => {
    const input = e.target as HTMLInputElement;
    const key = input.name as keyof typeof controls;
    mix[selected][key] = input.valueAsNumber;
    save(key !== 'level' && key !== 'pitch');
  };
  panel.querySelector('#preview')!.addEventListener('click', () => preview(selected));
  panel.querySelector('#reset')!.addEventListener('click', () => {
    mix[selected] = { ...defaults[selected] };
    save(true);
  });
  isolate.onclick = () => {
    isolated = !isolated;
    refresh();
  };
  panel.ontoggle = () => {
    if (!panel.open) {
      isolated = false;
      refresh();
    }
  };
  refresh();
}
