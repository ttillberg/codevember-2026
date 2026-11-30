// Top right: the canvas the place you stand in is painted from, small, with its title. In the gallery it is
// the one on the wall; where he painted nothing in those years there is none. For the water, one of the
// forty-eight Water Lilies of 1903–08 he showed in 1909: the Art Institute of Chicago's, of 1906.

import footbridge from './thumbs/japanese-footbridge-1899-nga.jpg';
import willow from './thumbs/weeping-willow-1918-19.jpg';
import arches from './thumbs/path-under-the-rose-arches-1920-22-marmottan.jpg';
import house from './thumbs/house-from-the-rose-garden-1922-24-marmottan.jpg';
import lilies from './thumbs/water-lilies-1906-aic.jpg';

type Canvas = { src: string | null; title: string; when: string; where: string };
const CANVASES: Record<string, Canvas> = {
  gallery: { src: footbridge, title: 'The Japanese Footbridge', when: '1899', where: 'On the wall · National Gallery of Art' },
  bank: { src: footbridge, title: 'The Japanese Footbridge', when: '1899', where: 'National Gallery of Art, Washington' },
  water: { src: lilies, title: 'Water Lilies', when: '1906', where: 'One of the forty-eight shown in 1909 · Art Institute of Chicago' },
  willow: { src: willow, title: 'Weeping Willow', when: '1918–19', where: 'One of several' },
  allee: { src: arches, title: 'Path under the Rose Arches', when: '1920–22', where: 'Musée Marmottan Monet' },
  house: { src: house, title: "The Artist's House Seen from the Rose Garden", when: '1922–24', where: 'Musée Marmottan Monet' },
};

export function createPreview() {
  const box = document.createElement('figure');
  box.className = 'preview';
  box.innerHTML = '<img alt="" /><figcaption><i></i><b></b><span></span></figcaption>';
  const img = box.querySelector('img')!;
  const [title, when, where] = [box.querySelector('i')!, box.querySelector('b')!, box.querySelector('span')!];
  let shown = '';
  /** `at`: the station of the place you stand in (garden.ts, placeOf), or 'gallery'. */
  function update(at: string) {
    if (at === shown) return;
    shown = at;
    const c = CANVASES[at];
    box.classList.toggle('none', !c);
    if (!c) return;
    box.classList.toggle('noimage', !c.src);
    if (c.src) img.src = c.src;
    img.alt = c.title;
    title.textContent = c.title;
    when.textContent = c.when;
    where.textContent = c.where;
  }
  return { el: box, update };
}
