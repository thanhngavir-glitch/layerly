/*
 * Static sample data for the editor prototype (neutral content only).
 * Kept separate from editor.js so the React app can reuse the shapes:
 *   layer node: { id, name, type, children?, al?: 'vertical'|'horizontal', hidden?, locked? }
 *   type ∈ frame | group | section | component-set | variant | instance | text | image | rect | ellipse | vector | sticky
 */
window.ED = {
  layers: [
    { id: 'sticky-1', name: 'Sticky', type: 'sticky', color: '#FFE38A' },
    { id: 'sec', name: 'Sign-up journey', type: 'section', children: [
      { id: 'home', name: 'Home', type: 'frame', al: 'vertical', children: [
        { id: 'home-status', name: 'Status bar', type: 'instance' },
        { id: 'home-header', name: 'Header', type: 'frame', al: 'horizontal', children: [
          { id: 'home-avatar', name: 'Avatar', type: 'ellipse' },
          { id: 'home-greet', name: 'Hi, Lan', type: 'text' }
        ] },
        { id: 'home-card', name: 'Balance card', type: 'frame' },
        { id: 'home-list', name: 'Recent activity', type: 'frame', al: 'vertical' },
        { id: 'home-tabbar', name: 'Tab bar', type: 'instance' }
      ] },
      { id: 'signin', name: 'Sign in', type: 'frame', al: 'vertical', children: [
        { id: 'signin-status', name: 'Status bar', type: 'instance' },
        { id: 'signin-title', name: 'Welcome back', type: 'text' },
        { id: 'signin-sub', name: 'Sign in to continue', type: 'text' },
        { id: 'signin-email', name: 'Input / Email', type: 'instance' },
        { id: 'signin-pass', name: 'Input / Password', type: 'instance' },
        { id: 'signin-btn', name: 'Button', type: 'instance' },
        { id: 'signin-forgot', name: 'Forgot password?', type: 'text' }
      ] },
      { id: 'onb', name: 'Onboarding', type: 'frame', al: 'vertical', children: [
        { id: 'onb-status', name: 'Status bar', type: 'instance' },
        { id: 'onb-illus', name: 'Illustration', type: 'image' },
        { id: 'onb-dots', name: 'Pagination', type: 'group' },
        { id: 'onb-title', name: 'Manage money with ease', type: 'text' },
        { id: 'onb-body', name: 'Body', type: 'text' },
        { id: 'onb-cta', name: 'Button', type: 'instance' },
        { id: 'onb-login', name: 'Button', type: 'instance' }
      ] }
    ] },
    { id: 'btnset', name: 'Button', type: 'component-set', children: [
      { id: 'v-pd', name: 'Type=Primary, State=Default', type: 'variant' },
      { id: 'v-pp', name: 'Type=Primary, State=Pressed', type: 'variant' },
      { id: 'v-sd', name: 'Type=Secondary, State=Default', type: 'variant' },
      { id: 'v-sp', name: 'Type=Secondary, State=Pressed', type: 'variant' }
    ] },
    { id: 'logo', name: 'Logo mark', type: 'vector' }
  ],

  typeIcon: {
    frame: 'frame', group: 'group', section: 'square-dashed', 'component-set': 'component', variant: 'component',
    instance: 'diamond', text: 'type', image: 'image', rect: 'square', ellipse: 'circle', vector: 'pen-line', sticky: 'sticky-note'
  },
  /* Which Design panel state each node type opens */
  panelFor: {
    frame: 'frame', group: 'frame', section: 'frame', 'component-set': 'component', variant: 'variant',
    instance: 'instance', text: 'text', image: 'shape', rect: 'shape', ellipse: 'shape', vector: 'shape', sticky: 'sticky'
  },
  typeLabel: {
    frame: 'Frame', group: 'Group', section: 'Section', 'component-set': 'Component set', variant: 'Variant',
    instance: 'Instance', text: 'Text', image: 'Image', rect: 'Rectangle', ellipse: 'Ellipse', vector: 'Vector', sticky: 'Sticky note'
  },

  people: [
    { id: 'ma', name: 'Minh Anh', ini: 'MA', color: '--mp-1', selection: 'signin', cursor: [380, 120] },
    { id: 'qh', name: 'Quốc Huy', ini: 'QH', color: '--mp-4', selection: 'home-card', cursor: [620, 150] },
    { id: 'tv', name: 'Thảo Vy', ini: 'TV', color: '--mp-5', selection: null, cursor: [160, 560] }
  ],

  /* Prototype connections: from node → to frame */
  connections: [
    { from: 'onb-cta', to: 'signin', trigger: 'On click', action: 'Navigate to', anim: 'Smart animate · 300ms' },
    { from: 'signin-btn', to: 'home', trigger: 'On click', action: 'Navigate to', anim: 'Push · 300ms' },
    { from: 'onb-login', to: 'signin', trigger: 'On click', action: 'Navigate to', anim: 'Dissolve · 200ms' }
  ],

  comments: [
    { id: 1, at: [150, 200], by: 'ma', when: '2h', resolved: false, msgs: [
      { by: 'ma', when: '2h', text: 'Should the illustration be lighter in dark mode? It feels heavy next to the title.' },
      { by: 'qh', when: '1h', text: '<span class="mention">@Lan Phạm</span> agree, maybe reduce to 160px height.' }
    ] },
    { id: 2, at: [430, 300], by: 'tv', when: '5h', resolved: false, msgs: [
      { by: 'tv', when: '5h', text: 'Password field needs a show/hide toggle and an error state.' }
    ] },
    { id: 3, at: [640, 90], by: 'qh', when: '1d', resolved: true, msgs: [
      { by: 'qh', when: '1d', text: 'Balance card uses the new gradient token now.' }
    ] }
  ],

  versions: [
    { group: 'Today', items: [
      { title: 'Current version', by: null, when: 'Now', current: true },
      { title: 'Sign-in flow ready', desc: 'Inputs and button use Core UI kit components.', by: 'lp', when: '10:42', named: true },
      { title: 'Autosave', by: 'ma', when: '09:15' }
    ] },
    { group: 'Yesterday', items: [
      { title: 'Home layout v2', desc: 'Balance card + activity list.', by: 'qh', when: '17:30', named: true },
      { title: 'Autosave', by: 'lp', when: '14:02' },
      { title: 'Autosave', by: 'tv', when: '11:20' }
    ] },
    { group: 'Dec 20, 2026', items: [
      { title: 'File created', by: 'lp', when: '08:55', named: true }
    ] }
  ],

  /* Variables: collection → modes → rows */
  variables: {
    tokens: { modes: ['Light', 'Dark'], rows: [
      { group: 'color/bg' },
      { name: 'color/bg/default', type: 'color', values: [['#FFFFFF', 'white'], ['#17181B', 'gray/950']] },
      { name: 'color/bg/muted', type: 'color', values: [['#F2F3F5', 'gray/100'], ['#26272B', 'gray/900']] },
      { name: 'color/bg/brand', type: 'color', values: [['#0B6FC4', 'blue/700'], ['#4BAEF5', 'blue/400']] },
      { group: 'color/text' },
      { name: 'color/text/primary', type: 'color', values: [['#17181B', 'gray/950'], ['#F1F2F4', 'gray/50']] },
      { name: 'color/text/secondary', type: 'color', values: [['#5D616A', 'gray/600'], ['#B0B3BA', 'gray/400']] },
      { name: 'color/text/on-brand', type: 'color', values: [['#FFFFFF', 'white'], ['#0B2440', 'blue/950']] },
      { group: 'color/border' },
      { name: 'color/border/subtle', type: 'color', values: [['#E1E3E7', 'gray/200'], ['#393A40', 'gray/800']] },
      { name: 'color/border/focus', type: 'color', values: [['#0B6FC4', 'blue/700'], ['#4BAEF5', 'blue/400']] },
      { group: 'radius' },
      { name: 'radius/control', type: 'number', values: [['8'], ['8']] }
    ] },
    primitives: { modes: ['Value'], rows: [
      { group: 'blue' },
      { name: 'blue/400', type: 'color', values: [['#4BAEF5']] },
      { name: 'blue/700', type: 'color', values: [['#0B6FC4']] },
      { name: 'blue/950', type: 'color', values: [['#0B2440']] },
      { group: 'gray' },
      { name: 'gray/50', type: 'color', values: [['#F1F2F4']] },
      { name: 'gray/100', type: 'color', values: [['#F2F3F5']] },
      { name: 'gray/400', type: 'color', values: [['#B0B3BA']] },
      { name: 'gray/950', type: 'color', values: [['#17181B']] }
    ] },
    spacing: { modes: ['Compact', 'Comfortable'], rows: [
      { name: 'space/xs', type: 'number', values: [['4'], ['4']] },
      { name: 'space/sm', type: 'number', values: [['8'], ['8']] },
      { name: 'space/md', type: 'number', values: [['12'], ['16']] },
      { name: 'space/lg', type: 'number', values: [['16'], ['24']] },
      { name: 'space/xl', type: 'number', values: [['24'], ['32']] },
      { name: 'space/page', type: 'number', values: [['16'], ['24']] }
    ] }
  },

  assets: {
    local: ['Button', 'Input', 'Status bar', 'Tab bar'],
    library: ['Avatar', 'Badge', 'Card', 'Checkbox', 'List item', 'Toggle']
  },

  swatches: ['#0B6FC4', '#4BAEF5', '#2E5A9A', '#8B4FEF', '#C93636', '#F5A524', '#17181B', '#5D616A', '#C9CCD2', '#E1E3E7', '#F2F3F5', '#FFFFFF', '#DCEBFB', '#C9C6FF', '#EEF1F7', '#0A4F8C'],

  /*
   * Keyboard shortcuts (macOS notation; Windows: ⌘→Ctrl, ⌥→Alt).
   * src: 'observed' = read directly from the reference app's menus/toolbar (UI3, 2026-12-24) or its help center;
   *      'std'      = known default not yet re-verified in the reference app's shortcuts panel.
   */
  shortcuts: [
    { group: 'Tools', items: [
      ['Move', 'V', 'observed'], ['Hand', 'H', 'observed'], ['Scale', 'K', 'observed'], ['Frame', 'F', 'observed'], ['Section', '⇧S', 'observed'], ['Slice', '⌃⇧S', 'observed'],
      ['Rectangle', 'R', 'observed'], ['Line', 'L', 'observed'], ['Arrow', '⇧L', 'observed'], ['Ellipse', 'O', 'observed'], ['Image/video', '⇧⌘K', 'observed'],
      ['Pen', 'P', 'observed'], ['Pencil', '⇧P', 'observed'], ['Text', 'T', 'observed'], ['Comment', 'C', 'observed'], ['Sticky note', 'S', 'observed'],
      ['Actions', '⌘K', 'observed'], ['Actions (alternate)', '⌘/', 'std'], ['Eyedropper', 'I', 'std']
    ] },
    { group: 'View', items: [
      ['Pixel grid', '⇧\'', 'observed'], ['Layout guides', '⇧G', 'observed'], ['Rulers', '⇧R', 'observed'], ['Comments', '⇧C', 'observed'],
      ['Annotations', '⇧Y', 'observed'], ['Pixel preview', '⇧⌘P', 'observed'], ['Outlines', '⌘Y', 'std'],
      ['Minimize UI', '⇧⌘\\', 'observed'], ['Show/Hide UI', '⌘\\', 'observed'], ['Multiplayer cursors', '⌥⌘\\', 'observed'], ['Keyboard shortcuts', '⌃⇧?', 'observed']
    ] },
    { group: 'Zoom', items: [
      ['Zoom in', '⌘+', 'observed'], ['Zoom out', '⌘–', 'observed'], ['Zoom to 100%', '⌘0', 'observed'], ['Zoom to fit', '⇧1', 'observed'], ['Zoom to selection', '⇧2', 'observed'],
      ['Zoom to previous frame', '⇧N', 'observed'], ['Zoom to next frame', 'N', 'observed'], ['Find previous frame', 'Home', 'observed'], ['Find next frame', 'End', 'observed'],
      ['Pan', 'Space + drag', 'std'], ['Pan canvas', 'Arrow keys (nothing selected)', 'observed']
    ] },
    { group: 'Selection', items: [
      ['Select all', '⌘A', 'std'], ['Select children', 'Enter', 'std'], ['Select parent', '⇧Enter', 'std'], ['Next / previous sibling', 'Tab / ⇧Tab', 'observed'],
      ['Deep select', '⌘ + click', 'std'], ['Measure distance', 'hold ⌥', 'std'], ['Deselect / exit', 'Esc', 'std']
    ] },
    { group: 'Edit', items: [
      ['Copy', '⌘C', 'observed'], ['Paste', '⌘V', 'std'], ['Paste to replace', '⇧⌘R', 'observed'], ['Copy as PNG', '⇧⌘C', 'observed'],
      ['Duplicate', '⌘D', 'std'], ['Rename', '⌘R', 'observed'], ['Delete', '⌫', 'std'],
      ['Copy properties', '⌥⌘C', 'std'], ['Paste properties', '⌥⌘V', 'std'], ['Undo / Redo', '⌘Z / ⇧⌘Z', 'std']
    ] },
    { group: 'Arrange', items: [
      ['Group', '⌘G', 'observed'], ['Ungroup', '⌘⌫', 'observed'], ['Frame selection', '⌥⌘G', 'observed'], ['Bring to front', ']', 'observed'], ['Send to back', '[', 'observed'],
      ['Bring forward', '⌘]', 'std'], ['Send backward', '⌘[', 'std'], ['Show/Hide', '⇧⌘H', 'observed'], ['Lock/Unlock', '⇧⌘L', 'observed'],
      ['Flip horizontal', '⇧H', 'observed'], ['Flip vertical', '⇧V', 'observed'],
      ['Align left / right', '⌥A / ⌥D', 'observed'], ['Align top / bottom', '⌥W / ⌥S', 'observed'], ['Align horizontal / vertical centers', '⌥H / ⌥V', 'observed'],
      ['Tidy up', '⌃⌥T', 'observed'], ['Distribute horizontal / vertical spacing', '⌃⌥H / ⌃⌥V', 'observed'], ['Rotate 1°', '⌘⌥↑ / ↓', 'observed']
    ] },
    { group: 'Components & layout', items: [
      ['Add auto layout', '⇧A', 'observed'], ['Suggest auto layout', '⌃⇧A', 'observed'], ['Remove auto layout', '⌥⇧A', 'std'], ['Resize to fit', '⌥⇧⌘R', 'observed'],
      ['Create component', '⌥⌘K', 'observed'], ['Detach instance', '⌥⌘B', 'std'],
      ['Flatten', '⌥⇧F', 'observed'], ['Outline stroke', '⌥⌘O', 'observed'], ['Use as mask', '⌃⌘M', 'observed'], ['Edit vector', 'Enter', 'std']
    ] },
    { group: 'Vector', items: [
      ['Join', '⌘J', 'observed'], ['Smooth join', '⇧⌘J', 'observed'], ['Delete and heal', '⇧⌫', 'observed'],
      ['Move / Lasso / Pen / Paint bucket', 'V / Q / P / B', 'std'], ['Bend', 'hold ⌘', 'std']
    ] },
    { group: 'Text', items: [
      ['Text align left / center / right', '⌥⌘L / ⌥⌘T / ⌥⌘R', 'observed'], ['Text align justified', '⌥⌘J', 'observed'],
      ['Bold / Italic / Underline', '⌘B / ⌘I / ⌘U', 'std'], ['Font size ±1', '⇧⌘> / <', 'std']
    ] },
    { group: 'File', items: [
      ['Place image', '⇧⌘K', 'observed'], ['Save to version history', '⌥⌘S', 'observed'], ['Export', '⇧⌘E', 'observed'],
      ['Snap to pixel grid', '⇧⌘\'', 'observed'], ['Present', '⌥⌘↵', 'std'], ['Opacity 10–100%', '1 … 0', 'std']
    ] }
  ]
};
