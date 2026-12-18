const controls = [
  ['concentration', 'Concentration', 25, 250],
  ['cloudSize', 'Size', 35, 185],
  ['puffiness', 'Puffiness', 25, 200],
  ['roughness', 'Roughness', 0, 200],
  ['density', 'Density', 10, 220],
  ['spread', 'Distance from center', 25, 150],
  ['drift', 'Drift speed', 0, 300],
  ['moonlight', 'Moonlight', 0, 250],
  ['skyglow', 'Light pollution', 0, 250],
  ['lampGlow', 'Lamp glow', 0, 250],
] as const;

export function cloudSettings() {
  const panel = document.querySelector<HTMLElement>('#cloud-settings')!;
  const params = new URLSearchParams(location.search);
  const settings = {} as Record<typeof controls[number][0], { value: number }>;
  const sliders: HTMLInputElement[] = [];

  function save() {
    const url = new URL(location.href);
    for (const slider of sliders) {
      const key = 'cloud-' + slider.name;
      if (slider.valueAsNumber === 100) url.searchParams.delete(key);
      else url.searchParams.set(key, slider.value);
    }
    history.replaceState(history.state, '', url);
  }

  for (const [name, title, min, max] of controls) {
    if (name === 'moonlight') {
      const heading = document.createElement('h3');
      heading.textContent = 'Night lighting';
      panel.append(heading);
    }
    const label = document.createElement('label');
    const slider = document.createElement('input');
    const output = document.createElement('output');
    const uniform = settings[name] = { value: 1 };
    slider.type = 'range';
    slider.name = name === 'cloudSize' ? 'size' : name;
    slider.min = String(min);
    slider.max = String(max);
    slider.step = '5';
    slider.value = params.get('cloud-' + slider.name) ?? '100';
    slider.setAttribute('aria-label', title);
    const update = () => {
      uniform.value = slider.valueAsNumber / 100;
      output.value = slider.value + '%';
      slider.setAttribute('aria-valuetext', output.value);
    };
    slider.oninput = update;
    slider.onchange = save;
    update();
    label.append(title, slider, output);
    panel.append(label);
    sliders.push(slider);
  }
  panel.querySelector('button')!.onclick = () => {
    for (const slider of sliders) {
      slider.value = '100';
      slider.dispatchEvent(new Event('input'));
    }
    save();
  };
  return settings;
}
