import silent from '../assets/studio/silent.jpg';
import once from '../assets/studio/once.jpg';
import ghost from '../assets/studio/ghost.jpg';
import zero from '../assets/studio/zero.jpg';
import low from '../assets/studio/low-roar.jpg';
import ross from '../assets/studio/ross.jpg';
import magnet from '../assets/studio/magnet.jpg';

const art = {
  'Almost Nothing': silent,
  "Don't Be So Serious": once,
  Ghost: ghost,
  "I'll Keep Coming": zero,
  "I'm Leaving": zero,
  'Not Around': ross,
  Patience: low,
  'Rolling Over': low,
};

export function coverFor(track) {
  return track?.artist.startsWith('Magnet') ? magnet : art[track?.title] || low;
}
