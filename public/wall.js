// ===== Shadow Chess sticker wall =====
// Shows the meme stickers from public/memes in the background.
// If wall.json exists, everyone sees that designed layout; if not, the stickers are scattered randomly.
// Each player can also hide the stickers or shuffle them on their own screen (sidebar, "Stickers").

(() => {
  const layer = document.getElementById('stickers');
  const controls = document.getElementById('sticker-controls');
  const toggle = document.getElementById('show-stickers');
  const shuffleBtn = document.getElementById('shuffle-stickers');
  const resetBtn = document.getElementById('reset-stickers');

  // Spots around the edges of the screen (left %, top %) for random layouts
  const SPOTS = [
    [5, 30], [3, 60], [8, 90], [26, 97], [50, 99],
    [74, 97], [68, 5], [96, 30], [97, 60], [93, 90],
  ];
  const SPOTS_PHONE = [[2, 22], [98, 30], [2, 52], [98, 66], [3, 84], [97, 94]];

  let files = [];       // picture file names in public/memes
  let designed = null;  // the layout from wall.json, if there is one
  let current = [];     // the layout shown right now
  let show = loadPreference();

  const isPhone = () => window.innerWidth < 760;
  const between = (min, max) => min + Math.random() * (max - min);

  function loadPreference() {
    try {
      return localStorage.getItem('shadowchess-stickers') !== 'off';
    } catch {
      return true;
    }
  }

  function savePreference() {
    try {
      localStorage.setItem('shadowchess-stickers', show ? 'on' : 'off');
    } catch {
      // Some browsers block storage; the choice just won't be remembered
    }
  }

  function shuffled(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function randomWall() {
    const spots = shuffled(isPhone() ? SPOTS_PHONE : SPOTS);
    const picks = shuffled(files);
    const count = Math.min(spots.length, picks.length);
    const wall = [];
    for (let i = 0; i < count; i++) {
      wall.push({
        file: picks[i],
        x: spots[i][0] + between(-3, 3),
        y: spots[i][1] + between(-3, 3),
        width: Math.round(between(150, 230)),
        tilt: Math.round(between(-14, 14)),
      });
    }
    return wall;
  }

  // Each sticker: { file, x, y, width, tilt }. x and y are its centre in % of the screen.
  function draw() {
    layer.innerHTML = '';
    if (!show) return;
    const scale = isPhone() ? 0.55 : 1; // smaller stickers on phones
    current.forEach((s, i) => {
      const img = document.createElement('img');
      img.className = 'sticker slap';
      img.src = '/memes/' + encodeURIComponent(s.file);
      img.alt = '';
      img.draggable = false;
      img.style.left = s.x + '%';
      img.style.top = s.y + '%';
      img.style.width = Math.round(s.width * scale) + 'px';
      img.style.setProperty('--tilt', s.tilt + 'deg');
      img.style.animationDelay = (i * 0.07) + 's';
      layer.appendChild(img);
    });
  }

  async function load() {
    let saved = null;
    try {
      files = await (await fetch('/api/memes')).json();
    } catch {
      files = [];
    }
    try {
      saved = await (await fetch('/api/wall')).json();
    } catch {
      saved = null;
    }

    if (saved && Array.isArray(saved.stickers)) {
      designed = saved.stickers.filter(s => files.includes(s.file));
    }
    current = designed || randomWall();

    controls.classList.toggle('hidden', files.length === 0);
    toggle.checked = show;
    draw();
  }

  toggle.addEventListener('change', () => {
    show = toggle.checked;
    savePreference();
    draw();
  });

  shuffleBtn.addEventListener('click', () => {
    show = true;
    toggle.checked = true;
    savePreference();
    current = randomWall();
    resetBtn.classList.toggle('hidden', !designed);
    draw();
  });

  resetBtn.addEventListener('click', () => {
    current = designed;
    resetBtn.classList.add('hidden');
    show = true;
    toggle.checked = true;
    savePreference();
    draw();
  });

  load();
})();