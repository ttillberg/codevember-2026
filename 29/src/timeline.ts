// The timeline, across the bottom (an eighth of the way up; M hides it): a line like a tube line, his canvases
// its stations, from the bridge of 1899 to the house of 1922. You are a dot on it, at the year of the place
// you stand in. Stations are evenly spaced, as on a tube map; between two you go by the year. Click a
// station and you are where that canvas was painted from. On a phone the line is wider than the screen:
// it scrolls, fades out at the sides, and keeps where you are in the middle.
// (RESEARCH.md, "The walk")

const STATIONS: { year: number; label: string; title: string }[] = [
  { year: 1899, label: '1899', title: 'The Japanese Footbridge' },
  { year: 1905.5, label: '1903–08', title: 'Water Lilies' },
  { year: 1918.5, label: '1918–19', title: 'Weeping Willow' },
  { year: 1921, label: '1920–22', title: 'Path under the Rose Arches' },
  { year: 1922, label: '1922', title: "The Artist's House" },
];
const Y0 = 1899, Y1 = 1922;

/** `go(i)`: take you to the place of station i. */
/** Where on the line `t` is (0 = 1899 … 1 = 1922): 0 at the first station, 1 at the second, between two by the year. */
export function lineAt(t: number) {
  const year = Y0 + t * (Y1 - Y0);
  for (let i = 1; i < STATIONS.length; i++) {
    const a = STATIONS[i - 1].year, b = STATIONS[i].year;
    if (year < b) return year > a ? i - 1 + (year - a) / (b - a) : i - 1;
  }
  return STATIONS.length - 1;
}

export function createTimeline(go: (station: number) => void) {
  const box = document.createElement('nav');
  box.className = 'tube';
  box.setAttribute('aria-label', 'Timeline');
  const track = document.createElement('div');
  track.className = 'track';
  const list = document.createElement('ol');
  STATIONS.forEach((s, i) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = '<i></i><b></b><span class="title"></span>';
    button.querySelector('.title')!.textContent = s.title;
    button.querySelector('b')!.textContent = s.label;
    button.setAttribute('aria-label', `Go to ${s.title}, ${s.label}`);
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      button.blur(); // the keys walk again, not press the button
      go(i);
    });
    li.append(button);
    list.append(li);
  });
  const you = document.createElement('div');
  you.className = 'you';
  list.append(you);
  track.append(list);
  box.append(track);
  const items = [...list.querySelectorAll('li')];

  // a finger scrolling the line leaves it where it put it, for a while
  let touched = -1e9;
  track.addEventListener('scroll', () => { if (!steering) touched = performance.now(); }, { passive: true });
  let steering = false;

  let last = '', at = 0, before = true;
  /** Once a frame. `t`: the year where you stand, 0 = 1899 … 1 = 1922. `inRoom`: in the gallery, before the line. */
  function update(t: number, inRoom: boolean) {
    at = lineAt(t);
    before = inRoom;
    follow();
    const key = inRoom ? 'room' : at.toFixed(3);
    if (key === last) return;
    last = key;
    box.classList.toggle('before', inRoom);
    you.style.setProperty('--at', String(at));
    const near = Math.round(at);
    items.forEach((li, i) => {
      li.classList.toggle('past', !inRoom && i <= at + 1e-3);
      li.classList.toggle('here', !inRoom && i === near);
    });
  }
  /** Where the line scrolls (a phone): you in the middle, eased; not while a finger has just moved it. */
  function follow() {
    if (track.scrollWidth <= track.clientWidth + 1 || performance.now() - touched < 2500) return;
    const step = list.clientWidth / STATIONS.length;
    const target = list.offsetLeft + (before ? 0 : at + 0.5) * step - track.clientWidth / 2;
    const left = track.scrollLeft + (target - track.scrollLeft) * 0.12;
    if (Math.abs(left - track.scrollLeft) < 0.5) return;
    steering = true;
    track.scrollLeft = left;
    requestAnimationFrame(() => (steering = false));
  }
  return { el: box, update };
}
