import {advanceMixed, mixedSlot} from '../lib/playback.js';

// Look ahead without advancing the live campaign/ad counters.
export function upcoming(items, adverts, index, adIndex, cursor, choice, every, loop) {
  if (choice) {
    const next = advanceMixed(cursor, choice, loop, items.length);
    return mixedSlot(next, items, adverts, every, loop)?.item;
  }
  if (!loop && index + 1 >= items.length) return;
  const slot = items[(index + 1) % items.length];
  return slot?.advert && adverts.length ? adverts[adIndex % adverts.length] : slot;
}

// Keep only one detached item. Reuse its actual element, so a private media
// response with Cache-Control: no-store does not need a second network load.
export function playbackBuffer(create, release) {
  let staged;
  function clear() {
    if (!staged) return;
    release(staged.node);
    staged = undefined;
  }
  return {
    clear,
    prepare(item, playingVideo) {
      clear();
      if (!item?.url || !/^(image|video)\//.test(item.mime)) return;
      // A second full-size decoder can exhaust the hardware on inexpensive TVs.
      const node = create(item, playingVideo ? 'metadata' : 'auto');
      staged = {item, node};
      if (node.tagName === 'IMG') void node.decode?.().catch(() => {});
    },
    take(item) {
      const node = staged?.node;
      if (node && staged.item === item && !node.error &&
          !(node.tagName === 'IMG' && node.complete && !node.naturalWidth)) {
        staged = undefined;
        return node;
      }
      clear();
      return create(item);
    },
  };
}
