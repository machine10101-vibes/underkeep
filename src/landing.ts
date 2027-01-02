import { KeeperAudio } from './audio/KeeperAudio';
import { loadSave } from './game/Save';
import { GOLD_WIN_THRESHOLD, WIN_WAVES } from './game/types';

// Preserve existing bookmarks and screenshot/test URLs that target the simulation.
const params = new URLSearchParams(location.search);
if (['q', 'pass', 'shot', 'studio', 'smoke', 'audit'].some(key => params.has(key))) {
  location.replace('./game.html' + location.search + location.hash);
}

const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
let audio = new KeeperAudio();
const installed = location.hostname === 'appassets.androidplatform.net';
if (installed) {
  find('.apk').hidden = true;
  const version = navigator.userAgent.match(/UnderkeepAPK\/([\d.]+)/)?.[1];
  const eyebrow = find('.eyebrow');
  const pass = eyebrow.textContent?.split('·').pop()?.trim();
  eyebrow.textContent = version ? `APK ${version} · ${pass}` : `Older APK · ${pass}`;
  if (navigator.userAgent.includes('UnderkeepLauncherInfo/1')) {
    const details = document.createElement('a');
    details.href = './launcher-info';
    details.textContent = eyebrow.textContent;
    details.setAttribute('aria-label', eyebrow.textContent + ' · Inspect installed launcher icon');
    eyebrow.textContent = '';
    eyebrow.appendChild(details);
  }
}
const sound = find('#audio');
function showSound() {
  sound.setAttribute('aria-pressed', String(!audio.isMuted()));
  find('#audio span').textContent = audio.isMuted() ? 'Sound off' : 'Sound on';
}
sound.onclick = () => {
  audio.toggleMute();
  showSound();
  audio.play('summon');
};
showSound();
window.addEventListener('pageshow', event => {
  // A cached home page may predate the last dungeon or sound setting.
  if (event.persisted) {
    audio = new KeeperAudio();
    showSound();
  }
  const save = loadSave(40, 40);
  find('.launch span').textContent = save?.gameOver ? 'View result' : save ? 'Continue' : 'Play now';
  const intro = find('.intro p');
  if (save) {
    const layout = { basin: 'Basin', cleft: 'Cleft', stair: 'Stair' }[save.layout ?? 'basin'];
    intro.classList.add('saved');
    intro.innerHTML = '<strong>' + layout + '</strong><br>' +
      Math.floor(save.gold) + ' gold &nbsp; · &nbsp; ' + (save.wavesCleared ?? 0) + ' / ' + WIN_WAVES + ' raids repelled';
  } else {
    intro.classList.remove('saved');
    intro.innerHTML = 'Raise an army beneath the earth.<br>Defend the Dungeon Heart.';
  }
  if (save?.gameOver) find('small').textContent = save.won ? 'Victory' : 'Defeat';
  else if (save) find('small').textContent = 'Saved on this device';
  else find('small').innerHTML = installed ? 'Offline play <i></i> Automatic updates' : 'Free to play <i></i> Browser or Android';
});

const screenshots = [
  { file: 'keep', title: 'Your first dungeon', text: 'Choose Dig and drag across earth and gold. Scrabblers carve the marked tiles. Claim the new ground and build a Treasury to store more gold.' },
  { file: 'portal', title: 'The buried Portal', text: 'Dig a path to the Portal and claim it to attract minions. Build a Lair for rest and a Hatchery for food. Drop a minion in a Training Room to order training.' },
  { file: 'army', title: 'Minions and heroes', text: `Scout the next raid from the raid bar. Place traps along the approach and rally your minions to defend the Heart. Win by repelling ${WIN_WAVES} raids or collecting ${GOLD_WIN_THRESHOLD.toLocaleString('en-US')} gold.` },
  { file: 'crystal', title: 'Scrabblers at the Dungeon Heart' },
];
const dialog = find<HTMLDialogElement>('dialog');
const preview = find<HTMLImageElement>('#preview');
const guide = [...document.querySelectorAll<HTMLElement>('.features strong')];
let index = 0;
let mode: 'guide' | 'gallery' | 'controls';
function slide(to: number) {
  const total = mode === 'guide' ? guide.length : screenshots.length;
  index = (to + total) % total;
  const shot = screenshots[index];
  preview.src = import.meta.env.BASE_URL + 'art/' + shot.file + '.webp';
  preview.alt = shot.title;
  find('figcaption').textContent = mode === 'guide' ? shot.text! : shot.title;
  find('#topic').textContent = mode === 'guide' ? guide[index].textContent : 'In-game gallery';
  find('#count').textContent = `${index + 1} / ${total}`;
}
function openPanel(panel: typeof mode, start = 0) {
  mode = panel;
  audio.play('click');
  const controls = mode === 'controls';
  dialog.dataset.mode = mode;
  find('figure').hidden = find('footer').hidden = controls;
  find('#bindings').hidden = !controls;
  if (controls) find('#topic').textContent = 'Controls';
  else slide(start);
  dialog.showModal();
  dialog.scrollTop = 0;
}
document.querySelectorAll<HTMLButtonElement>('[data-guide]').forEach(button => {
  button.onclick = () => openPanel('guide', Number(button.dataset.guide));
});
find('#controls').onclick = () => openPanel('controls');
find('#gallery').onclick = () => openPanel('gallery');
find('#close').onclick = () => dialog.close();
find('#prev').onclick = () => slide(index - 1);
find('#next').onclick = () => slide(index + 1);
dialog.onkeydown = event => {
  if (mode === 'controls') return;
  if (event.key === 'ArrowRight') slide(index + 1);
  if (event.key === 'ArrowLeft') slide(index - 1);
};
dialog.onclick = event => {
  if (event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom) dialog.close();
};
let startX = 0;
preview.ontouchstart = event => { startX = event.touches[0].clientX; };
preview.ontouchend = event => {
  const dx = event.changedTouches[0].clientX - startX;
  if (Math.abs(dx) > 45) slide(index - Math.sign(dx));
};

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const embers = find('.embers');
  for (let i = 0; i < 34; i++) {
    const spark = document.createElement('i');
    spark.style.left = Math.random() * 100 + '%';
    spark.style.animationDuration = 6 + Math.random() * 9 + 's';
    spark.style.animationDelay = -Math.random() * 15 + 's';
    embers.appendChild(spark);
  }
}
