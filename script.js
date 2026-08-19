const board = document.querySelector('#board');
const cardsLayer = document.querySelector('#cardsLayer');
const emptyState = document.querySelector('#emptyState');
const toast = document.querySelector('#toast');
const doodleCanvas = document.querySelector('#doodleCanvas');
const storageKey = 'pinboard-projects-v2';
const legacyStorageKey = 'pinboard-ideas-v1';

const state = {
  id: '',
  title: 'Untitled brainstorm',
  cards: [],
  doodles: [],
  zoom: 1,
};

let projectStore = { activeProjectId: '', projects: [] };

let speechRecognition = null;
let recordedText = '';
let interimText = '';
let drag = null;
let saveTimer = null;
let nameDialogMode = 'new';
let isRecording = false;
let doodleMode = false;
let activeStroke = null;
let penColor = '#24483d';
let penWidth = 5;

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHTML(value) {
  return value.replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[char]);
}

function loadBoard() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.activeProjectId && Array.isArray(saved.projects) && saved.projects.length) {
      projectStore = saved;
    } else {
      const legacy = JSON.parse(localStorage.getItem(legacyStorageKey));
      const firstId = uid();
      projectStore = {
        activeProjectId: firstId,
        projects: [{
          id: firstId,
          title: legacy?.title || 'My first project',
          cards: Array.isArray(legacy?.cards) ? legacy.cards : [],
          doodles: Array.isArray(legacy?.doodles) ? legacy.doodles : [],
          zoom: legacy?.zoom || 1,
          created: Date.now(),
        }],
      };
    }
  } catch (_) {
    const firstId = uid();
    projectStore = { activeProjectId: firstId, projects: [{ id: firstId, title: 'My first project', cards: [], doodles: [], zoom: 1, created: Date.now() }] };
    showToast('Could not restore your projects');
  }
  activateProject(projectStore.activeProjectId);
}

function activateProject(projectId) {
  if (doodleMode) setDoodleMode(false);
  const project = projectStore.projects.find(item => item.id === projectId) || projectStore.projects[0];
  projectStore.activeProjectId = project.id;
  state.id = project.id;
  state.title = project.title;
  state.cards = project.cards;
  state.doodles = Array.isArray(project.doodles) ? project.doodles : [];
  state.zoom = project.zoom || 1;
  document.querySelector('#boardTitleText').textContent = state.title;
  renderProjectPicker();
  renderCards();
  requestAnimationFrame(resizeDoodleCanvas);
  setZoom(state.zoom || 1, false);
  closeInsights();
}

function renderProjectPicker() {
  const picker = document.querySelector('#projectSelect');
  picker.innerHTML = projectStore.projects
    .map(project => `<option value="${project.id}" ${project.id === state.id ? 'selected' : ''}>${escapeHTML(project.title)}</option>`)
    .join('');
}

function persist() {
  const current = projectStore.projects.find(project => project.id === state.id);
  if (current) {
    current.title = state.title;
    current.cards = state.cards;
    current.doodles = state.doodles;
    current.zoom = state.zoom;
    current.updated = Date.now();
  }
  projectStore.activeProjectId = state.id;
  document.querySelector('#savedState').innerHTML = '<span></span> Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(projectStore));
      document.querySelector('#savedState').innerHTML = '<span></span> Saved';
    } catch (_) {
      document.querySelector('#savedState').textContent = 'Storage full';
    }
  }, 180);
}

function nextPosition(index = state.cards.length) {
  const width = board.clientWidth;
  const height = board.clientHeight;
  return {
    x: Math.max(22, Math.min(width - 245, width * .25 + (index % 4) * 48)),
    y: Math.max(24, Math.min(height - 230, height * .18 + (index % 3) * 54)),
  };
}

function addNote(color = 'yellow', text = '', position) {
  const pos = position || nextPosition();
  state.cards.push({ id: uid(), type: 'note', color, text, x: pos.x, y: pos.y, created: Date.now() });
  persist();
  renderCards();
  const note = cardsLayer.lastElementChild?.querySelector('textarea');
  if (!text) note?.focus();
}

function addImage(dataUrl) {
  const pos = nextPosition();
  state.cards.push({ id: uid(), type: 'image', src: dataUrl, x: pos.x, y: pos.y, created: Date.now() });
  persist();
  renderCards();
}

function renderCards() {
  emptyState.hidden = state.cards.length > 0 || state.doodles.length > 0;
  cardsLayer.innerHTML = state.cards.map((card, index) => {
    const cardWidth = card.type === 'image' ? 240 : 218;
    const cardHeight = card.type === 'image' ? 197 : 190;
    const visibleX = Math.max(8, Math.min(card.x, board.clientWidth / state.zoom - cardWidth - 8));
    const visibleY = Math.max(8, Math.min(card.y, board.clientHeight / state.zoom - cardHeight - 8));
    const common = `data-id="${card.id}" style="left:${visibleX}px;top:${visibleY}px;z-index:${index + 1}"`;
    if (card.type === 'image') {
      return `<article class="image-card" ${common}><button class="delete-card" aria-label="Delete picture">×</button><img src="${card.src}" alt="Pinned visual reference" /></article>`;
    }
    return `<article class="note-card ${card.color}" ${common}>
      <div class="card-controls"><div class="color-dots" aria-label="Note color">
        ${['yellow','pink','blue','sage'].map(color => `<button class="color-dot ${color}" data-color="${color}" aria-label="Make note ${color}"></button>`).join('')}
      </div><button class="delete-card" aria-label="Delete note">×</button></div>
      <textarea class="note-text" aria-label="Sticky note" placeholder="Type one thought…">${escapeHTML(card.text || '')}</textarea>
      <span class="note-meta">${card.source === 'voice' ? 'Voice note' : 'Idea'}</span>
    </article>`;
  }).join('');
}

function resizeDoodleCanvas() {
  const rect = board.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  doodleCanvas.width = Math.max(1, Math.round(rect.width * dpr));
  doodleCanvas.height = Math.max(1, Math.round(rect.height * dpr));
  doodleCanvas.style.width = `${rect.width}px`;
  doodleCanvas.style.height = `${rect.height}px`;
  const context = doodleCanvas.getContext('2d');
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawDoodles();
}

function drawStroke(context, stroke) {
  const width = doodleCanvas.clientWidth;
  const height = doodleCanvas.clientHeight;
  if (!stroke.points.length) return;
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineWidth = stroke.width;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  if (stroke.points.length === 1) {
    const point = stroke.points[0];
    context.beginPath();
    context.arc(point.x * width, point.y * height, stroke.width / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.beginPath();
  context.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
  for (let index = 1; index < stroke.points.length; index++) {
    const point = stroke.points[index];
    context.lineTo(point.x * width, point.y * height);
  }
  context.stroke();
}

function drawDoodles() {
  const context = doodleCanvas.getContext('2d');
  context.clearRect(0, 0, doodleCanvas.clientWidth, doodleCanvas.clientHeight);
  state.doodles.forEach(stroke => drawStroke(context, stroke));
}

function doodlePoint(event) {
  const rect = doodleCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  };
}

function setDoodleMode(enabled) {
  doodleMode = enabled;
  activeStroke = null;
  doodleCanvas.classList.toggle('drawing', enabled);
  document.querySelector('#doodleToolbar').hidden = !enabled;
  document.querySelector('#doodleTool').setAttribute('aria-pressed', String(enabled));
  if (enabled) showToast('Draw anywhere on the board');
}

doodleCanvas.addEventListener('pointerdown', event => {
  if (!doodleMode) return;
  activeStroke = { color: penColor, width: penWidth, points: [doodlePoint(event)] };
  state.doodles.push(activeStroke);
  doodleCanvas.setPointerCapture(event.pointerId);
  drawDoodles();
});

doodleCanvas.addEventListener('pointermove', event => {
  if (!activeStroke) return;
  const point = doodlePoint(event);
  const previous = activeStroke.points.at(-1);
  if (Math.hypot(point.x - previous.x, point.y - previous.y) < .002) return;
  activeStroke.points.push(point);
  drawDoodles();
});

function endDoodleStroke() {
  if (!activeStroke) return;
  activeStroke = null;
  renderCards();
  persist();
}
doodleCanvas.addEventListener('pointerup', endDoodleStroke);
doodleCanvas.addEventListener('pointercancel', endDoodleStroke);

document.querySelector('#doodleTool').addEventListener('click', () => setDoodleMode(!doodleMode));
document.querySelector('#doneDoodling').addEventListener('click', () => setDoodleMode(false));
document.querySelectorAll('[data-pen-color]').forEach(button => button.addEventListener('click', () => {
  penColor = button.dataset.penColor;
  document.querySelectorAll('[data-pen-color]').forEach(item => item.classList.toggle('active', item === button));
}));
document.querySelector('#penSize').addEventListener('input', event => { penWidth = Number(event.target.value); });
document.querySelector('#undoDoodle').addEventListener('click', () => {
  if (!state.doodles.length) return showToast('Nothing to undo');
  state.doodles.pop(); drawDoodles(); renderCards(); persist();
});
document.querySelector('#clearDoodles').addEventListener('click', () => {
  if (!state.doodles.length) return showToast('The doodle layer is already clear');
  state.doodles = []; drawDoodles(); renderCards(); persist(); showToast('Doodles cleared');
});
window.addEventListener('resize', resizeDoodleCanvas);
if ('ResizeObserver' in window) {
  new ResizeObserver(() => resizeDoodleCanvas()).observe(board);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 2300);
}

cardsLayer.addEventListener('pointerdown', event => {
  if (event.target.matches('textarea, button')) return;
  const cardEl = event.target.closest('[data-id]');
  if (!cardEl) return;
  const card = state.cards.find(item => item.id === cardEl.dataset.id);
  if (!card) return;
  drag = { card, cardEl, startX: event.clientX, startY: event.clientY, originX: parseFloat(cardEl.style.left), originY: parseFloat(cardEl.style.top) };
  cardEl.setPointerCapture(event.pointerId);
});

cardsLayer.addEventListener('pointermove', event => {
  if (!drag) return;
  const maxX = board.clientWidth / state.zoom - drag.cardEl.offsetWidth;
  const maxY = board.clientHeight / state.zoom - drag.cardEl.offsetHeight;
  drag.card.x = Math.max(0, Math.min(maxX, drag.originX + (event.clientX - drag.startX) / state.zoom));
  drag.card.y = Math.max(0, Math.min(maxY, drag.originY + (event.clientY - drag.startY) / state.zoom));
  drag.cardEl.style.left = `${drag.card.x}px`;
  drag.cardEl.style.top = `${drag.card.y}px`;
});

window.addEventListener('pointerup', () => {
  if (drag) persist();
  drag = null;
});

cardsLayer.addEventListener('input', event => {
  if (!event.target.matches('.note-text')) return;
  const card = state.cards.find(item => item.id === event.target.closest('[data-id]').dataset.id);
  if (card) { card.text = event.target.value; persist(); }
});

cardsLayer.addEventListener('click', event => {
  const cardEl = event.target.closest('[data-id]');
  if (!cardEl) return;
  const card = state.cards.find(item => item.id === cardEl.dataset.id);
  if (event.target.matches('.delete-card')) {
    state.cards = state.cards.filter(item => item.id !== card.id);
    persist(); renderCards();
  }
  if (event.target.matches('[data-color]')) {
    card.color = event.target.dataset.color;
    persist(); renderCards();
  }
});

document.querySelectorAll('[data-add-note]').forEach(button => button.addEventListener('click', () => addNote(button.dataset.addNote)));

document.querySelector('#addImage').addEventListener('click', () => document.querySelector('#imageInput').click());
document.querySelector('#imageInput').addEventListener('change', event => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 3_000_000) return showToast('Choose an image under 3 MB');
  const reader = new FileReader();
  reader.onload = () => addImage(reader.result);
  reader.readAsDataURL(file);
  event.target.value = '';
});

function openNameDialog(mode) {
  nameDialogMode = mode;
  const isNew = mode === 'new';
  document.querySelector('#nameSheetEyebrow').textContent = isNew ? 'New project' : 'Rename project';
  document.querySelector('#nameSheetTitle').textContent = isNew ? 'Give this project a name' : 'Rename this project';
  document.querySelector('#nameSubmit').textContent = isNew ? 'Create project' : 'Save name';
  document.querySelector('#projectNameInput').value = isNew ? `Project ${projectStore.projects.length + 1}` : state.title;
  document.querySelector('#nameSheet').hidden = false;
  requestAnimationFrame(() => document.querySelector('#projectNameInput').select());
}

function closeNameDialog() {
  document.querySelector('#nameSheet').hidden = true;
}

document.querySelector('#boardTitle').addEventListener('click', () => openNameDialog('rename'));

document.querySelector('#projectSelect').addEventListener('change', event => {
  activateProject(event.target.value);
  persist();
});

document.querySelector('#newProject').addEventListener('click', () => {
  openNameDialog('new');
});

document.querySelector('#nameForm').addEventListener('submit', event => {
  event.preventDefault();
  const title = document.querySelector('#projectNameInput').value.trim().slice(0, 60);
  if (!title) return;
  if (nameDialogMode === 'new') {
    const project = { id: uid(), title, cards: [], doodles: [], zoom: 1, created: Date.now() };
    projectStore.projects.push(project);
    activateProject(project.id);
    showToast(`Created “${project.title}”`);
  } else {
    state.title = title;
    document.querySelector('#boardTitleText').textContent = state.title;
    renderProjectPicker();
    showToast('Project renamed');
  }
  closeNameDialog();
  persist();
});

document.querySelector('#nameCancel').addEventListener('click', closeNameDialog);
document.querySelector('#nameSheet').addEventListener('click', event => {
  if (event.target.id === 'nameSheet') closeNameDialog();
});

document.querySelector('#resetBoard').addEventListener('click', () => {
  if (state.cards.length && !confirm('Clear every note and picture from this board?')) return;
  state.cards = [];
  state.doodles = [];
  state.title = 'Untitled brainstorm';
  document.querySelector('#boardTitleText').textContent = state.title;
  drawDoodles(); persist(); renderProjectPicker(); renderCards(); closeInsights();
});

function setZoom(value, shouldSave = true) {
  state.zoom = Math.max(.65, Math.min(1.35, value));
  cardsLayer.style.transform = `scale(${state.zoom})`;
  document.querySelector('#zoomValue').textContent = `${Math.round(state.zoom * 100)}%`;
  if (shouldSave) persist();
}
document.querySelector('#zoomIn').addEventListener('click', () => setZoom(state.zoom + .1));
document.querySelector('#zoomOut').addEventListener('click', () => setZoom(state.zoom - .1));
document.querySelector('#zoomFit').addEventListener('click', () => setZoom(1));

document.querySelector('#shareBoard').addEventListener('click', async () => {
  const notes = state.cards.filter(c => c.type === 'note' && c.text.trim()).map(c => `• ${c.text.trim()}`).join('\n');
  const shareText = `${state.title}\n\n${notes || 'A fresh Pinboard is waiting for ideas.'}`;
  try {
    if (navigator.share) await navigator.share({ title: state.title, text: shareText });
    else { await navigator.clipboard.writeText(shareText); showToast('Board notes copied to clipboard'); }
  } catch (error) {
    if (error.name !== 'AbortError') showToast('Sharing is not available here');
  }
});

function keywords(text) {
  const stop = new Set('about after again also and are because been being but can could create did does doing for from get have how into its just like make more much need not now one only our out over really should some than that the their them then there these they thing this through too use using very want what when where which will with would your'.split(' '));
  const counts = {};
  text.toLowerCase().match(/[a-z]{4,}/g)?.forEach(word => { if (!stop.has(word)) counts[word] = (counts[word] || 0) + 1; });
  return Object.entries(counts).sort((a,b) => b[1] - a[1]).slice(0, 5).map(([word]) => word);
}

function summarizeIdeas() {
  const notes = state.cards.filter(c => c.type === 'note' && c.text.trim());
  if (!notes.length) return showToast('Add a few thoughts first');
  const allText = notes.map(c => c.text.trim()).join(' ');
  const themes = keywords(allText);
  const uploadedPictures = state.cards.filter(card => card.type === 'image').map(card => card.src);
  const doodlePicture = state.doodles.length ? doodleCanvas.toDataURL('image/png') : null;
  const pictures = [doodlePicture, ...uploadedPictures].filter(Boolean).slice(0, 2);
  const firstIdeas = notes.slice(0, 3).map(c => c.text.trim().replace(/[.!?]+$/, ''));
  const summary = notes.length === 1
    ? `Your starting point is “${firstIdeas[0]}.” The next useful move is to name who it helps and what success looks like.`
    : `Your board circles around ${themes.slice(0, 3).join(', ') || 'a shared direction'}. The strongest thread connects ${firstIdeas.slice(0, 2).join(' with ')}.`;
  const steps = [
    `Choose the most important idea and define a small first test.`,
    themes[0] ? `Add one note explaining why “${themes[0]}” matters.` : 'Add one note describing the person this is for.',
    `Mark one open question that could change the direction.`
  ];
  const visualThemes = (themes.length ? themes : ['starting point', 'possibility', 'next step']).slice(0, 3);
  const visualSummary = `<div class="visual-summary" role="img" aria-label="Visual idea map featuring ${escapeHTML(visualThemes.join(', '))}">
    <span class="visual-sun"></span><span class="visual-path"></span>
    ${visualThemes.map((theme, index) => `<span class="visual-theme visual-theme-${index + 1}">${escapeHTML(theme)}</span>`).join('')}
    ${pictures.map((picture, index) => `<img class="visual-photo ${index ? 'second' : ''}" src="${picture}" alt="Visual reference from this board" />`).join('')}
    <p class="visual-caption">A picture of where these ideas could lead</p>
  </div>`;
  document.querySelector('#insightsContent').innerHTML = `
    <section class="insight-block"><h3>In a nutshell</h3><p class="summary-copy">${escapeHTML(summary)}</p></section>
    <section class="insight-block"><h3>Visual snapshot</h3>${visualSummary}</section>
    <section class="insight-block"><h3>Recurring themes</h3><div class="theme-list">${(themes.length ? themes : ['starting point']).map(t => `<span class="theme-pill">${escapeHTML(t)}</span>`).join('')}</div></section>
    <section class="insight-block"><h3>Build on it</h3>${steps.map((step,i) => `<div class="next-step"><span>${i+1}</span>${escapeHTML(step)}</div>`).join('')}</section>
    <button class="add-prompts" id="addPrompts">Pin these prompts to the board</button>`;
  document.querySelector('#insightsPanel').classList.add('open');
  document.querySelector('#insightsPanel').setAttribute('aria-hidden', 'false');
  document.querySelector('#addPrompts').addEventListener('click', () => {
    steps.forEach((text, index) => addNote(['pink','blue','sage'][index], text));
    showToast('Three prompts pinned');
  });
}
function closeInsights() {
  document.querySelector('#insightsPanel').classList.remove('open');
  document.querySelector('#insightsPanel').setAttribute('aria-hidden', 'true');
}
document.querySelector('#summarizeTool').addEventListener('click', summarizeIdeas);
document.querySelector('#closeInsights').addEventListener('click', closeInsights);

function splitIdeas(text) {
  return text.split(/(?:[.!?]+|\b(?:and then|another idea is|also,?)\b)/i).map(part => part.trim()).filter(part => part.length > 2);
}

function finishRecording(cancelled = false) {
  isRecording = false;
  try { speechRecognition?.stop(); } catch (_) {}
  document.querySelector('#voiceSheet').hidden = true;
  document.querySelector('#recordButton').classList.remove('recording');
  document.querySelector('#recordLabel').textContent = 'Capture an idea';
  document.querySelector('#recordHint').textContent = 'Click to start speaking';
  const completeText = `${recordedText} ${interimText}`.trim();
  if (!cancelled && completeText) {
    const ideas = splitIdeas(completeText);
    ideas.slice(0, 8).forEach((text, index) => {
      const pos = nextPosition(state.cards.length + index);
      state.cards.push({ id: uid(), type: 'note', color: ['yellow','pink','blue','sage'][index % 4], text, x: pos.x, y: pos.y, created: Date.now(), source: 'voice' });
    });
    persist(); renderCards();
    showToast(`${ideas.slice(0, 8).length} ${ideas.length === 1 ? 'idea' : 'ideas'} pinned`);
  }
  recordedText = ''; interimText = '';
}

function startRecording() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    addNote('yellow', '');
    showToast('Voice capture is not supported in this browser—type your idea instead');
    return;
  }
  recordedText = ''; interimText = '';
  if (!speechRecognition) {
    speechRecognition = new Recognition();
    speechRecognition.continuous = true;
    speechRecognition.interimResults = true;
    speechRecognition.lang = 'en-US';
    speechRecognition.onstart = () => {
      isRecording = true;
      document.querySelector('#liveTranscript').textContent = 'Listening… start speaking.';
    };
    speechRecognition.onresult = event => {
      interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) recordedText += `${transcript}. `;
        else interimText += transcript;
      }
      document.querySelector('#liveTranscript').textContent = (recordedText + interimText).trim() || 'Listening…';
    };
    speechRecognition.onerror = event => {
      if (event.error === 'aborted' && !isRecording) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') showToast('Allow microphone access in your browser, then try again');
      else if (event.error === 'no-speech') showToast('I did not hear anything—try speaking a little closer');
      else if (event.error !== 'aborted') showToast('I lost the audio—try once more');
      finishRecording(true);
    };
    speechRecognition.onend = () => {
      if (!isRecording) return;
      if (recordedText || interimText) finishRecording(false);
      else finishRecording(true);
    };
  }
  document.querySelector('#voiceSheet').hidden = false;
  document.querySelector('#liveTranscript').textContent = 'Start speaking—pauses will become separate sticky notes.';
  document.querySelector('#recordButton').classList.add('recording');
  document.querySelector('#recordLabel').textContent = 'Listening…';
  document.querySelector('#recordHint').textContent = 'Click when you are finished';
  try {
    speechRecognition.start();
  } catch (_) {
    showToast('The microphone is still resetting—wait a moment and try again');
    finishRecording(true);
  }
}

document.querySelector('#recordButton').addEventListener('click', () => document.querySelector('#voiceSheet').hidden ? startRecording() : finishRecording(false));
document.querySelector('#emptyRecord').addEventListener('click', startRecording);
document.querySelector('#voiceStop').addEventListener('click', () => finishRecording(false));
document.querySelector('#voiceCancel').addEventListener('click', () => finishRecording(true));
document.querySelector('#voiceClose').addEventListener('click', () => finishRecording(true));
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!document.querySelector('#voiceSheet').hidden) finishRecording(true);
  if (!document.querySelector('#nameSheet').hidden) closeNameDialog();
});

loadBoard();
