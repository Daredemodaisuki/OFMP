const choices = new WeakMap();
const MEMORY_KEY = 'ofmp.inspector-tab.v1';
let manualTab;
function rememberedTab() {
  if (manualTab === undefined) {
    try {
      manualTab = globalThis.localStorage?.getItem(MEMORY_KEY) || null;
    } catch {
      manualTab = null;
    }
  }
  return manualTab;
}
function rememberTab(key) {
  if (!['attributes', 'object', 'transform', 'layer'].includes(key)) return;
  manualTab = key;
  try {
    globalThis.localStorage?.setItem(MEMORY_KEY, key);
  } catch {}
}
let canvasPanel;
export function parkCanvasControls() {
  canvasPanel ||= document.querySelector('.document-settings');
  if (!canvasPanel) return;
  canvasPanel.hidden = true;
  document.querySelector('.inspector').append(canvasPanel);
}

/** Which page owns a direct child of the inspector container. */
function groupOf(child) {
  if (child.matches('.object-structure-controls'))
    return child.matches('.attribute-structure') ? 'attributes' : 'layer';
  // Rendering settings (height, structure, line style) live with the layer.
  if (child.matches('.layer-properties, .render-settings, .object-line-controls')) return 'layer';
  if (child.matches('.reference-transform-panel, .object-transform-panel')) return 'transform';
  // Editing operations and parent navigation live on the object page.
  if (child.matches('.object-operations, .advanced-object-tools, .object-parents, .add-to-relation'))
    return 'object';
  // Attribute fields and road profiles stay on the attribute page so every
  // object type exposes one predictable property page.
  if (child.matches('.road-property-controls, .smart-road-controls, .semantic-properties'))
    return 'attributes';
  if (child.dataset.panel || child.matches('.smart-editor')) return child.dataset.panel || 'junction';
  return 'attributes';
}

// Move existing controls, retaining their listeners and focus behavior.
export function propertyTabs(container, preferred = 'attributes', identity = '', navigation = {}) {
  const previous = choices.get(container);
  const context = (value) => {
    if (typeof value !== 'string') return '';
    if (value.startsWith('engineering:')) return 'engineering';
    if (value.startsWith('railway:')) return 'railway';
    if (value.startsWith('tools:')) return 'tools';
    if (value.startsWith('reference:')) return 'reference';
    if (value.startsWith('drawing:')) return 'drawing';
    if (value.startsWith('part:')) return 'part';
    if (value.startsWith('fill:')) return 'fill';
    if (value.startsWith('junction:')) return 'junction';
    if (value.startsWith('side-range:')) return 'side-range';
    return 'object';
  };
  const sameContext = previous && context(previous.identity) === context(identity);
  // Keep the last page while inspecting another object in the same context.
  // A context transition is intentional: entering engineering or starting a
  // road draw must land on the page that exposes that workflow.
  const remembered = sameContext && previous.tab !== 'attributes' ? previous.tab : null;
  const objectContext = ['object', 'part', 'reference'].includes(context(identity));
  let selected = (objectContext && navigation.remember !== false && rememberedTab()) || remembered || preferred;
  if (navigation.force) selected = preferred;
  // Relations opt into a fresh primary page whenever the inspected relation
  // changes, so a lake always opens on its area page rather than inheriting the
  // previous object's tab.
  if (navigation.resetOnIdentity && previous && previous.identity !== identity) selected = preferred;
  // A new road-drawing session is a deliberate navigation action.  Do not
  // carry a previously selected object page into the road controls, but
  // keep the user's page after ordinary redraws of the same session.
  if (identity.startsWith('drawing:') && preferred === 'attributes' && previous?.identity !== identity)
    selected = 'attributes';
  const groups = new Map();
  for (const child of [...container.children]) {
    const key = groupOf(child);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(child);
  }
  if (navigation.showAttributes === false) groups.delete('attributes');
  if (navigation.showTransform === false) groups.delete('transform');
  if (navigation.showLayer === false) groups.delete('layer');
  const fixed = [
    ...(navigation.showAttributes === false ? [] : ['attributes']),
    ...(navigation.showTransform === false ? [] : ['transform']),
    ...(navigation.showLayer === false ? [] : ['layer']),
  ];
  for (const key of fixed) {
    if (!groups.has(key) || (navigation.hasSelection === false && key !== 'layer')) groups.set(key, []);
  }
  const names = {
    attributes: navigation.attributeTitle || '属性',
    object: '对象',
    engineering: '工程',
    railway: navigation.railwayTitle || '铁路',
    transform: '变换',
    junction: '路口',
    layer: '图层/渲染',
    fill: '填充',
    tools: '工具',
  };
  // Relations reuse the object inspector with a leading semantic page (for a
  // lake multipolygon that page is the area layer) plus a type pill.
  const primary = navigation.primary;
  if (primary?.key) names[primary.key] = primary.label;
  const nav = document.createElement('div');
  nav.className = 'property-tabs';
  nav.setAttribute('role', 'tablist');
  if (navigation.badge?.label) {
    const badge = document.createElement('span');
    badge.className = 'property-tab-badge';
    badge.textContent = navigation.badge.label;
    if (navigation.badge.color) badge.style.setProperty('--relation-color', navigation.badge.color);
    nav.append(badge);
  }
  const panes = new Map();
  container.replaceChildren(nav);
  const activate = (key, manual = false) => {
    if (manual) rememberTab(key);
    choices.set(container, { identity, tab: key });
    for (const [id, pane] of panes) pane.hidden = id !== key;
    for (const button of nav.children) {
      if (!button.dataset.tab) continue;
      button.classList.toggle('active', button.dataset.tab === key);
      button.setAttribute('aria-selected', String(button.dataset.tab === key));
    }
    navigation.onActivate?.(key, manual);
  };
  // Keep the inspector navigation stable across object types.  Workflow-only
  // pages and common pages always have the same visual order.
  const order = [
    ...(primary?.key ? [primary.key] : []),
    'attributes', 'object', 'transform', 'engineering', 'railway', 'fill', 'junction', 'tools', 'layer',
  ];
  for (const key of order.filter((key) => groups.has(key))) {
    const children = groups.get(key);
    const pane = document.createElement('section');
    pane.className = 'property-tab-pane';
    pane.dataset.tab = key;
    pane.setAttribute('role', 'tabpanel');
    if (!children.length && key !== 'layer') {
      pane.classList.add('inspector-empty-pane');
      const hint = document.createElement('p');
      hint.className = 'inspector-empty-hint';
      hint.textContent = navigation.hasSelection === false || navigation.hasSelection === undefined
        ? '选择对象以开始' : '此对象没有可设置的选项';
      pane.append(hint);
    } else if (key === 'attributes') {
      const plain = children.filter(
        (child) => !child.matches('.semantic-properties, .road-property-controls, .smart-road-controls, .object-structure-controls'),
      );
      const semantic = children.filter((child) => child.matches('.semantic-properties'));
      for (const child of semantic) child.querySelector('.section-heading')?.remove();
      const structure = children.filter((child) => child.matches('.object-structure-controls'));
      const card = document.createElement('details');
      card.className = 'property-section inspector-card';
      card.open = true;
      const title = document.createElement('summary');
      title.textContent = '属性';
      card.append(title, ...plain, ...semantic, ...structure);
      if (card.childElementCount > 1) pane.append(card);
      pane.append(...children.filter((child) => child.matches('.road-property-controls, .smart-road-controls')));
    } else if (key === 'layer') {
      // Rendering controls first, then the ordinary layer properties.
      const rank = (child) =>
        child.matches('.render-settings') ? 0
          : child.matches('.object-line-controls') ? 1
            : child.matches('.object-structure-controls') ? 2 : 3;
      pane.append(...[...children].sort((a, b) => rank(a) - rank(b)));
    } else pane.append(...children);
    panes.set(key, pane);
    container.append(pane);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tab = key;
    button.textContent = names[key];
    button.setAttribute('role', 'tab');
    button.onclick = () => activate(key, true);
    nav.append(button);
  }
  activate(groups.has(selected) ? selected : groups.has(preferred) ? preferred : groups.keys().next().value);
}
