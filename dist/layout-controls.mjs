const settings = [
  { key:'spread', label:'Spacing', initial:55 },
  { key:'depth', label:'Depth', initial:65 },
  { key:'pull', label:'Link pull', initial:45 },
];

function percent(params, key, initial) {
  const value = params.get(key);
  return /^\d{1,3}$/u.test(value ?? '') ? Math.min(Number(value), 100) : initial;
}

export function mountLayoutControls({ panel, select, network, params, onChange }) {
  const preset = params.get('layout');
  if ([...select.options].some(option => option.value === preset)) select.value = preset;

  const controls = document.createElement('div');
  controls.className = 'layout-sliders';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.dataset.resetLayout = '';
  reset.textContent = 'Reset settings';

  let pending;
  const fields = settings.map(({ key, label, initial }) => {
    const row = document.createElement('div');
    row.className = 'layout-slider';
    const caption = document.createElement('label');
    caption.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `${select.id}-${key}`;
    input.dataset.setting = key;
    input.min = '0';
    input.max = '100';
    input.value = percent(params, key, initial);
    caption.htmlFor = input.id;
    const output = document.createElement('span');
    output.className = 'layout-percent';
    output.setAttribute('aria-hidden', 'true');
    row.append(caption, output, input);
    controls.append(row);
    input.addEventListener('input', () => {
      display();
      clearTimeout(pending);
      pending = setTimeout(commit, 180);
    });
    input.addEventListener('change', commit);
    return { key, initial, input, output, row };
  });
  controls.append(reset);
  panel.append(controls);

  function display() {
    for (const { key, input, output, row } of fields) {
      output.textContent = `${input.value}%`;
      input.setAttribute('aria-valuetext', output.textContent);
      if (key === 'pull') row.hidden = select.value !== 'force';
    }
    reset.disabled = fields.every(({ input, initial }) => input.valueAsNumber === initial);
  }

  function apply() {
    display();
    network.setLayout(select.value, Object.fromEntries(fields.map(({ key, input }) => [key, input.valueAsNumber / 100])));
  }

  function commit() {
    clearTimeout(pending);
    apply();
    onChange();
  }

  select.addEventListener('change', commit);
  reset.addEventListener('click', () => {
    for (const { input, initial } of fields) input.valueAsNumber = initial;
    commit();
  });
  apply();

  return {
    writeQuery(query) {
      if (select.value === 'force') query.delete('layout');
      else query.set('layout', select.value);
      for (const { key, input, initial } of fields) {
        if (input.valueAsNumber === initial) query.delete(key);
        else query.set(key, input.value);
      }
    },
  };
}
